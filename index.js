/**
 * dsh-workspace-sort — Host half.
 *
 * The sidebar renders Workspace groups in the Host registry's durable order.
 * This plugin owns that order: it keeps the user's chosen sorting mode
 * (recent activity, title, or manual) plus a pin set in a small JSON store and
 * applies the result through `workspaceRegistry.insertBefore`, the only Host
 * primitive that reorders the durable list. Reordering therefore survives
 * restarts and reaches every client through the existing Workspace follow
 * stream — no DOM writing, no second sidebar.
 *
 * Activity is the same number the Session list shows: the Session's
 * `updatedAt` (`max(createdAt, sessionListMetadata.lastPromptAt)`). The initial
 * map comes from one `sessionController.list()` call; afterwards the
 * `api-session/added` / `api-session/activity` events keep it current, so no
 * timer polls the Session store.
 *
 * The Settings page reads and changes the state through this plugin's own JSON
 * route (`/workspace-sort/api`), mirroring the pattern of other local bundles.
 * A state change is persisted before it is committed to memory, so a failed
 * disk write never leaves the page and the sidebar disagreeing with the store.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  DEFAULT_MODE,
  SORT_MODES,
  normalizeMode,
  normalizeState,
  orderMoves,
  planWorkspaceOrder,
} from './lib/core.js'

export const name = 'workspace-sort'

/** The registry is the entire point of the plugin; everything else is optional. */
export const inject = ['workspaceRegistry']

const ROUTE_PREFIX = '/workspace-sort/api'
const STATE_VERSION = 1
const MAX_REORDER_RETRIES = 3

/** Values a profile may override in its patch layer; the store overrides them. */
const DEFAULTS = Object.freeze({
  /** Sorting mode used until the settings page stores one. */
  sortMode: DEFAULT_MODE,
  /** Debounce for activity-driven reorders, in milliseconds. */
  reorderDelayMs: 600,
})

function resolveDshHome() {
  const custom = process.env.DSH_HOME
  if (typeof custom === 'string' && custom.trim() !== '') return custom.trim()
  return join(homedir(), '.dsh')
}

function storePath() {
  return join(resolveDshHome(), 'workspace-sort', 'state.json')
}

let writeQueue = Promise.resolve()

function enqueueWrite(task) {
  const next = writeQueue.then(task, task)
  writeQueue = next.then(() => {}, () => {})
  return next
}

/**
 * Coerce one plugin config object into the complete config shape.
 * @param raw - patch config object.
 * @returns every config key with a usable value.
 */
export function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const delay = Number(source.reorderDelayMs)
  return {
    sortMode: normalizeMode(source.sortMode),
    reorderDelayMs: Number.isFinite(delay) ? Math.min(10_000, Math.max(0, Math.round(delay))) : DEFAULTS.reorderDelayMs,
  }
}

/**
 * Read the plugin-owned store.
 * @param defaultMode - mode used when the file is absent, unreadable, or names
 *   no supported mode.
 * @returns `{mode, pinned}` with a usable mode.
 */
async function readStore(defaultMode) {
  const file = storePath()
  const fallback = normalizeState({}, { mode: defaultMode })
  if (!existsSync(file)) return fallback
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
    return normalizeState(parsed, { mode: defaultMode })
  } catch {
    return fallback
  }
}

/**
 * Write one complete state snapshot atomically.
 * @param state - the state to persist.
 */
async function writeStore(state) {
  const file = storePath()
  const directory = dirname(file)
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  const payload = {
    version: STATE_VERSION,
    mode: state.mode,
    pinned: [...state.pinned],
    updatedAt: new Date().toISOString(),
  }
  await writeFile(temporary, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
}

/**
 * Persist one state snapshot through the serialized write queue.
 * @param state - the snapshot to write.
 * @returns a promise that settles when the write is durable.
 */
function saveState(state) {
  const snapshot = { mode: state.mode, pinned: [...state.pinned] }
  return enqueueWrite(async () => { await writeStore(snapshot) })
}

/**
 * Schedule a reorder pass, coalescing bursts of Session events.
 * @param app - the plugin instance state.
 * @param delay - override debounce in milliseconds.
 */
function scheduleApply(app, delay) {
  if (app.disposed) return
  if (app.timer !== null) clearTimeout(app.timer)
  const wait = Math.max(0, delay ?? app.config.reorderDelayMs)
  app.timer = setTimeout(() => {
    app.timer = null
    void applyOrder(app)
  }, wait)
  if (typeof app.timer.unref === 'function') app.timer.unref()
}

/**
 * Read every visible Session's activity into the plugin's map.
 * @param app - the plugin instance state.
 * @returns whether the initial activity map could be read.
 */
async function loadActivity(app, ctx = app.ctx) {
  const controller = ctx.get('sessionController')
  if (controller === undefined || typeof controller.list !== 'function') {
    app.ctx.logger?.warn?.('workspace-sort: sessionController is unavailable; recent sorting falls back to Workspace creation time')
    return false
  }
  const abort = new AbortController()
  const timer = setTimeout(() => { abort.abort() }, 60_000)
  if (typeof timer.unref === 'function') timer.unref()
  try {
    const listed = await controller.list({}, abort.signal)
    const items = Array.isArray(listed?.items) ? listed.items : []
    for (const item of items) {
      if (typeof item?.sessionId !== 'string') continue
      // A blank Session is the provisional 'New Session' row: it is listed only
      // while selected and hidden again after switching away. Its creation time
      // is not user activity, so it must never reorder the Workspace list.
      if (item.blank === true) continue
      if (typeof item.updatedAt !== 'number' || !Number.isFinite(item.updatedAt)) continue
      const previous = app.activity.get(item.sessionId) ?? Number.NEGATIVE_INFINITY
      if (item.updatedAt > previous) app.activity.set(item.sessionId, item.updatedAt)
    }
    return true
  } catch (error) {
    app.ctx.logger?.warn?.(`workspace-sort: could not read Session activity: ${String(error)}`)
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Latest real Session activity of one Workspace, or `null` when it has none.
 * @param workspace - registry entity.
 * @param activity - per-Session activity map.
 * @returns the newest member activity, or `null`.
 */
function latestSessionActivity(workspace, activity) {
  let latest = null
  for (const sessionId of workspace?.sessionIds ?? []) {
    const value = activity.get(String(sessionId))
    if (typeof value === 'number' && Number.isFinite(value) && (latest === null || value > latest)) latest = value
  }
  return latest
}

/**
 * Recompute the desired order and apply only the moves it needs.
 *
 * A failed move (a Workspace deleted between the plan and the write) schedules
 * a small bounded retry instead of reporting a half-applied order as success.
 * @param app - the plugin instance state.
 * @returns the number of registry moves performed, or `null` when unavailable.
 */
async function applyOrder(app) {
  if (app.disposed) return null
  if (app.running !== null) {
    app.pending = true
    return app.running
  }
  app.running = (async () => {
    try {
      const registry = app.ctx.get('workspaceRegistry')
      if (registry === undefined || typeof registry.list !== 'function') return null
      const workspaces = registry.list()
      const plan = planWorkspaceOrder({
        workspaces,
        activity: app.activity,
        pinned: app.state.pinned,
        mode: app.state.mode,
      })
      await syncPins(app, plan.pinned)
      const current = workspaces.map(workspace => String(workspace.id))
      const moves = orderMoves(current, plan.order)
      let applied = 0
      let failed = false
      for (const move of moves) {
        if (app.disposed) break
        try {
          await registry.insertBefore(move.id, move.beforeId)
          applied += 1
        } catch (error) {
          // A concurrent delete can invalidate one move; retry the recomputed plan.
          app.ctx.logger?.warn?.(`workspace-sort: could not move Workspace ${move.id}: ${String(error)}`)
          failed = true
          break
        }
      }
      if (failed) {
        app.retries += 1
        if (app.retries <= MAX_REORDER_RETRIES) scheduleApply(app, Math.max(1000, app.config.reorderDelayMs))
      } else {
        app.retries = 0
      }
      return applied
    } finally {
      app.running = null
      if (app.pending && !app.disposed) {
        app.pending = false
        scheduleApply(app, 0)
      }
    }
  })()
  return app.running
}

/**
 * Drop pin ids that no longer name a registered Workspace.
 * @param app - the plugin instance state.
 * @param effectivePins - pins the plan could honor, in order.
 */
async function syncPins(app, effectivePins) {
  if (effectivePins.length === app.state.pinned.length
    && effectivePins.every((id, index) => id === app.state.pinned[index])) return
  const next = { mode: app.state.mode, pinned: [...effectivePins] }
  try {
    await saveState(next)
    app.state = next
  } catch (error) {
    app.ctx.logger?.warn?.(`workspace-sort: could not save pruned pins: ${String(error)}`)
  }
}

/**
 * Build the JSON payload the settings page renders.
 * @param app - the plugin instance state.
 * @returns the complete state view.
 */
function statePayload(app) {
  const registry = app.ctx.get('workspaceRegistry')
  const workspaces = registry === undefined || typeof registry.list !== 'function' ? [] : registry.list()
  const plan = planWorkspaceOrder({
    workspaces,
    activity: app.activity,
    pinned: app.state.pinned,
    mode: app.state.mode,
  })
  const byId = new Map(workspaces.map(workspace => [String(workspace.id), workspace]))
  const pinnedSet = new Set(plan.pinned)
  return {
    ok: true,
    mode: app.state.mode,
    defaults: { sortMode: app.config.sortMode },
    capabilities: {
      sessionController: app.ctx.get('sessionController') !== undefined,
      activitySeeded: app.activitySeeded,
    },
    workspaces: plan.order.map((id) => {
      const workspace = byId.get(id)
      const lastActivityAt = workspace === undefined ? null : latestSessionActivity(workspace, app.activity)
      return {
        id,
        title: workspace?.title ?? '',
        path: workspace?.path ?? '',
        createdAt: workspace?.createdAt ?? null,
        sessionCount: Array.isArray(workspace?.sessionIds) ? workspace.sessionIds.length : 0,
        lastActivityAt,
        activitySource: lastActivityAt === null ? 'created' : 'session',
        pinned: pinnedSet.has(id),
      }
    }),
    storePath: storePath(),
  }
}

/**
 * Apply one settings-page mode write.
 * @param app - the plugin instance state.
 * @param body - request body carrying `mode`.
 * @returns the new effective mode.
 */
async function applyMode(app, body) {
  if (typeof body.mode !== 'string' || !SORT_MODES.includes(body.mode)) {
    throw codedError('invalid-mode', `mode must be one of: ${SORT_MODES.join(', ')}`, 400)
  }
  if (app.state.mode !== body.mode) {
    // Persist first: a failed write must not leave memory ahead of the store.
    const next = { mode: body.mode, pinned: [...app.state.pinned] }
    await saveState(next)
    app.state = next
  }
  // Re-apply even when the mode is unchanged: a native drag may have left the
  // durable order unsorted while the page shows the same mode.
  await applyOrder(app)
  return app.state.mode
}

/**
 * Pin or unpin one Workspace.
 * @param app - the plugin instance state.
 * @param body - request body carrying `workspaceId` and `pinned`.
 * @returns the new pin list.
 */
async function applyPin(app, body) {
  const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : ''
  if (workspaceId === '') throw codedError('invalid-workspace-id', 'workspaceId is required', 400)
  if (typeof body.pinned !== 'boolean') throw codedError('invalid-pin', 'pinned must be a boolean', 400)
  const registry = app.ctx.get('workspaceRegistry')
  if (registry === undefined || typeof registry.get !== 'function' || registry.get(workspaceId) === undefined) {
    throw codedError('unknown-workspace', `unknown Workspace: ${workspaceId}`, 404)
  }
  const without = app.state.pinned.filter(id => id !== workspaceId)
  const nextPinned = body.pinned ? [workspaceId, ...without] : without
  const next = { mode: app.state.mode, pinned: nextPinned }
  await saveState(next)
  app.state = next
  await applyOrder(app)
  return [...app.state.pinned]
}

/**
 * Reset pins and the mode back to the plugin config defaults.
 * @param app - the plugin instance state.
 * @returns the restored state.
 */
async function applyReset(app) {
  const next = { mode: app.config.sortMode, pinned: [] }
  await saveState(next)
  app.state = next
  await applyOrder(app)
  return { ...app.state }
}

/**
 * One error carrying the HTTP status and a stable code the page can localize.
 * @param code - stable machine-readable code.
 * @param message - English diagnostic message.
 * @param status - HTTP status to answer with.
 * @returns the tagged error.
 */
function codedError(code, message, status) {
  const error = new Error(message)
  error.code = code
  error.status = status
  return error
}

/**
 * Read a JSON request body.
 * @param request - the incoming HTTP request.
 * @param limit - maximum accepted byte length.
 * @returns the parsed object, or `null` when the body is unusable.
 */
function readJsonBody(request, limit = 64 * 1024) {
  return new Promise((resolve) => {
    const chunks = []
    let bytes = 0
    request.on('data', (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > limit) return
      chunks.push(buffer)
    })
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        const parsed = raw.trim() === '' ? {} : JSON.parse(raw)
        resolve(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null)
      } catch {
        resolve(null)
      }
    })
    request.on('error', () => { resolve(null) })
  })
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(value))
}

function describeFailure(error) {
  const source = error !== null && typeof error === 'object' ? error : {}
  return {
    name: typeof source.name === 'string' ? source.name : 'Error',
    message: typeof source.message === 'string' ? source.message : String(error),
    code: typeof source.code === 'string' ? source.code : undefined,
    status: Number.isInteger(source.status) ? source.status : undefined,
  }
}

/**
 * Register the settings page JSON route.
 * @param app - the plugin instance state.
 * @returns the disposer, or `undefined` when this profile has no Web server.
 */
function registerRoutes(app) {
  const webServer = app.ctx.get('webServer')
  if (webServer === undefined || typeof webServer.register !== 'function') return undefined
  const dispatch = async (request, response, peer) => {
    try {
      if (peer !== undefined) {
        // DSH 0.3 checks the request source and authenticates before dispatch.
        // Not every authenticated Peer is the local owner: this API mutates
        // shared workspace order and exposes local paths.
        if (peer?.principal?.kind !== 'owner') {
          return sendJson(response, 403, { ok: false, error: 'forbidden', code: 'rejected' })
        }
      } else {
        // DSH 0.2 has no authenticated WebServer route handlers. Keep its
        // Connection fence, and fail closed when neither API is available.
        const connection = app.ctx.get('connection')
        if (connection === undefined || typeof connection.requestRejection !== 'function') {
          return sendJson(response, 503, { ok: false, error: 'connection service unavailable', code: 'unavailable' })
        }
        const rejection = connection.requestRejection(request)
        if (rejection !== undefined) {
          return sendJson(response, rejection, { ok: false, error: 'forbidden', code: 'rejected' })
        }
      }
      const url = new URL(request.url ?? '/', 'http://localhost')
      const route = url.pathname.slice(ROUTE_PREFIX.length).replace(/^\//, '')
      const method = request.method === 'HEAD' ? 'GET' : request.method
      if (method === 'GET' && (route === '' || route === 'state')) {
        return sendJson(response, 200, statePayload(app))
      }
      if (method === 'POST' && route === 'mode') {
        const body = await readJsonBody(request)
        if (body === null) throw codedError('invalid-body', 'invalid JSON body', 400)
        await applyMode(app, body)
        return sendJson(response, 200, statePayload(app))
      }
      if (method === 'POST' && route === 'pin') {
        const body = await readJsonBody(request)
        if (body === null) throw codedError('invalid-body', 'invalid JSON body', 400)
        await applyPin(app, body)
        return sendJson(response, 200, statePayload(app))
      }
      if (method === 'POST' && route === 'reset') {
        await applyReset(app)
        return sendJson(response, 200, statePayload(app))
      }
      return sendJson(response, 404, { ok: false, error: 'not found', code: 'not-found' })
    } catch (error) {
      const failure = describeFailure(error)
      app.ctx.logger?.warn?.(`workspace-sort: request failed: ${failure.message}`)
      return sendJson(response, failure.status ?? 500, {
        ok: false,
        error: failure.message,
        ...(failure.code === undefined ? {} : { code: failure.code }),
      })
    }
  }
  return webServer.register({
    kind: 'prefix',
    auth: 'required',
    path: ROUTE_PREFIX,
    handler: dispatch,
  })
}

/**
 * Host entry: load the store, seed activity, keep it current, and expose the
 * settings route.
 * @param ctx - the plugin's Cordis context.
 * @param config - the Loader row's config object.
 * @returns a disposer that clears the timer and the route.
 */
export function apply(ctx, config) {
  const pluginConfig = normalizeConfig(config)
  const app = {
    ctx,
    config: pluginConfig,
    state: { mode: pluginConfig.sortMode, pinned: [] },
    activity: new Map(),
    activitySeeded: false,
    timer: null,
    running: null,
    pending: false,
    retries: 0,
    disposed: false,
  }

  let disposeRoute
  try {
    disposeRoute = registerRoutes(app)
  } catch (error) {
    ctx.logger?.warn?.(`workspace-sort: settings route skipped: ${String(error)}`)
  }

  // Session activity: the author's own prompt time is the ordering key.
  ctx.on('api-session/activity', (sessionId, updatedAt) => {
    if (typeof sessionId !== 'string' || typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return
    const previous = app.activity.get(sessionId) ?? 0
    if (updatedAt <= previous) return
    app.activity.set(sessionId, updatedAt)
    scheduleApply(app)
  })
  ctx.on('api-session/added', (summary) => {
    const sessionId = typeof summary?.sessionId === 'string' ? summary.sessionId : ''
    const updatedAt = typeof summary?.updatedAt === 'number' ? summary.updatedAt : NaN
    if (sessionId === '' || !Number.isFinite(updatedAt)) return
    // The same placeholder rule as the seed read: a blank Session (agent created
    // or disposed, still without a prompt) contributes no activity.
    if (summary?.blank === true) return
    const previous = app.activity.get(sessionId) ?? 0
    if (updatedAt > previous) app.activity.set(sessionId, updatedAt)
    scheduleApply(app)
  })
  // Workspace membership, titles, creation, deletion, and external order edits.
  ctx.on('domain/changed', (change) => {
    if (change?.domain !== 'workspace') return
    scheduleApply(app)
  })

  const initialized = (async () => {
    try {
      const stored = await readStore(app.config.sortMode)
      if (app.disposed) return
      app.state = stored
    } catch (error) {
      ctx.logger?.warn?.(`workspace-sort: initialization failed: ${String(error)}`)
    }
  })()

  const seedActivity = async (scope) => {
    await initialized
    if (app.disposed) return
    app.activitySeeded = await loadActivity(app, scope)
    await applyOrder(app)
  }
  // The session controller may mount after this bundle's required registry.
  // Wait for its readiness without blocking registry-only profiles.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['sessionController'], seedActivity)
    // A registry-only profile has no Web route and may never mount a session
    // controller. Preserve its creation-time fallback.
    if (disposeRoute === undefined) void initialized.then(() => applyOrder(app))
  } else {
    void seedActivity(ctx)
  }

  return () => {
    app.disposed = true
    if (app.timer !== null) {
      clearTimeout(app.timer)
      app.timer = null
    }
    try {
      disposeRoute?.()
    } catch {}
  }
}
