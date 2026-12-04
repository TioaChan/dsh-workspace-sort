import assert from 'node:assert/strict'
import test from 'node:test'

// ---------------------------------------------------------------------------
// Minimal DOM fake: only the members the view-options augmentation touches.
// ---------------------------------------------------------------------------

class FakeClassList {
  constructor(element) {
    this.element = element
  }

  add(...names) {
    for (const name of names) this.element.classes.add(name)
  }

  remove(...names) {
    for (const name of names) this.element.classes.delete(name)
  }

  contains(name) {
    return this.element.classes.has(name)
  }

  [Symbol.iterator]() {
    return this.element.classes[Symbol.iterator]()
  }
}

class FakeElement {
  constructor(localName) {
    this.nodeType = 1
    this.localName = localName
    this.markup = ''
    this.classes = new Set()
    this.classList = new FakeClassList(this)
    this.attributes = new Map()
    this.childNodes = []
    this.parentNode = null
    this.text = ''
    this.listeners = []
  }

  get tagName() {
    return this.localName.toUpperCase()
  }

  get children() {
    return this.childNodes
  }

  get firstChild() {
    return this.childNodes[0] ?? null
  }

  get nextElementSibling() {
    if (this.parentNode === null) return null
    const siblings = this.parentNode.childNodes
    return siblings[siblings.indexOf(this) + 1] ?? null
  }

  get textContent() {
    return this.text + this.childNodes.map(child => child.textContent).join('')
  }

  set textContent(value) {
    this.text = String(value)
    for (const child of this.childNodes) child.parentNode = null
    this.childNodes = []
  }

  get innerHTML() {
    return this.markup
  }

  set innerHTML(value) {
    this.markup = String(value)
    for (const child of this.childNodes) child.parentNode = null
    this.childNodes = []
  }

  appendChild(child) {
    child.parentNode = this
    this.childNodes.push(child)
    return child
  }

  insertBefore(child, reference) {
    child.parentNode = this
    const index = this.childNodes.indexOf(reference)
    if (index === -1) this.childNodes.push(child)
    else this.childNodes.splice(index, 0, child)
    return child
  }

  removeChild(child) {
    const index = this.childNodes.indexOf(child)
    if (index !== -1) {
      this.childNodes.splice(index, 1)
      child.parentNode = null
    }
    return child
  }

  setAttribute(name, value) {
    this.attributes.set(String(name), String(value))
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null
  }

  removeAttribute(name) {
    this.attributes.delete(name)
  }

  cloneNode(deep) {
    const copy = new FakeElement(this.localName)
    for (const [name, value] of this.attributes) copy.attributes.set(name, value)
    for (const name of this.classes) copy.classes.add(name)
    copy.text = this.text
    if (deep === true) {
      for (const child of this.childNodes) copy.appendChild(child.cloneNode(true))
    }
    return copy
  }

  addEventListener(type, listener) {
    this.listeners.push({ type, listener })
  }

  click() {
    const event = {
      type: 'click',
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() { this.defaultPrevented = true },
      stopPropagation() { this.propagationStopped = true },
    }
    for (const { type, listener } of [...this.listeners]) {
      if (type === 'click') listener(event)
    }
    return event
  }

  querySelectorAll(selector) {
    const matches = []
    const visit = (element) => {
      for (const child of element.childNodes) {
        if (matchesSelector(child, selector)) matches.push(child)
        visit(child)
      }
    }
    visit(this)
    return matches
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

function matchesSelector(element, selector) {
  const match = /^([a-z0-9-]+)?(?:\[([a-z0-9-]+)(?:="([^"]*)")?\])?$/i.exec(selector.trim())
  if (match === null) throw new Error(`unsupported fake selector: ${selector}`)
  const [, tag, attribute, value] = match
  if (tag !== undefined && element.localName !== tag.toLowerCase()) return false
  if (attribute !== undefined) {
    const actual = element.getAttribute(attribute)
    if (actual === null) return false
    if (value !== undefined && actual !== value) return false
  }
  return true
}

/** One menu item wrapper with icon and label spans. */
function makeItem(label, selected) {
  const wrapper = new FakeElement('div')
  const button = new FakeElement('button')
  button.setAttribute('role', 'menuitem')
  button.classes.add('item')
  const icon = new FakeElement('span')
  icon.setAttribute('aria-hidden', 'true')
  icon.appendChild(new FakeElement('svg'))
  const text = new FakeElement('span')
  text.textContent = label
  button.appendChild(icon)
  button.appendChild(text)
  if (selected === true) {
    button.classes.add('sel')
    button.appendChild(new FakeElement('svg'))
  }
  // The shipped Menu wraps each button in a Tooltip element, so the item
  // wrapper is never the button's direct parent.
  const tooltip = new FakeElement('span')
  tooltip.appendChild(button)
  wrapper.appendChild(tooltip)
  return { wrapper, button }
}

/** Build a stand-in for the shipped view-options popup. */
function buildViewOptionsMenu({ groupBy = 'workspace', orderBy = 'updated' } = {}) {
  const menu = new FakeElement('div')
  menu.setAttribute('role', 'menu')
  const viewport = new FakeElement('div')
  viewport.setAttribute('role', 'presentation')
  menu.appendChild(viewport)
  const groupLabel = new FakeElement('div')
  groupLabel.setAttribute('role', 'presentation')
  groupLabel.textContent = '分组方式'
  viewport.appendChild(groupLabel)
  const workspace = makeItem('按工作区', groupBy === 'workspace')
  const tree = makeItem('按工作区树', groupBy === 'workspace-tree')
  const flat = makeItem('单列表', groupBy === 'flat')
  viewport.appendChild(workspace.wrapper)
  viewport.appendChild(tree.wrapper)
  viewport.appendChild(flat.wrapper)
  const separator = new FakeElement('div')
  separator.setAttribute('role', 'separator')
  viewport.appendChild(separator)
  const orderLabel = new FakeElement('div')
  orderLabel.setAttribute('role', 'presentation')
  orderLabel.textContent = '排序方式'
  viewport.appendChild(orderLabel)
  const updated = makeItem('最近更新', orderBy === 'updated')
  const manual = makeItem('手动排序', orderBy === 'manual')
  viewport.appendChild(updated.wrapper)
  viewport.appendChild(manual.wrapper)
  return { menu, viewport, groupLabel, workspace, tree, flat, updated, manual }
}

/** Direct `<svg>` child, i.e. the shipped selection check. */
function directSvg(button) {
  return button.childNodes.find(child => child.localName === 'svg') ?? null
}

/** Injected menu entries, in DOM order. */
function injectedItems(menu) {
  return menu.querySelectorAll('[data-workspace-sort-item]')
}

// ---------------------------------------------------------------------------
// Load the real client module with a stubbed module loader and React.
// ---------------------------------------------------------------------------

const fakeReact = {
  createElement: () => null,
  useCallback: value => value,
  useEffect: () => undefined,
  useMemo: value => (typeof value === 'function' ? value() : value),
  useRef: value => ({ current: value }),
  useState: value => [typeof value === 'function' ? value() : value, () => undefined],
}

let capturedModule
globalThis.window = {
  __ModuleLoader__: {
    load(module) {
      capturedModule = module
    },
  },
}
globalThis.__DSH_WORKSPACE_SORT_TEST__ = true
await import('../client.js')

const plugin = capturedModule.factory(key => {
  if (key === 'react') return fakeReact
  throw new Error(`unexpected require: ${key}`)
})
const {
  injectViewOptionsMenu, startViewOptionsWatcher, injectWorkspaceRowPin, startWorkspaceRowPinWatcher,
  registerWorkspacePinMenu, shared,
} = plugin.__test

/** Localized strings the tests exercise, keyed by our message ids. */
const messages = {
  'menu.pin': '置顶工作区',
  'menu.unpin': '取消置顶',
  'menu.pinned': '已置顶当前工作区',
  'menu.unpinned': '已取消当前工作区的置顶',
  'menu.pinFailed': '更新工作区置顶失败',
}

function resetShared() {
  shared.mode = null
  shared.pinned = new Set()
  shared.loadedAt = 0
  shared.listeners.clear()
}

test('injects the two workspace-order entries after 按工作区 and transfers the check', () => {
  resetShared()
  const { menu, viewport, workspace, tree } = buildViewOptionsMenu({ groupBy: 'workspace' })
  const picked = []
  const result = injectViewOptionsMenu(menu, {
    mode: 'recent',
    labels: { recent: '按工作区活跃', name: '按工作区名称' },
    onPick: mode => picked.push(mode),
  })
  assert.deepEqual(result, { injected: ['recent', 'name'] })
  const labels = viewport.childNodes.map(node => node.textContent.trim())
  assert.deepEqual(labels.slice(0, 6), ['分组方式', '按工作区', '按工作区活跃', '按工作区名称', '按工作区树', '单列表'])
  assert.equal(menu.getAttribute('data-workspace-sort-menu'), 'recent')

  const injected = injectedItems(menu)
  assert.deepEqual(injected.map(node => node.getAttribute('data-workspace-sort-item')), ['recent', 'name'])
  const recentButton = injected[0].querySelector('button[role="menuitem"]')
  const nameButton = injected[1].querySelector('button[role="menuitem"]')
  // The active mode owns the group check; the plain 按工作区 item loses it.
  assert.ok(directSvg(recentButton) !== null)
  assert.equal(recentButton.classes.has('sel'), true)
  assert.equal(directSvg(workspace.button), null)
  assert.equal(workspace.button.classes.has('sel'), false)
  assert.equal(nameButton.classes.has('sel'), false)

  let nativeClicks = 0
  workspace.button.addEventListener('click', () => { nativeClicks += 1 })
  nameButton.click()
  assert.deepEqual(picked, ['name'])
  assert.equal(nativeClicks, 1)
  assert.equal(tree.button.classes.has('sel'), false)
})

test('manual mode keeps the shipped 按工作区 selection and leaves both entries unchecked', () => {
  resetShared()
  const { menu, workspace } = buildViewOptionsMenu({ groupBy: 'workspace' })
  const picked = []
  injectViewOptionsMenu(menu, { mode: 'manual', labels: { recent: '按工作区活跃', name: '按工作区名称' }, onPick: mode => picked.push(mode) })
  const injected = injectedItems(menu)
  assert.equal(injected[0].querySelector('button[role="menuitem"]').classes.has('sel'), false)
  assert.equal(injected[1].querySelector('button[role="menuitem"]').classes.has('sel'), false)
  assert.ok(directSvg(workspace.button) !== null)
  assert.equal(workspace.button.classes.has('sel'), true)
  // A direct click on the shipped 按工作区 item means "manual order".
  workspace.button.click()
  assert.deepEqual(picked, ['manual'])
})

test('a changed mode rebuilds the injected entries instead of duplicating them', () => {
  resetShared()
  const { menu } = buildViewOptionsMenu({ groupBy: 'workspace' })
  injectViewOptionsMenu(menu, { mode: 'recent', labels: { recent: '按工作区活跃', name: '按工作区名称' }, onPick: () => {} })
  injectViewOptionsMenu(menu, { mode: 'name', labels: { recent: '按工作区活跃', name: '按工作区名称' }, onPick: () => {} })
  const injected = injectedItems(menu)
  assert.equal(injected.length, 2)
  const nameButton = injected[1].querySelector('button[role="menuitem"]')
  const recentButton = injected[0].querySelector('button[role="menuitem"]')
  assert.equal(nameButton.classes.has('sel'), true)
  assert.equal(recentButton.classes.has('sel'), false)
})

test('a menu without the shipped grouping label is left untouched', () => {
  const menu = new FakeElement('div')
  menu.setAttribute('role', 'menu')
  const other = makeItem('复制会话')
  menu.appendChild(other.wrapper)
  const before = menu.childNodes.length
  assert.equal(injectViewOptionsMenu(menu, { mode: 'recent', labels: {}, onPick: () => {} }), null)
  assert.equal(menu.childNodes.length, before)
  assert.equal(injectedItems(menu).length, 0)
})

test('the watcher scans a menu added to the page and augments it', async () => {
  resetShared()
  const { menu } = buildViewOptionsMenu({ groupBy: 'workspace' })
  const body = new FakeElement('body')
  globalThis.document = {
    body,
    querySelectorAll: selector => (selector === '[role="menu"]' ? [menu] : []),
  }
  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback
      FakeMutationObserver.last = this
    }

    observe() {}

    disconnect() {
      this.disconnected = true
    }
  }
  globalThis.MutationObserver = FakeMutationObserver
  const picked = []
  const stop = startViewOptionsWatcher({
    getMode: () => 'recent',
    onPick: mode => picked.push(mode),
    labels: { recent: '按工作区活跃', name: '按工作区名称' },
  })
  FakeMutationObserver.last.callback([{ addedNodes: [menu] }])
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(injectedItems(menu).length, 2)
  stop()
  assert.equal(FakeMutationObserver.last.disconnected, true)
  delete globalThis.document
  delete globalThis.MutationObserver
})

test('the workspace action menu pins and unpins through the route', async () => {
  resetShared()
  const notices = []
  const contributions = []
  const contextMenus = {
    register(contribution) {
      contributions.push(contribution)
      return () => {}
    },
    notify(text, success) {
      notices.push({ text, success })
    },
  }
  let pinned = false
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body })
    if (init?.method === 'POST') {
      const body = JSON.parse(init.body)
      pinned = body.pinned
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        mode: 'manual',
        workspaces: [{ id: 'w1', pinned }],
      }),
    }
  }
  const dispose = registerWorkspacePinMenu({ contextMenus, t: key => messages[key] ?? key })
  assert.equal(contributions.length, 1)
  const contribution = contributions[0]
  assert.equal(contribution.id, 'workspace-sort.pin')
  assert.equal(contribution.target, 'workspace')
  assert.equal(contribution.order, 90)

  const target = { workspaceId: 'w1', path: '/tmp/w1', displayTitle: 'w1' }
  const first = await contribution.resolve(target, new AbortController().signal)
  assert.equal(first.length, 1)
  assert.equal(first[0].label, '置顶工作区')
  await first[0].run()
  assert.equal(shared.pinned.has('w1'), true)
  assert.deepEqual(notices, [{ text: '已置顶当前工作区', success: true }])
  assert.equal(calls.some(call => call.method === 'POST'), true)

  const second = await contribution.resolve(target, new AbortController().signal)
  assert.equal(second[0].label, '取消置顶')
  await second[0].run()
  assert.equal(shared.pinned.has('w1'), false)
  assert.deepEqual(notices[1], { text: '已取消当前工作区的置顶', success: true })
  dispose()
  delete globalThis.fetch
})

test('the workspace action menu stays hidden when the Host cannot be read', async () => {
  resetShared()
  globalThis.fetch = async () => { throw new Error('offline') }
  const contributions = []
  const contextMenus = {
    register(contribution) {
      contributions.push(contribution)
      return () => {}
    },
    notify: () => {},
  }
  const dispose = registerWorkspacePinMenu({ contextMenus, t: key => messages[key] ?? key })
  const actions = await contributions[0].resolve({ workspaceId: 'w1' }, new AbortController().signal)
  assert.deepEqual(actions, [])
  dispose()
  delete globalThis.fetch
})


/** Build a stand-in for the shipped workspace header row. */
function buildWorkspaceRow(workspaceId, title, { withMenu = true } = {}) {
  const row = new FakeElement('div')
  row.setAttribute('role', 'treeitem')
  row.setAttribute('data-row-key', `workspace:${workspaceId}`)
  const projectText = new FakeElement('span')
  const titleSpan = new FakeElement('span')
  titleSpan.textContent = title
  projectText.appendChild(titleSpan)
  row.appendChild(projectText)
  const actions = new FakeElement('span')
  row.appendChild(actions)
  let menuButton = null
  if (withMenu === true) {
    menuButton = new FakeElement('button')
    menuButton.setAttribute('data-context-menu-trigger', '')
    menuButton.setAttribute('aria-haspopup', 'menu')
    menuButton.classes.add('iconButton')
    menuButton.appendChild(new FakeElement('svg'))
    actions.appendChild(menuButton)
  }
  return { row, actions, menuButton }
}

const rowOptions = (pinnedIds, onToggle) => ({
  isPinned: id => pinnedIds.has(id),
  getLabels: () => ({ pin: '置顶工作区', unpin: '取消置顶' }),
  onToggle,
})

test('adds a pin toggle as the first row action and toggles the pin state', () => {
  const { row, actions } = buildWorkspaceRow('w1', 'Alpha')
  const pinned = new Set()
  const toggles = []
  const first = injectWorkspaceRowPin(row, rowOptions(pinned, (id, next) => toggles.push([id, next])))
  assert.equal(first.workspaceId, 'w1')
  assert.equal(actions.childNodes[0], first.button)
  assert.equal(first.button.getAttribute('data-workspace-sort-pin'), '1')
  assert.equal(first.button.getAttribute('data-pinned'), 'false')
  assert.equal(first.button.getAttribute('aria-label'), '置顶工作区: Alpha')
  assert.match(first.button.innerHTML, /dsw-icon-pin-outline-regular/)

  const event = first.button.click()
  assert.deepEqual(toggles, [['w1', true]])
  assert.equal(event.propagationStopped, true)

  // The sidebar re-render keeps the native trigger; a rescan must not add a
  // second button, only reflect the new pinned state.
  pinned.add('w1')
  assert.equal(injectWorkspaceRowPin(row, rowOptions(pinned, () => {})), null)
  const buttons = actions.childNodes.filter(node => node.getAttribute('data-workspace-sort-pin') === '1')
  assert.equal(buttons.length, 1)
  assert.equal(buttons[0].getAttribute('data-pinned'), 'true')
  assert.equal(buttons[0].getAttribute('aria-label'), '取消置顶: Alpha')
  assert.match(buttons[0].innerHTML, /dsw-icon-pin-fill-regular/)
})

test('a workspace row without its native menu trigger is left untouched', () => {
  const { row } = buildWorkspaceRow('w2', 'Beta', { withMenu: false })
  assert.equal(injectWorkspaceRowPin(row, rowOptions(new Set(), () => {})), null)
  assert.equal(row.querySelector('button[data-workspace-sort-pin]'), null)
})

test('the row watcher adds the pin action to mounted workspace rows', async () => {
  const { row } = buildWorkspaceRow('w3', 'Gamma')
  const body = new FakeElement('body')
  globalThis.document = {
    body,
    querySelectorAll: selector => (selector === '[data-row-key^="workspace:"]' ? [row] : []),
  }
  class RowObserver {
    constructor(callback) {
      this.callback = callback
      RowObserver.last = this
    }

    observe() {}

    disconnect() {}
  }
  globalThis.MutationObserver = RowObserver
  const stop = startWorkspaceRowPinWatcher({
    isPinned: () => false,
    getLabels: () => ({ pin: '置顶工作区', unpin: '取消置顶' }),
    onToggle: () => {},
    subscribe: () => () => {},
  })
  await new Promise(resolve => setTimeout(resolve, 20))
  const button = row.querySelector('button[data-workspace-sort-pin]')
  assert.notEqual(button, null)
  stop()
  delete globalThis.document
  delete globalThis.MutationObserver
})
