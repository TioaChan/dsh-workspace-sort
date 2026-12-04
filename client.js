/**
 * dsh-workspace-sort — Client half.
 *
 * One Settings page ("工作区排序 / Workspace order"): the sorting mode and the
 * pin set. The Host half owns the ordering, the Session activity map, and the
 * store; this module only reads and writes through the plugin's own JSON route,
 * so the page stays correct after a reconnect without a second state owner.
 *
 * The page is a plain Settings section built from React and the host theme
 * tokens; it does not import any Harness Client package and does not touch DOM
 * it does not own.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-workspace-sort',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'workspace-sort'
    const ROUTE = '/workspace-sort/api'
    const REQUEST_TIMEOUT_MS = 15_000
    const MODES = ['recent', 'name', 'manual']

    const ZH = {
      sectionTitle: '工作区排序',
      description: '决定侧栏「工作区」分组的排列顺序：按最近活跃、按名称，或保持手动顺序；置顶的工作区始终排在最前。保存后立即重排，无需重启。',
      modeTitle: '排序方式',
      modeHint: '只改变工作区分组的顺序，工作区内的会话顺序不受影响。',
      'mode.recent.title': '按最近活跃',
      'mode.recent.hint': '组内会话最近收到用户提示的工作区排在最前；没有会话活动时按工作区创建时间。自动排序会覆盖你在侧栏拖拽出来的顺序。',
      'mode.name.title': '按名称',
      'mode.name.hint': '按工作区名称自然排序，名称里的数字按数值比较（如「项目 2」排在「项目 10」前面）。自动排序会覆盖手动拖拽顺序。',
      'mode.manual.title': '手动',
      'mode.manual.hint': '只把置顶工作区放到最前，其余保持当前顺序；切换后不再随会话活动自动重排。',
      workspaceCount: '共 {count} 个',
      pinnedTitle: '置顶工作区',
      pinnedHint: '置顶的工作区排在「工作区」列表最前；工作区被删除后，其置顶记录会自动清理。',
      pinnedSection: '已置顶（{count}）',
      othersSection: '其他工作区（{count}）',
      pin: '置顶',
      unpin: '取消置顶',
      sessionCount: '会话：{count}',
      lastActive: '最近活跃：{time}',
      created: '创建于 {time}',
      noSessions: '还没有会话',
      justNow: '刚刚',
      minutesAgo: '{count} 分钟前',
      hoursAgo: '{count} 小时前',
      daysAgo: '{count} 天前',
      loading: '正在读取…',
      retry: '重试',
      refresh: '刷新',
      loadFailed: '读取失败：{message}',
      saveFailed: '保存失败：{message}',
      saved: '已保存',
      saving: '保存中…',
      noWorkspaces: '还没有工作区。在侧栏新建工作区后，这里会显示排序与置顶设置。',
      reset: '恢复默认',
      resetConfirm: '清空 {count} 个置顶，并把排序方式恢复为「{mode}」？',
      resetYes: '确认恢复',
      resetNo: '取消',
      resetDone: '已恢复：{mode}',
      storeHint: '置顶与排序方式保存在 {path}。',
      missingSessionController: '当前 profile 无法读取会话活动，最近活跃排序会退化为按工作区创建时间。',
      forbidden: '没有权限：请从 DSH 应用内打开此设置页。',
      hostMissing: '插件的 Host 端没有加载，无法读取或保存设置。',
      timeout: '请求超时，请重试。',
      invalidRequest: '请求无效：{message}',
      workspaceGone: '这个工作区已被删除，列表已刷新。',
      footerNote: '插件只改变工作区分组的顺序；会话内容、文件与工作区记录本身不会被修改。',
    }

    const EN = {
      sectionTitle: 'Workspace order',
      description: 'Choose how sidebar workspaces are ordered — by latest activity, by name, or in the manual order — and pin the ones that should stay on top. Changes apply immediately without a restart.',
      modeTitle: 'Sorting mode',
      modeHint: 'Changes only the order of workspace groups; Sessions inside a workspace keep their own order.',
      'mode.recent.title': 'Latest activity',
      'mode.recent.hint': 'A workspace rises when one of its Sessions receives a user prompt. A workspace without Session activity falls back to its creation time. Automatic sorting overrides the order you drag in the sidebar.',
      'mode.name.title': 'Name',
      'mode.name.hint': 'Natural title order, with numeric runs compared as numbers ("Project 2" before "Project 10"). Automatic sorting overrides manual drag order.',
      'mode.manual.title': 'Manual',
      'mode.manual.hint': 'Only pinned workspaces move to the top; the rest keep their current order and no longer follow Session activity.',
      workspaceCount: '{count} total',
      pinnedTitle: 'Pinned workspaces',
      pinnedHint: 'Pinned workspaces lead the workspace list; a pin is cleaned up automatically after its workspace is deleted.',
      pinnedSection: 'Pinned ({count})',
      othersSection: 'Other workspaces ({count})',
      pin: 'Pin',
      unpin: 'Unpin',
      sessionCount: 'Sessions: {count}',
      lastActive: 'Last active: {time}',
      created: 'Created {time}',
      noSessions: 'No Sessions yet',
      justNow: 'just now',
      minutesAgo: '{count} min ago',
      hoursAgo: '{count} h ago',
      daysAgo: '{count} d ago',
      loading: 'Loading…',
      retry: 'Retry',
      refresh: 'Refresh',
      loadFailed: 'Could not load: {message}',
      saveFailed: 'Could not save: {message}',
      saved: 'Saved',
      saving: 'Saving…',
      noWorkspaces: 'No workspaces yet. Create one in the sidebar and its ordering appears here.',
      reset: 'Reset to defaults',
      resetConfirm: 'Clear {count} pin(s) and restore the sorting mode "{mode}"?',
      resetYes: 'Reset now',
      resetNo: 'Cancel',
      resetDone: 'Restored: {mode}',
      storeHint: 'Pins and mode are stored in {path}.',
      missingSessionController: 'This profile cannot read Session activity, so latest-activity sorting falls back to workspace creation time.',
      forbidden: 'Not permitted: open this settings page from inside the DSH app.',
      hostMissing: 'The plugin Host half is not loaded, so its settings cannot be read or saved.',
      timeout: 'The request timed out. Try again.',
      invalidRequest: 'Invalid request: {message}',
      workspaceGone: 'That workspace was deleted; the list has been refreshed.',
      footerNote: 'The plugin only changes the order of workspace groups; Session content, files, and workspace records are never modified.',
    }

    const CSS = `
.dshws-root { display: flex; flex-direction: column; width: 100%; font-size: 14px; }
.dshws-description { margin: 0 0 12px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.dshws-block { padding: 16px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dshws-block:last-of-type { border-bottom: none; }
.dshws-blockTitle { font-size: 14px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dshws-blockHint { margin-top: 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dshws-modes { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.dshws-mode { display: flex; align-items: flex-start; gap: 12px; width: 100%; box-sizing: border-box; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dshws-mode:hover { border-color: var(--dsw-alias-brand-primary); }
.dshws-mode[aria-checked='true'] { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1)); }
.dshws-mode:disabled { opacity: 0.6; cursor: default; }
.dshws-radio { flex: 0 0 auto; box-sizing: border-box; width: 16px; height: 16px; margin-top: 2px; border: 1.5px solid var(--dsw-alias-border-l1, var(--dsw-alias-border-l2)); border-radius: 50%; }
.dshws-mode[aria-checked='true'] .dshws-radio { border-color: var(--dsw-alias-brand-primary); background: radial-gradient(circle, var(--dsw-alias-brand-primary) 0 4px, transparent 4.5px); }
.dshws-modeText { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dshws-modeTitle { font-size: 14px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dshws-modeHint { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dshws-listHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 16px; }
.dshws-listActions { display: flex; align-items: center; gap: 10px; }
.dshws-listCount { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshws-link { padding: 0; border: none; background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-size: 12px; cursor: pointer; }
.dshws-link:disabled { opacity: 0.45; cursor: default; }
.dshws-groupLabel { margin-top: 12px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; letter-spacing: 0.02em; text-transform: uppercase; }
.dshws-list { display: flex; flex-direction: column; margin-top: 4px; }
.dshws-row { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dshws-row:last-child { border-bottom: none; }
.dshws-rowText { min-width: 0; flex: 1 1 auto; }
.dshws-rowTitle { font-size: 14px; line-height: 20px; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshws-rowMeta { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshws-rowPath { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshws-pin { display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: 0 0 auto; height: 28px; padding: 0 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; }
.dshws-pin:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary); }
.dshws-pin[aria-pressed='true'] { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary-foreground, #fff); }
.dshws-pin:disabled { opacity: 0.5; cursor: default; }
.dshws-pinIcon { display: block; width: 12px; height: 12px; }
.dshws-status { margin-top: 12px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dshws-error { color: var(--dsw-alias-state-error-primary); }
.dshws-ok { color: var(--dsw-alias-state-success-primary); }
.dshws-warning { margin-top: 8px; color: var(--dsw-alias-state-warn-primary, var(--dsw-alias-state-error-primary)); font-size: 12px; line-height: 18px; }
.dshws-note { margin-top: 8px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; word-break: break-all; }
.dshws-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
.dshws-confirm { flex: 1 1 100%; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dshws-button { display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 14px; border: none; border-radius: 8px; font: inherit; font-size: 13px; cursor: pointer; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary-foreground, #fff); }
.dshws-button.dshws-quiet { background: transparent; border: 0.5px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); }
.dshws-button:disabled { opacity: 0.45; cursor: not-allowed; }
.dshws-mode:focus-visible, .dshws-pin:focus-visible, .dshws-button:focus-visible, .dshws-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
`

    /** Resolve the API path against a possibly prefixed deployment base. */
    function apiUrl(path) {
      const document_ = globalThis.document
      const raw = document_ === undefined || document_ === null ? undefined : document_.baseURI
      if (typeof raw !== 'string' || raw === '') return path
      try {
        const url = new URL(raw)
        const lastSlash = url.pathname.lastIndexOf('/')
        const lastSegment = url.pathname.slice(lastSlash + 1)
        if (/\.(html?|php|aspx?|jsp)$/i.test(lastSegment)) {
          url.pathname = url.pathname.slice(0, lastSlash + 1)
        } else if (!url.pathname.endsWith('/')) {
          url.pathname += '/'
        }
        return new URL(path.slice(1), url.href).href
      } catch {
        return path
      }
    }

    /**
     * Call the plugin route. A bounded timeout keeps a missing Host half from
     * leaving the page on "loading" forever; HTTP status and the Host's stable
     * error code stay on the thrown error for localized messages.
     */
    async function request(method, route, body) {
      const controller = new AbortController()
      const timer = setTimeout(() => { controller.abort() }, REQUEST_TIMEOUT_MS)
      try {
        const response = await fetch(apiUrl(`${ROUTE}/${route}`), {
          method,
          credentials: 'same-origin',
          headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
          body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
          signal: controller.signal,
        })
        const payload = await response.json().catch(() => null)
        if (!response.ok) {
          const error = new Error(payload !== null && typeof payload.error === 'string' ? payload.error : `HTTP ${response.status}`)
          error.status = response.status
          if (payload !== null && typeof payload.code === 'string') error.code = payload.code
          throw error
        }
        if (payload === null || payload.ok !== true) throw new Error('unexpected response')
        return payload
      } finally {
        clearTimeout(timer)
      }
    }

    /** Turn one request failure into a localized, actionable sentence. */
    function describeError(error, t) {
      if (error !== null && typeof error === 'object' && error.name === 'AbortError') return t('timeout')
      const code = error !== null && typeof error === 'object' ? error.code : undefined
      const status = error !== null && typeof error === 'object' ? error.status : undefined
      if (code === 'unknown-workspace') return t('workspaceGone')
      if (code === 'invalid-mode' || code === 'invalid-body' || code === 'invalid-pin' || code === 'invalid-workspace-id') {
        return t('invalidRequest', { message: String(error.message) })
      }
      if (status === 401 || status === 403 || code === 'rejected') return t('forbidden')
      if (status === 404 || status === 503 || code === 'unavailable') return t('hostMissing')
      return String(error !== null && typeof error === 'object' && typeof error.message === 'string' ? error.message : error)
    }

    /** Format a relative activity time, falling back to a localized date. */
    function formatRelative(value, t, now, activeLocale) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return t('noSessions')
      const delta = Math.max(0, now - value)
      if (delta < 60_000) return t('justNow')
      if (delta < 3_600_000) return t('minutesAgo', { count: Math.floor(delta / 60_000) })
      if (delta < 86_400_000) return t('hoursAgo', { count: Math.floor(delta / 3_600_000) })
      if (delta < 30 * 86_400_000) return t('daysAgo', { count: Math.floor(delta / 86_400_000) })
      return formatDate(value, activeLocale)
    }

    /** Format one date in the active DSH locale. */
    function formatDate(value, activeLocale) {
      try {
        return new Date(value).toLocaleDateString(activeLocale === '' ? undefined : activeLocale)
      } catch {
        return new Date(value).toISOString().slice(0, 10)
      }
    }

    /** Filled or outlined pin glyph. */
    function PinIcon(props) {
      const filled = typeof props === 'object' && props !== null && props.filled === true
      return h('svg', {
        viewBox: '0 0 16 16',
        className: 'dshws-pinIcon',
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: false,
      },
        h('path', { d: 'M9.4 1.8 14.2 6.6l-1.5 1.5-.9-.3-2.3 2.3.2 1.9-1.1 1.1-2.4-2.4-2.6 2.6-.7-.7 2.6-2.6L5 8.1l1.1-1.1 1.9.2 2.3-2.3-.3-.9z' }))
    }

    /** The Settings navigation glyph: ordered rows with a moving arrow. */
    function OrderIcon(props) {
      const size = typeof props === 'object' && props !== null && Number.isFinite(props.size) ? props.size : 16
      return h('svg', {
        viewBox: '0 0 16 16',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: false,
      },
        h('path', { d: 'M2 3.8h8' }),
        h('path', { d: 'M2 8h6' }),
        h('path', { d: 'M2 12.2h4.5' }),
        h('path', { d: 'M12.6 6.2 14.4 8l-1.8 1.8' }),
        h('path', { d: 'M13.3 8h-3.1' }))
    }

    /** Bound locale access installed by the module's apply. */
    const localeRef = { current: null }

    /** The Settings page. */
    function WorkspaceSortSection() {
      const locale = localeRef.current
      const [, setLocaleRevision] = useState(0)
      useEffect(() => {
        if (locale === null) return undefined
        return locale.subscribe(() => { setLocaleRevision(revision => revision + 1) })
      }, [locale])
      const t = useMemo(() => (locale === null ? key => key : locale.bind(NS)), [locale])
      const activeLocale = (locale !== null && typeof locale.active === 'function' ? locale.active() : '') || ''
      const [state, setState] = useState(null)
      const [loadError, setLoadError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(null)
      const busyRef = useRef(null)
      const [notice, setNotice] = useState(null)
      const [pendingMode, setPendingMode] = useState(null)
      const [confirmReset, setConfirmReset] = useState(false)
      const [now, setNow] = useState(() => Date.now())
      const resetTriggerRef = useRef(null)
      const resetConfirmRef = useRef(null)
      const radioRefs = useRef({})

      const setBusyKey = useCallback((key) => {
        busyRef.current = key
        setBusy(key)
      }, [])

      const applyPayload = useCallback((next) => {
        setState(next)
        setLoadError(null)
      }, [])

      const load = useCallback(async () => {
        try {
          const payload = await request('GET', 'state')
          applyPayload(payload)
          setLoadError(null)
        } catch (error) {
          setLoadError(describeError(error, t))
        } finally {
          setLoading(false)
        }
      }, [applyPayload, t])

      useEffect(() => {
        let alive = true
        void (async () => {
          try {
            const payload = await request('GET', 'state')
            if (!alive) return
            applyPayload(payload)
            setLoadError(null)
          } catch (error) {
            if (alive) setLoadError(describeError(error, t))
          } finally {
            if (alive) setLoading(false)
          }
        })()
        return () => { alive = false }
      }, [applyPayload, t])

      // Refresh the snapshot when the window regains focus: activity and other
      // clients can change the order while Settings stays open.
      useEffect(() => {
        const refresh = () => {
          if (busyRef.current === null) void load()
        }
        const onVisibility = () => {
          if (globalThis.document?.visibilityState === 'visible') refresh()
        }
        globalThis.addEventListener('focus', refresh)
        globalThis.document?.addEventListener('visibilitychange', onVisibility)
        return () => {
          globalThis.removeEventListener('focus', refresh)
          globalThis.document?.removeEventListener('visibilitychange', onVisibility)
        }
      }, [load])

      useEffect(() => {
        const timer = setInterval(() => { setNow(Date.now()) }, 60_000)
        return () => { clearInterval(timer) }
      }, [])

      useEffect(() => {
        if (confirmReset) resetConfirmRef.current?.focus?.()
      }, [confirmReset])

      const changeMode = useCallback((mode) => {
        if (state === null || busyRef.current !== null) return
        if ((pendingMode ?? state.mode) === mode) return
        setPendingMode(mode)
        setNotice(null)
        setBusyKey('mode')
        void (async () => {
          try {
            const payload = await request('POST', 'mode', { mode })
            applyPayload(payload)
            setNotice({ tone: 'ok', text: t('saved') })
          } catch (error) {
            setNotice({ tone: 'error', text: t('saveFailed', { message: describeError(error, t) }) })
            void load()
          } finally {
            setPendingMode(null)
            setBusyKey(null)
          }
        })()
      }, [applyPayload, load, pendingMode, setBusyKey, state, t])

      const togglePin = useCallback((workspace) => {
        if (busyRef.current !== null) return
        setNotice(null)
        setBusyKey(`pin:${workspace.id}`)
        void (async () => {
          try {
            const payload = await request('POST', 'pin', { workspaceId: workspace.id, pinned: !workspace.pinned })
            applyPayload(payload)
            setNotice({ tone: 'ok', text: t('saved') })
          } catch (error) {
            setNotice({ tone: 'error', text: t('saveFailed', { message: describeError(error, t) }) })
            void load()
          } finally {
            setBusyKey(null)
          }
        })()
      }, [applyPayload, load, setBusyKey, t])

      const reset = useCallback(() => {
        if (busyRef.current !== null) return
        setConfirmReset(false)
        setNotice(null)
        setBusyKey('reset')
        void (async () => {
          try {
            const payload = await request('POST', 'reset', {})
            applyPayload(payload)
            setNotice({ tone: 'ok', text: t('resetDone', { mode: t(`mode.${payload.mode}.title`) }) })
          } catch (error) {
            setNotice({ tone: 'error', text: t('saveFailed', { message: describeError(error, t) }) })
            void load()
          } finally {
            setBusyKey(null)
          }
        })()
      }, [applyPayload, load, setBusyKey, t])

      const cancelReset = useCallback(() => {
        setConfirmReset(false)
        globalThis.setTimeout?.(() => { resetTriggerRef.current?.focus?.() }, 0)
      }, [])

      // Radio-group keyboard model: arrows move the selection, Home/End jump.
      const onModeKeyDown = useCallback((event, mode) => {
        const index = MODES.indexOf(mode)
        if (index === -1) return
        let next
        if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = MODES[(index + 1) % MODES.length]
        else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = MODES[(index - 1 + MODES.length) % MODES.length]
        else if (event.key === 'Home') next = MODES[0]
        else if (event.key === 'End') next = MODES[MODES.length - 1]
        else return
        event.preventDefault()
        changeMode(next)
        globalThis.setTimeout?.(() => { radioRefs.current[next]?.focus?.() }, 0)
      }, [changeMode])

      if (loading && state === null) {
        return h('div', { className: 'dshws-root' },
          h('style', null, CSS),
          h('p', { className: 'dshws-status', role: 'status', 'aria-live': 'polite' }, t('loading')))
      }
      if (state === null) {
        return h('div', { className: 'dshws-root' },
          h('style', null, CSS),
          h('p', { className: 'dshws-status dshws-error', role: 'alert' }, t('loadFailed', { message: loadError ?? '—' })),
          h('button', {
            type: 'button',
            className: 'dshws-button dshws-quiet',
            onClick: () => { setLoading(true); void load() },
          }, t('retry')))
      }

      const workspaces = Array.isArray(state.workspaces) ? state.workspaces : []
      const pinned = workspaces.filter(workspace => workspace.pinned === true)
      const others = workspaces.filter(workspace => workspace.pinned !== true)
      const effectiveMode = pendingMode ?? state.mode
      const degraded = state.capabilities?.activitySeeded === false
      const defaultMode = state.defaults?.sortMode ?? 'recent'

      const rowActivity = (workspace) => {
        if (workspace.sessionCount === 0) return t('noSessions')
        if (workspace.activitySource === 'session' && Number.isFinite(workspace.lastActivityAt)) {
          return t('lastActive', { time: formatRelative(workspace.lastActivityAt, t, now, activeLocale) })
        }
        const created = typeof workspace.createdAt === 'string' ? Date.parse(workspace.createdAt) : NaN
        return Number.isFinite(created) ? t('created', { time: formatDate(created, activeLocale) }) : t('noSessions')
      }

      const renderRow = (workspace) => {
        const title = workspace.title || workspace.path || t('noSessions')
        const pinLabel = t(workspace.pinned === true ? 'unpin' : 'pin')
        const rowBusy = busy === `pin:${workspace.id}`
        return h('div', { className: 'dshws-row', key: workspace.id, role: 'listitem' },
          h('div', { className: 'dshws-rowText' },
            h('div', { className: 'dshws-rowTitle', title }, title),
            h('div', { className: 'dshws-rowMeta' },
              t('sessionCount', { count: workspace.sessionCount }),
              ' · ',
              rowActivity(workspace)),
            h('div', { className: 'dshws-rowPath', title: workspace.path }, workspace.path)),
          h('button', {
            type: 'button',
            className: 'dshws-pin',
            'aria-pressed': workspace.pinned === true,
            'aria-busy': rowBusy,
            'aria-label': `${pinLabel}: ${title}`,
            title: `${pinLabel}: ${title}`,
            disabled: busy !== null,
            onClick: () => { togglePin(workspace) },
          }, h(PinIcon, { filled: workspace.pinned === true }), h('span', null, rowBusy ? t('saving') : pinLabel)))
      }

      const groupHeading = (key, text) => h('div', {
        className: 'dshws-groupLabel',
        key,
        role: 'heading',
        'aria-level': 3,
      }, text)

      return h('div', { className: 'dshws-root' },
        h('style', null, CSS),
        h('p', { className: 'dshws-description' }, t('description')),
        notice !== null
          ? h('p', {
            className: `dshws-status ${notice.tone === 'error' ? 'dshws-error' : 'dshws-ok'}`,
            role: 'status',
            'aria-live': 'polite',
          }, notice.text)
          : null,
        degraded ? h('p', { className: 'dshws-warning' }, t('missingSessionController')) : null,
        h('div', { className: 'dshws-block' },
          h('div', { className: 'dshws-blockTitle' }, t('modeTitle')),
          h('div', { className: 'dshws-blockHint' }, t('modeHint')),
          h('div', {
            className: 'dshws-modes',
            role: 'radiogroup',
            'aria-label': t('modeTitle'),
            'aria-busy': busy === 'mode',
          },
            MODES.map(mode => {
              const hintId = `dshws-mode-hint-${mode}`
              return h('button', {
                key: mode,
                ref: (node) => { radioRefs.current[mode] = node },
                type: 'button',
                role: 'radio',
                'aria-checked': effectiveMode === mode,
                'aria-label': t(`mode.${mode}.title`),
                'aria-describedby': hintId,
                tabIndex: effectiveMode === mode ? 0 : -1,
                className: 'dshws-mode',
                disabled: busy !== null,
                onClick: () => { changeMode(mode) },
                onKeyDown: (event) => { onModeKeyDown(event, mode) },
              },
                h('span', { className: 'dshws-radio', 'aria-hidden': true }),
                h('span', { className: 'dshws-modeText' },
                  h('span', { className: 'dshws-modeTitle' }, t(`mode.${mode}.title`)),
                  h('span', { className: 'dshws-modeHint', id: hintId }, t(`mode.${mode}.hint`))))
            }))),
        h('div', { className: 'dshws-block' },
          h('div', { className: 'dshws-listHead' },
            h('div', { className: 'dshws-blockTitle' }, t('pinnedTitle')),
            h('div', { className: 'dshws-listActions' },
              h('span', { className: 'dshws-listCount' }, t('workspaceCount', { count: workspaces.length })),
              h('button', {
                type: 'button',
                className: 'dshws-link',
                disabled: busy !== null,
                onClick: () => { void load() },
              }, t('refresh')))),
          h('div', { className: 'dshws-blockHint' }, t('pinnedHint')),
          workspaces.length === 0
            ? h('p', { className: 'dshws-status' }, t('noWorkspaces'))
            : h('div', { className: 'dshws-list', role: 'list' },
              pinned.length > 0
                ? [groupHeading('pinned-label', t('pinnedSection', { count: pinned.length })),
                  ...pinned.map(renderRow),
                  others.length > 0
                    ? groupHeading('others-label', t('othersSection', { count: others.length }))
                    : null,
                  ...others.map(renderRow)]
                : others.map(renderRow))),
        h('div', { className: 'dshws-block' },
          h('div', { className: 'dshws-footer' },
            confirmReset
              ? [h('span', { className: 'dshws-confirm', key: 'confirm' }, t('resetConfirm', { count: pinned.length, mode: t(`mode.${defaultMode}.title`) })),
                h('button', {
                  key: 'yes',
                  ref: resetConfirmRef,
                  type: 'button',
                  className: 'dshws-button',
                  disabled: busy !== null,
                  onClick: reset,
                }, t('resetYes')),
                h('button', {
                  key: 'no',
                  type: 'button',
                  className: 'dshws-button dshws-quiet',
                  onClick: cancelReset,
                }, t('resetNo'))]
              : h('button', {
                ref: resetTriggerRef,
                type: 'button',
                className: 'dshws-button dshws-quiet',
                disabled: busy !== null,
                onClick: () => { setConfirmReset(true) },
              }, t('reset')))),
        h('p', { className: 'dshws-note' }, t('storeHint', { path: state.storePath ?? '~/.dsh/workspace-sort/state.json' })),
        h('p', { className: 'dshws-note' }, t('footerNote')))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        localeRef.current = {
          bind: namespace => ctx.locale.bind(namespace),
          subscribe: listener => ctx.locale.subscribe(listener),
          active: () => ctx.locale.getLocale().active,
        }
        ctx.effect(() => ctx.locale.register(NS, 'zh', ZH))
        ctx.effect(() => ctx.locale.register(NS, 'en', EN))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'workspace-sort',
          order: 48,
          label: () => ctx.locale.bind(NS)('sectionTitle'),
        }, WorkspaceSortSection))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'workspace-sort',
        }, OrderIcon))
      },
    }
  },
})
