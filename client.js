/**
 * dsh-workspace-sort — Client half.
 *
 * Three surfaces, one Host-owned state:
 *  - Settings → 工作区排序: the complete control surface (mode, pin list, reset).
 *  - The workspace section header's 视图选项 → 分组方式 menu: two more entries,
 *    "按工作区活跃" and "按工作区名称". The native browser owns that menu and
 *    exposes no slot, so the entries are cloned from the native items into the
 *    open popup (DOM augmentation); if the markup ever stops matching, this
 *    layer silently does nothing and the Settings page remains the fallback.
 *  - The workspace row's action menu: one native `ctx.contextMenus` entry that
 *    pins or unpins the clicked workspace.
 *
 * The Host half owns ordering, activity, and the store; this module reads and
 * writes it through the plugin's JSON route. No Harness Client package is
 * imported and no DOM outside the native view-options popup is touched.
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
    const MENU_ATTR = 'data-workspace-sort-menu'
    const ITEM_ATTR = 'data-workspace-sort-item'

    /**
     * The shipped workspace browser's menu labels in every built-in locale.
     * They identify the native 分组方式 menu that has no extension slot; the
     * active locale only contributes one of these values at a time.
     */
    const MENU_LABELS = {
      groupBy: new Set(['分组方式', 'Group by', 'グループ化', 'Agrupar por', 'Regrouper par', 'Gruppieren nach', 'Группировать по']),
      workspace: new Set(['按工作区', 'WorkSpace', 'ワークスペース', 'Espacio de trabajo', 'Espace de travail', 'Рабочее пространство', 'Espaço de trabalho']),
      workspaceTree: new Set(['按工作区树', 'Workspace Tree', 'ワークスペースツリー', 'Árbol del espacio de trabajo', 'Arborescence de l', 'Arbeitsbereichsbaum', 'Дерево рабочей области', 'Árvore do espaço de trabalho']),
      flat: new Set(['单列表', 'In one list', '1つのリスト', 'en una lista', 'Dans une liste', 'In einer Liste', 'В одном списке', 'Em uma lista']),
      updated: new Set(['最近更新', 'Last updated', '最終更新', 'Última actualización', 'Dernière mise à jour', 'Zuletzt aktualisiert', 'Последнее обновление', 'Última atualização']),
    }

    const ZH = {
      sectionTitle: '工作区排序',
      description: '决定侧栏「工作区」分组的排列顺序：按最近活跃、按名称，或保持手动顺序；置顶的工作区始终排在最前。保存后立即重排，无需重启。侧栏「工作区」标题栏的「视图选项 → 分组方式」里也能直接切换，置顶也可以在工作区行的操作菜单里完成。',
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
      'menu.groupActivity': '按工作区活跃',
      'menu.groupName': '按工作区名称',
      'menu.pin': '置顶工作区',
      'menu.unpin': '取消置顶',
      'menu.pinned': '已置顶当前工作区',
      'menu.unpinned': '已取消当前工作区的置顶',
      'menu.pinFailed': '更新工作区置顶失败',
      'menu.modeFailed': '保存工作区排序方式失败',
      'menu.viewOptionsFailed': '无法把工作区排序加入「视图选项」菜单；请改用「设置 → 工作区排序」。',
    }

    const EN = {
      sectionTitle: 'Workspace order',
      description: 'Choose how sidebar workspaces are ordered — by latest activity, by name, or in the manual order — and pin the ones that should stay on top. Changes apply immediately without a restart. The same modes are available under the workspace header\'s View options → Group by, and a workspace can be pinned from its row action menu.',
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
      'menu.groupActivity': 'By workspace activity',
      'menu.groupName': 'By workspace name',
      'menu.pin': 'Pin workspace',
      'menu.unpin': 'Unpin workspace',
      'menu.pinned': 'Workspace pinned',
      'menu.unpinned': 'Workspace unpinned',
      'menu.pinFailed': 'Could not update the workspace pin',
      'menu.modeFailed': 'Could not save the workspace order',
      'menu.viewOptionsFailed': 'Could not add workspace ordering to the view-options menu; use Settings → Workspace order instead.',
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
.dshws-pinIcon { display: block; }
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
    async function request(method, route, body, options = {}) {
      const controller = new AbortController()
      const timer = setTimeout(() => { controller.abort() }, REQUEST_TIMEOUT_MS)
      const external = options.signal
      const forwardAbort = () => { controller.abort() }
      if (external !== undefined && external !== null) {
        if (external.aborted) controller.abort()
        else if (typeof external.addEventListener === 'function') external.addEventListener('abort', forwardAbort, { once: true })
      }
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
        if (external !== undefined && external !== null && typeof external.removeEventListener === 'function') {
          external.removeEventListener('abort', forwardAbort)
        }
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

    /** One icon from the host's icon sprite (the same mechanism native buttons use). */
    function SpriteIcon(props) {
      const icon = typeof props === 'object' && props !== null && typeof props.icon === 'string'
        ? props.icon
        : PIN_ICON_OUTLINE
      const size = typeof props === 'object' && props !== null && Number.isFinite(props.size) ? props.size : 14
      return h('svg', {
        width: size,
        height: size,
        className: 'dshws-pinIcon',
        'data-icon': icon,
        'aria-hidden': true,
        focusable: false,
      }, h('use', { href: `#${icon}` }))
    }

    /** Filled or outlined pin glyph from the host sprite. */
    function PinIcon(props) {
      const filled = typeof props === 'object' && props !== null && props.filled === true
      return h(SpriteIcon, { icon: filled ? PIN_ICON_FILLED : PIN_ICON_OUTLINE, size: 14 })
    }

    /** The Settings navigation glyph: the shipped view-options (sliders) icon. */
    function OrderIcon(props) {
      const size = typeof props === 'object' && props !== null && Number.isFinite(props.size) ? props.size : 16
      return h(SpriteIcon, { icon: 'dsw-icon-sliders-two-outline-regular', size })
    }

    /** Read the optional context-menu service without assuming activation order. */
    function readContextMenus(ctx) {
      try {
        return ctx.get?.('contextMenus') ?? ctx.contextMenus
      } catch {
        return undefined
      }
    }

    /** Shared Host-state cache for the menu surfaces and the Settings page. */
    function createSharedState() {
      return {
        mode: null,
        pinned: new Set(),
        loadedAt: 0,
        listeners: new Set(),
        loaded() { return this.loadedAt > 0 },
        loadedRecently() { return this.loadedAt > 0 && Date.now() - this.loadedAt < 30_000 },
        apply(payload, notify = true) {
          if (payload === null || typeof payload !== 'object') return
          if (typeof payload.mode === 'string' && MODES.includes(payload.mode)) this.mode = payload.mode
          if (Array.isArray(payload.workspaces)) {
            this.pinned = new Set(payload.workspaces
              .filter(workspace => workspace !== null && typeof workspace === 'object' && workspace.pinned === true)
              .map(workspace => String(workspace.id)))
          }
          this.loadedAt = Date.now()
          if (notify) this.emit()
        },
        emit() {
          for (const listener of [...this.listeners]) {
            try { listener() } catch {}
          }
        },
        subscribe(listener) {
          this.listeners.add(listener)
          return () => { this.listeners.delete(listener) }
        },
        async refresh(options = {}) {
          const payload = await request('GET', 'state', undefined, { signal: options.signal })
          this.apply(payload)
          return payload
        },
      }
    }

    // ---------------------------------------------------------------------
    // Native 视图选项 menu augmentation (no slot exists for that menu).
    // ---------------------------------------------------------------------

    function elementText(element) {
      if (element === null || element === undefined) return ''
      return typeof element.textContent === 'string' ? element.textContent.trim() : ''
    }

    function findPresentationLabel(menu, labelSet) {
      if (typeof menu?.querySelectorAll !== 'function') return null
      let nodes
      try { nodes = menu.querySelectorAll('[role="presentation"]') } catch { return null }
      for (const node of nodes) {
        if (labelSet.has(elementText(node))) return node
      }
      return null
    }

    function findItemButtonByLabel(menu, labelSet) {
      if (typeof menu?.querySelectorAll !== 'function') return null
      let buttons
      try { buttons = menu.querySelectorAll('button[role="menuitem"]') } catch { return null }
      for (const button of buttons) {
        if (labelSet.has(elementText(button))) return button
      }
      return null
    }

    function collectGroupItems(groupLabel) {
      const items = []
      let node = groupLabel.nextElementSibling
      while (node !== null && node !== undefined) {
        const role = typeof node.getAttribute === 'function' ? node.getAttribute('role') : null
        if (role === 'separator' || role === 'presentation') break
        const button = typeof node.querySelector === 'function' ? node.querySelector('button[role="menuitem"]') : null
        if (button === null) break
        items.push({ wrapper: node, button, label: elementText(button) })
        node = node.nextElementSibling
      }
      return items
    }

    function directSvgChild(button) {
      const children = button?.children
      if (children === undefined || children === null) return null
      for (const child of children) {
        const name = String(child.localName ?? child.tagName ?? '').toLowerCase()
        if (name === 'svg') return child
      }
      return null
    }

    /**
     * The ancestor-child of `ancestor` that contains `node` (e.g. the shipped
     * item wrapper around a button that a Tooltip may wrap).
     */
    function directChildWithin(ancestor, node) {
      let current = node
      while (current !== null && current !== undefined && current.parentNode !== ancestor) {
        current = current.parentNode
      }
      return current === null || current === undefined || current === ancestor ? null : current
    }

    function selectionDecoration(menu) {
      let buttons
      try { buttons = menu.querySelectorAll('button[role="menuitem"]') } catch { return null }
      let selected = null
      let plain = null
      for (const button of buttons) {
        if (directSvgChild(button) !== null) { if (selected === null) selected = button }
        else if (plain === null) plain = button
      }
      if (selected === null || plain === null) return null
      const extra = []
      const selectedClasses = selected.classList
      if (selectedClasses !== undefined && selectedClasses !== null) {
        for (const name of selectedClasses) {
          if (plain.classList === undefined || plain.classList === null || !plain.classList.contains(name)) extra.push(name)
        }
      }
      return { extra, check: directSvgChild(selected) }
    }

    function markSelected(button, decoration) {
      if (button.classList !== undefined && button.classList !== null) {
        for (const name of decoration.extra) button.classList.add(name)
      }
      if (decoration.check !== null && typeof decoration.check.cloneNode === 'function') {
        button.appendChild(decoration.check.cloneNode(true))
      }
    }

    function clearSelected(button, decoration) {
      if (button.classList !== undefined && button.classList !== null) {
        for (const name of decoration.extra) button.classList.remove(name)
      }
      const svg = directSvgChild(button)
      if (svg !== null && svg.parentNode === button) button.removeChild(svg)
    }

    function replaceItemLabel(button, sourceLabel, nextLabel) {
      if (typeof button.querySelectorAll !== 'function') return false
      const spans = button.querySelectorAll('span')
      for (const span of spans) {
        if (elementText(span) === sourceLabel) {
          span.textContent = nextLabel
          return true
        }
      }
      return false
    }

    /**
     * Clone the native 分组方式 group's presentation and add the two workspace
     * sorting entries after "按工作区". The clones keep every host class and
     * icon, so they render exactly like the shipped items.
     * @returns the injected kinds, or null when the markup is not the expected
     *   menu (the caller then leaves the popup untouched).
     */
    function injectViewOptionsMenu(menu, options = {}) {
      if (menu === null || menu === undefined || typeof menu.querySelectorAll !== 'function') return null
      const mode = typeof options.mode === 'string' && MODES.includes(options.mode) ? options.mode : null
      let existing = []
      try { existing = Array.from(menu.querySelectorAll(`[${ITEM_ATTR}]`)) } catch { existing = [] }
      if (existing.length > 0) {
        if (menu.getAttribute(MENU_ATTR) === (mode ?? '')) return null
        for (const node of existing) {
          if (node.parentNode !== null && node.parentNode !== undefined && typeof node.parentNode.removeChild === 'function') {
            node.parentNode.removeChild(node)
          }
        }
      }
      const groupLabel = findPresentationLabel(menu, MENU_LABELS.groupBy)
      if (groupLabel === null) return null
      const groupItems = collectGroupItems(groupLabel)
      if (groupItems.length < 3) return null
      if (!MENU_LABELS.workspace.has(groupItems[0].label)
        || !MENU_LABELS.workspaceTree.has(groupItems[1].label)
        || !MENU_LABELS.flat.has(groupItems[2].label)) return null
      const updatedButton = findItemButtonByLabel(menu, MENU_LABELS.updated)
      const parent = groupLabel.parentNode
      if (parent === null || parent === undefined || typeof parent.insertBefore !== 'function') return null
      const updatedWrapper = updatedButton === null ? null : directChildWithin(parent, updatedButton)
      if (updatedWrapper === null) return null

      const decoration = selectionDecoration(menu)
      const labels = options.labels !== null && typeof options.labels === 'object' ? options.labels : {}
      const nativeWorkspaceButton = groupItems[0].button
      let programmaticNativeClick = false
      const activate = (kind) => {
        programmaticNativeClick = true
        try {
          if (typeof nativeWorkspaceButton.click === 'function') nativeWorkspaceButton.click()
        } catch {}
        programmaticNativeClick = false
        try { options.onPick?.(kind) } catch {}
      }
      if (typeof nativeWorkspaceButton.addEventListener === 'function') {
        nativeWorkspaceButton.addEventListener('click', () => {
          if (programmaticNativeClick) return
          try { options.onPick?.('manual') } catch {}
        }, true)
      }

      const buildItem = (sourceWrapper, sourceLabel, label, kind) => {
        if (typeof sourceWrapper.cloneNode !== 'function') return null
        const wrapper = sourceWrapper.cloneNode(true)
        const button = typeof wrapper.querySelector === 'function' ? wrapper.querySelector('button[role="menuitem"]') : null
        if (button === null) return null
        if (typeof wrapper.setAttribute === 'function') wrapper.setAttribute(ITEM_ATTR, kind)
        const svg = directSvgChild(button)
        if (svg !== null && svg.parentNode === button) button.removeChild(svg)
        if (decoration !== null && button.classList !== undefined && button.classList !== null) {
          for (const name of decoration.extra) button.classList.remove(name)
        }
        replaceItemLabel(button, sourceLabel, label)
        if (typeof button.removeAttribute === 'function') {
          button.removeAttribute('aria-current')
          button.removeAttribute('aria-expanded')
        }
        if (decoration !== null && mode === kind) markSelected(button, decoration)
        if (typeof button.addEventListener === 'function') {
          button.addEventListener('click', (event) => {
            if (event !== null && typeof event === 'object') {
              if (typeof event.preventDefault === 'function') event.preventDefault()
              if (typeof event.stopPropagation === 'function') event.stopPropagation()
            }
            activate(kind)
          }, true)
        }
        return { wrapper, button }
      }

      const recent = buildItem(
        updatedWrapper,
        elementText(updatedButton),
        labels.recent ?? '按工作区活跃',
        'recent',
      )
      const name = buildItem(
        groupItems[0].wrapper,
        groupItems[0].label,
        labels.name ?? '按工作区名称',
        'name',
      )
      if (recent === null || name === null) return null

      parent.insertBefore(recent.wrapper, groupItems[1].wrapper)
      parent.insertBefore(name.wrapper, groupItems[1].wrapper)
      if (decoration !== null && (mode === 'recent' || mode === 'name') && directSvgChild(nativeWorkspaceButton) !== null) {
        clearSelected(nativeWorkspaceButton, decoration)
      }
      if (typeof menu.setAttribute === 'function') menu.setAttribute(MENU_ATTR, mode ?? '')
      return { injected: ['recent', 'name'] }
    }

    /**
     * Watch for a native view-options popup and augment it once per open. The
     * observer is installed by the plugin effect and disconnected on unload.
     * @returns the disposer.
     */
    function startViewOptionsWatcher({ getMode, onPick, labels }) {
      const document_ = globalThis.document
      const MutationObserver_ = globalThis.MutationObserver
      if (document_ === null || document_ === undefined || document_.body === null || document_.body === undefined
        || typeof MutationObserver_ !== 'function') return () => {}
      let scheduled = false
      let warned = false
      const scan = () => {
        scheduled = false
        let menus
        try { menus = document_.querySelectorAll('[role="menu"]') } catch { return }
        for (const menu of menus) {
          if (findPresentationLabel(menu, MENU_LABELS.groupBy) === null) continue
          try {
            injectViewOptionsMenu(menu, { mode: getMode(), onPick, labels })
          } catch (error) {
            if (!warned) {
              warned = true
              console.warn('[workspace-sort] could not augment the view-options menu:', error)
              try { options.onError?.(error) } catch {}
            }
          }
        }
      }
      const schedule = () => {
        if (scheduled) return
        scheduled = true
        const run = typeof globalThis.requestAnimationFrame === 'function'
          ? () => { globalThis.requestAnimationFrame(scan) }
          : () => { setTimeout(scan, 0) }
        run()
      }
      const observer = new MutationObserver_((records) => {
        for (const record of records) {
          const added = record.addedNodes
          if (added === null || added === undefined) continue
          for (const node of added) {
            if (node === null || typeof node !== 'object' || node.nodeType !== 1) continue
            if (typeof node.getAttribute === 'function' && node.getAttribute('role') === 'menu') { schedule(); return }
            if (typeof node.querySelector === 'function') {
              let nested = null
              try { nested = node.querySelector('[role="menu"]') } catch { nested = null }
              if (nested !== null) { schedule(); return }
            }
          }
        }
      })
      try {
        observer.observe(document_.body, { childList: true, subtree: true })
      } catch {
        return () => {}
      }
      return () => {
        try { observer.disconnect() } catch {}
      }
    }

    /** Bound locale access installed by the module's apply. */
    const localeRef = { current: null }

    /** Shared Host-state cache (one per plugin instance). */
    const shared = createSharedState()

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

      const applyPayload = useCallback((next, notify = false) => {
        setState(next)
        setLoadError(null)
        shared.apply(next, notify)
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

      // Another surface (the view-options menu or the workspace action menu)
      // changed the Host state: refresh the page snapshot.
      useEffect(() => shared.subscribe(() => {
        if (busyRef.current === null) void load()
      }), [load])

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

    // ---------------------------------------------------------------------
    // Workspace header row action: a direct pin toggle cloned from the row's
    // own menu trigger. The shipped row has no action slot either, so the
    // button is cloned to inherit its geometry and hover behavior.
    // ---------------------------------------------------------------------

    /** The shipped sprite glyph used by the native pin buttons. */
    const PIN_ICON_FILLED = 'dsw-icon-pin-fill-regular'
    const PIN_ICON_OUTLINE = 'dsw-icon-pin-outline-regular'

    /** Markup for one sprite icon reference, matching the native icon components. */
    function spriteIconMarkup(iconId, size) {
      const dimension = size ?? 14
      return '<svg width="' + dimension + '" height="' + dimension + '" data-icon="' + iconId
        + '" aria-hidden="true"><use href="#' + iconId + '"></use></svg>'
    }

    /** The pin sprite glyph for the requested state. */
    function pinSvgMarkup(filled) {
      return spriteIconMarkup(filled === true ? PIN_ICON_FILLED : PIN_ICON_OUTLINE)
    }

    /** The workspace row that owns one node, or null. */
    function owningWorkspaceRow(node) {
      let current = node
      while (current !== null && current !== undefined) {
        if (typeof current.getAttribute === 'function') {
          const key = current.getAttribute('data-row-key')
          if (typeof key === 'string' && key.startsWith('workspace:')) return current
        }
        current = current.parentNode
      }
      return null
    }

    /** Reflect the current pin state, title, and glyph on one row button. */
    function decorateRowPin(button, workspaceId, row, options) {
      const pinned = options.isPinned(workspaceId) === true
      const labels = options.getLabels()
      const label = pinned ? labels.unpin : labels.pin
      const title = row !== null && typeof row.textContent === 'string' ? row.textContent.trim() : ''
      const accessible = title === '' ? label : `${label}: ${title}`
      const previous = button.getAttribute('data-pinned')
      if (previous === (pinned ? 'true' : 'false')) return
      button.setAttribute('data-pinned', pinned ? 'true' : 'false')
      button.setAttribute('aria-label', accessible)
      button.setAttribute('title', accessible)
      button.innerHTML = pinSvgMarkup(pinned)
    }

    /**
     * Add (or refresh) the pin toggle in one workspace header row's actions.
     * The button is cloned from the native menu trigger so it inherits the
     * row's own icon geometry, hover slot, and tab order.
     * @returns the created button, or null when the row is not a workspace row
     *   or already had one (it is only refreshed in that case).
     */
    function injectWorkspaceRowPin(row, options) {
      if (row === null || row === undefined || typeof row.querySelector !== 'function') return null
      const rowKey = typeof row.getAttribute === 'function' ? row.getAttribute('data-row-key') : null
      if (typeof rowKey !== 'string' || !rowKey.startsWith('workspace:')) return null
      const workspaceId = rowKey.slice('workspace:'.length)
      if (workspaceId === '') return null
      const existing = row.querySelector('button[data-workspace-sort-pin]')
      if (existing !== null) {
        decorateRowPin(existing, workspaceId, row, options)
        return null
      }
      const menuButton = row.querySelector('button[data-context-menu-trigger]')
      if (menuButton === null || typeof menuButton.cloneNode !== 'function') return null
      const actions = menuButton.parentNode
      if (actions === null || actions === undefined || typeof actions.insertBefore !== 'function') return null
      const button = menuButton.cloneNode(true)
      for (const attribute of ['data-context-menu-trigger', 'aria-haspopup', 'aria-expanded']) {
        if (typeof button.removeAttribute === 'function') button.removeAttribute(attribute)
      }
      button.setAttribute('data-workspace-sort-pin', '1')
      button.setAttribute('draggable', 'false')
      decorateRowPin(button, workspaceId, row, options)
      const stop = (event) => {
        if (event === null || typeof event !== 'object') return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        if (typeof event.stopPropagation === 'function') event.stopPropagation()
      }
      if (typeof button.addEventListener === 'function') {
        button.addEventListener('click', (event) => {
          stop(event)
          options.onToggle(workspaceId, options.isPinned(workspaceId) !== true)
        })
        button.addEventListener('pointerdown', stop)
        button.addEventListener('mousedown', stop)
      }
      actions.insertBefore(button, actions.firstChild)
      return { button, workspaceId }
    }

    /**
     * Keep one pin toggle present in every mounted workspace header row and in
     * sync with the shared pin state.
     * @returns the disposer.
     */
    function startWorkspaceRowPinWatcher({ isPinned, getLabels, onToggle, subscribe }) {
      const document_ = globalThis.document
      const MutationObserver_ = globalThis.MutationObserver
      if (document_ === null || document_ === undefined || document_.body === null || document_.body === undefined
        || typeof MutationObserver_ !== 'function') return () => {}
      let scheduled = false
      let warned = false
      const scan = () => {
        scheduled = false
        let rows
        try { rows = document_.querySelectorAll('[data-row-key^="workspace:"]') } catch { return }
        for (const row of rows) {
          try {
            injectWorkspaceRowPin(row, { isPinned, getLabels, onToggle })
          } catch (error) {
            if (!warned) {
              warned = true
              console.warn('[workspace-sort] could not add the workspace pin action:', error)
            }
          }
        }
      }
      const schedule = () => {
        if (scheduled) return
        scheduled = true
        if (typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(scan)
        else setTimeout(scan, 0)
      }
      const observer = new MutationObserver_((records) => {
        for (const record of records) {
          const added = record.addedNodes
          if (added === null || added === undefined) continue
          for (const node of added) {
            if (node !== null && typeof node === 'object' && node.nodeType === 1) { schedule(); return }
          }
        }
      })
      try {
        observer.observe(document_.body, { childList: true, subtree: true })
      } catch {
        return () => {}
      }
      const unsubscribe = typeof subscribe === 'function' ? subscribe(schedule) : () => {}
      schedule()
      return () => {
        try { observer.disconnect() } catch {}
        try { unsubscribe?.() } catch {}
      }
    }

    /** Bind one native workspace action-menu entry. */
    function registerWorkspacePinMenu({ contextMenus, t, commitPin = async (workspaceId, nextPinned) => {
      const payload = await request('POST', 'pin', { workspaceId, pinned: nextPinned })
      shared.apply(payload)
      return payload
    } }) {
      return contextMenus.register({
        id: 'workspace-sort.pin',
        target: 'workspace',
        order: 90,
        resolve: async (target, signal) => {
          const workspaceId = target !== null && typeof target === 'object' && typeof target.workspaceId === 'string'
            ? target.workspaceId
            : ''
          if (workspaceId === '') return []
          try {
            if (!shared.loadedRecently()) await shared.refresh({ signal })
          } catch {
            if (!shared.loaded()) return []
          }
          if (!shared.loaded()) return []
          const pinned = shared.pinned.has(workspaceId)
          return [{
            id: pinned ? 'unpin' : 'pin',
            label: t(pinned ? 'menu.unpin' : 'menu.pin'),
            icon: { key: pinned ? 'workspace.unpin' : 'workspace.pin' },
            run: async () => {
              await commitPin(workspaceId, !pinned)
              contextMenus.notify(t(pinned ? 'menu.unpinned' : 'menu.pinned'), true)
            },
            failureLabel: t('menu.pinFailed'),
          }]
        },
      })
    }

    const plugin = {
      inject: ['slots', 'locale'],
      apply(ctx) {
        localeRef.current = {
          bind: namespace => ctx.locale.bind(namespace),
          subscribe: listener => ctx.locale.subscribe(listener),
          active: () => ctx.locale.getLocale().active,
        }
        const translate = ctx.locale.bind(NS)
        /** Save a mode picked from the native view-options menu. */
        const pickMode = (mode) => {
          if (!MODES.includes(mode)) return
          if (shared.mode === mode) return
          void (async () => {
            try {
              const payload = await request('POST', 'mode', { mode })
              shared.apply(payload)
            } catch (error) {
              console.warn('[workspace-sort] could not save the sorting mode:', error)
              const contextMenus = readContextMenus(ctx)
              contextMenus?.notify?.(translate('menu.modeFailed'))
            }
          })()
        }

        // Prime the cache so the native menus can label their entries from it.
        void (async () => {
          try { await shared.refresh() } catch {}
        })()

        /** Persist one pin toggle and refresh every surface from the answer. */
        const commitPin = async (workspaceId, nextPinned) => {
          const payload = await request('POST', 'pin', { workspaceId, pinned: nextPinned })
          shared.apply(payload)
          return payload
        }
        const reportPinFailure = (error) => {
          console.warn('[workspace-sort] could not update the workspace pin:', error)
          readContextMenus(ctx)?.notify?.(translate('menu.pinFailed'))
        }
        const toggleFromRow = (workspaceId, nextPinned) => {
          void (async () => {
            try { await commitPin(workspaceId, nextPinned) } catch (error) { reportPinFailure(error) }
          })()
        }

        // The menu service belongs to ui-context-menu and the workspace slot
        // to ui-workspace; waiting for that slot removes any activation-order
        // dependency (both are present in every Web profile).
        ctx.slots.inject('sidebar.workspaces', () => {
          const contextMenus = readContextMenus(ctx)
          if (contextMenus === undefined || contextMenus === null || typeof contextMenus.register !== 'function') {
            return () => {}
          }
          return registerWorkspacePinMenu({ contextMenus, t: translate, commitPin })
        })
        let viewOptionsErrorReported = false
        ctx.effect(() => startWorkspaceRowPinWatcher({
          isPinned: workspaceId => shared.pinned.has(workspaceId),
          getLabels: () => ({ pin: translate('menu.pin'), unpin: translate('menu.unpin') }),
          onToggle: toggleFromRow,
          subscribe: listener => shared.subscribe(listener),
        }), 'workspace-sort: workspace row pin action')
        ctx.effect(() => startViewOptionsWatcher({
          getMode: () => shared.mode,
          onPick: pickMode,
          onError: () => {
            if (viewOptionsErrorReported) return
            viewOptionsErrorReported = true
            readContextMenus(ctx)?.notify?.(translate('menu.viewOptionsFailed'))
          },
          labels: {
            get recent() { return translate('menu.groupActivity') },
            get name() { return translate('menu.groupName') },
          },
        }), 'workspace-sort: view options menu')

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

    // Test-only hooks: the DOM augmentation cannot be exercised through the
    // rendered app in an automated run, so a plain test harness may load this
    // module with the flag set and call the same functions apply() installs.
    if (globalThis.__DSH_WORKSPACE_SORT_TEST__ === true) {
      plugin.__test = {
        injectViewOptionsMenu,
        startViewOptionsWatcher,
        injectWorkspaceRowPin,
        startWorkspaceRowPinWatcher,
        registerWorkspacePinMenu,
        shared,
        MENU_LABELS,
        MENU_ATTR,
        ITEM_ATTR,
      }
    }
    return plugin
  },
})
