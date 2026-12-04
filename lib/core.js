/**
 * Pure ordering and state helpers for the workspace-sort plugin.
 *
 * The Host half is the only caller. Keeping the calculations here makes the
 * sorting rules testable without a running Harness: every function is
 * synchronous and side-effect free.
 */

/** Supported workspace ordering modes, in the order the settings page shows. */
export const SORT_MODES = Object.freeze(['recent', 'name', 'manual'])

/** Mode used when neither the store nor the plugin config names a valid one. */
export const DEFAULT_MODE = 'recent'

/**
 * Coerce one unknown value into a supported mode.
 * @param {unknown} value - candidate mode from config, store, or a request.
 * @param {string} [fallback] - mode returned when the candidate is invalid.
 * @returns {string} a supported mode.
 */
export function normalizeMode(value, fallback = DEFAULT_MODE) {
  return typeof value === 'string' && SORT_MODES.includes(value) ? value : fallback
}

/**
 * Keep only non-empty, unique workspace ids, preserving order.
 * @param {unknown} value - candidate pin list.
 * @returns {string[]} the normalized pin list.
 */
export function normalizePinned(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const pinned = []
  for (const item of value) {
    if (typeof item !== 'string' || item === '') continue
    if (seen.has(item)) continue
    seen.add(item)
    pinned.push(item)
  }
  return pinned
}

/**
 * Normalize a persisted or configured state object.
 * @param {unknown} raw - parsed store, config, or request body.
 * @param {{mode?: string}} [defaults] - fallback mode.
 * @returns {{mode: string, pinned: string[]}} complete state.
 */
export function normalizeState(raw, defaults = {}) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    mode: normalizeMode(source.mode, normalizeMode(defaults.mode)),
    pinned: normalizePinned(source.pinned),
  }
}

/**
 * Compare two workspace titles the way a person reads a sorted list: locale
 * collation first (numeric runs stay in human order), then a deterministic
 * code-unit tie-break so equal-insensitive titles never swap places.
 * @param {{title?: unknown}} left - first workspace.
 * @param {{title?: unknown}} right - second workspace.
 * @returns {number} negative, zero, or positive comparison result.
 */
export function compareTitles(left, right) {
  const a = typeof left?.title === 'string' ? left.title : ''
  const b = typeof right?.title === 'string' ? right.title : ''
  const collated = a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  if (collated !== 0) return collated
  if (a === b) return 0
  return a < b ? -1 : 1
}

/**
 * Latest known activity of one workspace: the newest member Session activity,
 * falling back to the workspace's own creation time when it has no member with
 * a known timestamp. This mirrors the Host Session list semantics
 * (`max(header.createdAt, sessionListMetadata.lastPromptAt)`).
 * @param {{sessionIds?: readonly string[], createdAt?: string}} workspace - registry entity view.
 * @param {Map<string, number>|Record<string, number>} activity - per-Session activity map.
 * @returns {number} epoch milliseconds, never NaN.
 */
export function workspaceActivity(workspace, activity) {
  let latest = Number.NEGATIVE_INFINITY
  for (const sessionId of workspace?.sessionIds ?? []) {
    const value = activity instanceof Map
      ? activity.get(String(sessionId))
      : activity?.[String(sessionId)]
    if (typeof value === 'number' && Number.isFinite(value)) latest = Math.max(latest, value)
  }
  if (latest === Number.NEGATIVE_INFINITY) {
    const created = Date.parse(workspace?.createdAt ?? '')
    latest = Number.isFinite(created) ? created : 0
  }
  return latest
}

/**
 * Build the complete desired workspace order for one mode.
 *
 * Pinned workspaces always lead, in pin order (most recently pinned first).
 * - `recent`: remaining workspaces by latest activity, newest first.
 * - `name`: remaining workspaces by title.
 * - `manual`: remaining workspaces keep their current registry order.
 *
 * Ties keep the current registry position, so repeated passes never jitter.
 * @param {object} input - ordering input.
 * @param {readonly object[]} input.workspaces - registry entities in durable order.
 * @param {Map<string, number>|Record<string, number>} [input.activity] - per-Session activity.
 * @param {readonly string[]} [input.pinned] - pinned workspace ids, newest first.
 * @param {string} [input.mode] - one of {@link SORT_MODES}.
 * @returns {{order: string[], pinned: string[], activity: Map<string, number>}} the plan.
 */
export function planWorkspaceOrder({ workspaces, activity = new Map(), pinned = [], mode = DEFAULT_MODE }) {
  const entries = workspaces.map((workspace, position) => ({
    id: String(workspace.id),
    workspace,
    position,
    activity: workspaceActivity(workspace, activity),
  }))
  const known = new Set(entries.map(entry => entry.id))
  const effectivePins = normalizePinned(pinned).filter(id => known.has(id))
  const pinnedSet = new Set(effectivePins)
  const rest = entries.filter(entry => !pinnedSet.has(entry.id))
  const normalizedMode = normalizeMode(mode)
  if (normalizedMode === 'name') {
    rest.sort((left, right) => compareTitles(left.workspace, right.workspace) || left.position - right.position)
  } else if (normalizedMode === 'recent') {
    rest.sort((left, right) => right.activity - left.activity || left.position - right.position)
  }
  return {
    order: [...effectivePins, ...rest.map(entry => entry.id)],
    pinned: effectivePins,
    activity: new Map(entries.map(entry => [entry.id, entry.activity])),
  }
}

/**
 * Compute the minimal ordered list of `insertBefore` moves that turns the
 * current durable order into the target order.
 *
 * The registry offers one DOM-like primitive: move `id` before `beforeId`
 * (append when omitted). Walking the target from its tail keeps the already
 * positioned suffix stable and emits no move for an element that is already
 * immediately before its successor.
 * @param {readonly string[]} current - current durable workspace order.
 * @param {readonly string[]} target - desired workspace order.
 * @returns {Array<{id: string, beforeId?: string}>} moves in execution order.
 */
export function orderMoves(current, target) {
  const working = current.map(String)
  const moves = []
  for (let index = target.length - 1; index >= 0; index -= 1) {
    const id = String(target[index])
    const from = working.indexOf(id)
    if (from === -1) continue
    const successor = index + 1 < target.length ? String(target[index + 1]) : undefined
    if (successor === undefined) {
      if (from === working.length - 1) continue
      working.splice(from, 1)
      working.push(id)
      moves.push({ id })
      continue
    }
    const before = working.indexOf(successor)
    if (before === -1) continue
    if (from === before - 1) continue
    working.splice(from, 1)
    working.splice(working.indexOf(successor), 0, id)
    moves.push({ id, beforeId: successor })
  }
  return moves
}
