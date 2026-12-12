import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { apply } from '../index.js'

const DAY = 86_400_000

/** Build one workspace registry entity. */
function workspace(id, title, sessionIds, createdAt = '2026-01-01T00:00:00.000Z') {
  return { id, title, path: `/tmp/${id}`, sessionIds, createdAt, updatedAt: createdAt }
}

/** Build one Session summary for the fake session controller. */
function summary(id, updatedAt, extra = {}) {
  return {
    sessionId: id,
    updatedAt,
    blank: false,
    running: false,
    agentAvailable: false,
    cwd: '/tmp',
    ...extra,
  }
}

/** Minimal Cordis context surface used by the plugin. */
function createContext(services) {
  const listeners = new Map()
  const warnings = []
  return {
    warnings,
    logger: { warn: message => { warnings.push(String(message)) } },
    on(event, handler) {
      const list = listeners.get(event) ?? []
      list.push(handler)
      listeners.set(event, list)
      return () => {}
    },
    emit(event, ...args) {
      for (const handler of listeners.get(event) ?? []) handler(...args)
    },
    get(name) {
      return services[name]
    },
  }
}

/** In-memory workspace registry with the same insertBefore contract. */
function createRegistry(items) {
  const state = { workspaces: items.map(item => ({ ...item, sessionIds: [...item.sessionIds] })), moves: [] }
  const registry = {
    list() {
      return state.workspaces.map(item => ({ ...item, sessionIds: [...item.sessionIds] }))
    },
    get(id) {
      return state.workspaces.find(item => String(item.id) === String(id))
    },
    async insertBefore(id, beforeId) {
      const from = state.workspaces.findIndex(item => String(item.id) === String(id))
      if (from === -1) throw new Error(`unknown workspace ${id}`)
      const [item] = state.workspaces.splice(from, 1)
      if (beforeId === undefined) {
        state.workspaces.push(item)
      } else {
        const at = state.workspaces.findIndex(entry => String(entry.id) === String(beforeId))
        if (at === -1) throw new Error(`unknown anchor ${beforeId}`)
        state.workspaces.splice(at, 0, item)
      }
      state.moves.push({ id: String(id), beforeId: beforeId === undefined ? undefined : String(beforeId) })
      registry.emitOrder()
      return state.workspaces.map(entry => String(entry.id))
    },
    emitOrder() {
      registry.onOrder?.(state.workspaces.map(entry => String(entry.id)))
    },
    snapshot() {
      return state.workspaces.map(entry => String(entry.id))
    },
    moves: state.moves,
  }
  return registry
}

/** Wait until the predicate holds or the timeout expires. */
async function waitFor(predicate, timeout = 4000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('waitFor timed out')
}

/** One in-process HTTP request against the plugin route handler. */
function callRoute(handler, method, path, body, peer) {
  return new Promise((resolve, reject) => {
    const request = Readable.from(body === undefined ? [] : [JSON.stringify(body)])
    request.method = method
    request.url = path
    const headers = {}
    const response = {
      statusCode: 0,
      writeHead(code, nextHeaders) {
        response.statusCode = code
        Object.assign(headers, nextHeaders)
      },
      end(text) {
        try {
          resolve({ status: response.statusCode, headers, body: text === undefined ? null : JSON.parse(text) })
        } catch (error) {
          reject(error)
        }
      },
    }
    Promise.resolve(handler(request, response, peer)).catch(reject)
  })
}

/**
 * Boot one plugin instance against fakes.
 * @returns handles used by the assertions.
 */
async function boot({ workspaces, sessions, dshHome, store, config = {}, connection = { requestRejection: () => undefined }, delaySessionController = false }) {
  process.env.DSH_HOME = dshHome
  if (store !== undefined) {
    await mkdir(join(dshHome, 'workspace-sort'), { recursive: true })
    await writeFile(join(dshHome, 'workspace-sort', 'state.json'), JSON.stringify(store), 'utf8')
  }
  const registry = createRegistry(workspaces)
  let routes
  const sessionController = { list: async () => ({ items: sessions }) }
  const webServer = {
    register({ path, handler, auth }) {
      routes = { path, handler, auth }
      return () => { routes = undefined }
    },
  }
  const ctx = createContext({ workspaceRegistry: registry, sessionController, webServer, connection })
  let mountSessionController
  if (delaySessionController) {
    ctx.inject = (services, ready) => {
      assert.deepEqual(services, ['sessionController'])
      mountSessionController = () => ready(ctx)
    }
  }
  registry.onOrder = () => {
    ctx.emit('domain/changed', {
      domain: 'workspace',
      table: '',
      key: '',
      operation: 'put',
      value: { workspaceIds: registry.snapshot() },
    })
  }
  const dispose = apply(ctx, { reorderDelayMs: 0, ...config })
  return { ctx, registry, dispose, routes: () => routes, mountSessionController }
}

async function withHome(fn) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-workspace-sort-'))
  try {
    return await fn(home)
  } finally {
    await rm(home, { recursive: true, force: true })
    delete process.env.DSH_HOME
  }
}

const workspaces = [
  workspace('w1', 'Alpha', ['s1']),
  workspace('w2', 'Beta', ['s2']),
  workspace('w3', 'Gamma', ['s3']),
]
const now = Date.now()
const sessions = [
  summary('s1', now - 3 * DAY),
  summary('s2', now - 1 * DAY),
  summary('s3', now - 2 * DAY),
]

test('startup sorts by latest activity and exposes the state route', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w3,w1')
    const route = app.routes()
    assert.ok(route !== undefined)
    assert.equal(route.path, '/workspace-sort/api')
    const state = await callRoute(route.handler, 'GET', '/workspace-sort/api/state')
    assert.equal(state.status, 200)
    assert.equal(state.body.ok, true)
    assert.equal(state.body.mode, 'recent')
    assert.deepEqual(state.body.workspaces.map(entry => entry.id), ['w2', 'w3', 'w1'])
    assert.equal(state.body.workspaces[0].pinned, false)
    assert.equal(state.body.capabilities.sessionController, true)
    assert.equal(state.body.capabilities.activitySeeded, true)
  } finally {
    app.dispose()
  }
}))

test('activity events raise the active workspace and move only what changed', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w3,w1')
    app.ctx.emit('api-session/activity', 's1', Date.now())
    await waitFor(() => app.registry.snapshot().join(',') === 'w1,w2,w3')
    assert.ok(app.registry.moves.length >= 1)
  } finally {
    app.dispose()
  }
}))

test('pinning writes the store and fronts the workspace', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w3,w1')
    const route = app.routes()
    const pinned = await callRoute(route.handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'w1', pinned: true })
    assert.equal(pinned.status, 200)
    assert.deepEqual(pinned.body.workspaces.map(entry => entry.id), ['w1', 'w2', 'w3'])
    assert.deepEqual(pinned.body.workspaces.filter(entry => entry.pinned).map(entry => entry.id), ['w1'])
    assert.deepEqual(app.registry.snapshot(), ['w1', 'w2', 'w3'])
    const stored = JSON.parse(await readFile(join(home, 'workspace-sort', 'state.json'), 'utf8'))
    assert.deepEqual(stored.pinned, ['w1'])
    // The same route unpins again.
    const unpinned = await callRoute(route.handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'w1', pinned: false })
    assert.deepEqual(unpinned.body.workspaces.filter(entry => entry.pinned), [])
    assert.deepEqual(app.registry.snapshot(), ['w2', 'w3', 'w1'])
  } finally {
    app.dispose()
  }
}))

test('name mode sorts by title and stays pinned-first', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w3,w1')
    const route = app.routes()
    await callRoute(route.handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'w3', pinned: true })
    const named = await callRoute(route.handler, 'POST', '/workspace-sort/api/mode', { mode: 'name' })
    assert.equal(named.status, 200)
    assert.equal(named.body.mode, 'name')
    assert.deepEqual(named.body.workspaces.map(entry => entry.id), ['w3', 'w1', 'w2'])
    assert.deepEqual(app.registry.snapshot(), ['w3', 'w1', 'w2'])
    const stored = JSON.parse(await readFile(join(home, 'workspace-sort', 'state.json'), 'utf8'))
    assert.equal(stored.mode, 'name')
  } finally {
    app.dispose()
  }
}))

test('manual mode keeps the registry order apart from pinned workspaces', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home, config: { sortMode: 'manual' } })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w1,w2,w3')
    app.ctx.emit('api-session/activity', 's2', Date.now())
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.deepEqual(app.registry.snapshot(), ['w1', 'w2', 'w3'])
    const route = app.routes()
    const pinned = await callRoute(route.handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'w2', pinned: true })
    assert.deepEqual(pinned.body.workspaces.map(entry => entry.id), ['w2', 'w1', 'w3'])
    assert.deepEqual(app.registry.snapshot(), ['w2', 'w1', 'w3'])
  } finally {
    app.dispose()
  }
}))

test('a stored mode and pins load on the next start', () => withHome(async (home) => {
  const first = await boot({ workspaces, sessions, dshHome: home })
  const route = first.routes()
  await waitFor(() => first.registry.snapshot().join(',') === 'w2,w3,w1')
  await callRoute(route.handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'w1', pinned: true })
  await callRoute(route.handler, 'POST', '/workspace-sort/api/mode', { mode: 'name' })
  first.dispose()
  await new Promise(resolve => setTimeout(resolve, 30))

  const second = await boot({ workspaces, sessions, dshHome: home })
  try {
    let state
    const started = Date.now()
    do {
      state = await callRoute(second.routes().handler, 'GET', '/workspace-sort/api/state')
      if (state.body.mode === 'name' && state.body.workspaces.filter(entry => entry.pinned).length === 1) break
      await new Promise(resolve => setTimeout(resolve, 20))
    } while (Date.now() - started < 4000)
    assert.equal(state.body.mode, 'name')
    assert.deepEqual(state.body.workspaces.filter(entry => entry.pinned).map(entry => entry.id), ['w1'])
    assert.deepEqual(second.registry.snapshot(), ['w1', 'w2', 'w3'])
  } finally {
    second.dispose()
  }
}))

test('stale pin ids are pruned from the store', () => withHome(async (home) => {
  const app = await boot({
    workspaces,
    sessions,
    dshHome: home,
    store: { version: 1, mode: 'recent', pinned: ['gone', 'w1'] },
  })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w1,w2,w3')
    await waitFor(() => {
      try {
        const stored = JSON.parse(readFileSync(join(home, 'workspace-sort', 'state.json'), 'utf8'))
        return Array.isArray(stored.pinned) && stored.pinned.length === 1 && stored.pinned[0] === 'w1'
      } catch {
        return false
      }
    })
    const state = await callRoute(app.routes().handler, 'GET', '/workspace-sort/api/state')
    assert.deepEqual(state.body.workspaces.filter(entry => entry.pinned).map(entry => entry.id), ['w1'])
  } finally {
    app.dispose()
  }
}))

test('the reset route clears pins and restores the config mode', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home, config: { sortMode: 'name' } })
  try {
    const route = app.routes()
    await callRoute(route.handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'w2', pinned: true })
    const reset = await callRoute(route.handler, 'POST', '/workspace-sort/api/reset', {})
    assert.equal(reset.status, 200)
    assert.equal(reset.body.mode, 'name')
    assert.deepEqual(reset.body.workspaces.filter(entry => entry.pinned), [])
    assert.deepEqual(app.registry.snapshot(), ['w1', 'w2', 'w3'])
  } finally {
    app.dispose()
  }
}))

test('an unknown workspace or mode is refused without touching the order', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w3,w1')
    const before = app.registry.snapshot()
    const route = app.routes()
    const badPin = await callRoute(route.handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'nope', pinned: true })
    assert.equal(badPin.status, 404)
    assert.equal(badPin.body.code, 'unknown-workspace')
    const badMode = await callRoute(route.handler, 'POST', '/workspace-sort/api/mode', { mode: 'bogus' })
    assert.equal(badMode.status, 400)
    assert.equal(badMode.body.code, 'invalid-mode')
    assert.deepEqual(app.registry.snapshot(), before)
  } finally {
    app.dispose()
  }
}))


test('a stored file without a mode keeps the configured default', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home, store: { version: 1 }, config: { sortMode: 'name' } })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w1,w2,w3')
    const state = await callRoute(app.routes().handler, 'GET', '/workspace-sort/api/state')
    assert.equal(state.body.mode, 'name')
  } finally {
    app.dispose()
  }
}))

test('a workspace without Session activity reports a creation-time source', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions: [], dshHome: home })
  try {
    let state
    const started = Date.now()
    do {
      state = await callRoute(app.routes().handler, 'GET', '/workspace-sort/api/state')
      if (state.body.capabilities.activitySeeded === true) break
      await new Promise(resolve => setTimeout(resolve, 20))
    } while (Date.now() - started < 4000)
    assert.equal(state.body.capabilities.activitySeeded, true)
    for (const entry of state.body.workspaces) {
      assert.equal(entry.lastActivityAt, null)
      assert.equal(entry.activitySource, 'created')
    }
  } finally {
    app.dispose()
  }
}))

test('a failed store write does not commit the new mode to memory', () => withHome(async (home) => {
  // Occupy the state directory path with a file so the atomic write cannot
  // create its directory; the route must fail and memory must stay unchanged.
  await writeFile(join(home, 'workspace-sort'), 'not a directory', 'utf8')
  const app = await boot({ workspaces, sessions, dshHome: home })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w3,w1')
    const route = app.routes()
    const failed = await callRoute(route.handler, 'POST', '/workspace-sort/api/mode', { mode: 'name' })
    assert.equal(failed.status, 500)
    assert.equal(failed.body.ok, false)
    const state = await callRoute(route.handler, 'GET', '/workspace-sort/api/state')
    assert.equal(state.body.mode, 'recent')
    assert.deepEqual(app.registry.snapshot(), ['w2', 'w3', 'w1'])
  } finally {
    app.dispose()
  }
}))


test('a pinned workspace stays first after a different workspace gets newer activity', () => withHome(async (home) => {
  const app = await boot({ workspaces, sessions, dshHome: home })
  const route = app.routes()
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w3,w1')
    const pinned = await callRoute(route.handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'w1', pinned: true })
    assert.deepEqual(pinned.body.workspaces.map(entry => entry.id), ['w1', 'w2', 'w3'])
    // w2 becomes the most recently active workspace; the pinned one must not move.
    app.ctx.emit('api-session/activity', 's2', Date.now() + 60_000)
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.deepEqual(app.registry.snapshot(), ['w1', 'w2', 'w3'])
    const state = await callRoute(route.handler, 'GET', '/workspace-sort/api/state')
    assert.deepEqual(state.body.workspaces.map(entry => entry.id), ['w1', 'w2', 'w3'])
    assert.equal(state.body.workspaces[0].pinned, true)
    assert.equal(state.body.workspaces[1].pinned, false)
  } finally {
    app.dispose()
  }
}))

test('a blank placeholder Session never reorders its workspace', () => withHome(async (home) => {
  const blankAt = now
  const blankSession = summary('sBlank', blankAt, { blank: true })
  const app = await boot({
    workspaces: [
      workspace('w1', 'Alpha', ['s1', 'sBlank']),
      workspace('w2', 'Beta', ['s2']),
      workspace('w3', 'Gamma', ['s3']),
    ],
    sessions: [
      summary('s1', now - 4 * DAY),
      summary('s2', now - 1 * DAY),
      summary('s3', now - 2 * DAY),
      blankSession,
    ],
    dshHome: home,
  })
  try {
    // The blank New Session row was created "now", but only real session
    // activity counts: Beta (yesterday) stays first and Alpha (four days ago)
    // stays last.
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w3,w1')
    const route = app.routes()
    const state = await callRoute(route.handler, 'GET', '/workspace-sort/api/state')
    assert.deepEqual(state.body.workspaces.map(entry => entry.id), ['w2', 'w3', 'w1'])
    assert.equal(state.body.workspaces.find(entry => entry.id === 'w1').lastActivityAt, now - 4 * DAY)
    // Announcing it again (agent created/disposed while switching away) changes nothing.
    app.ctx.emit('api-session/added', blankSession)
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.deepEqual(app.registry.snapshot(), ['w2', 'w3', 'w1'])
    // Its first real prompt is activity, so the workspace finally rises.
    app.ctx.emit('api-session/activity', 'sBlank', blankAt + 1)
    await waitFor(() => app.registry.snapshot().join(',') === 'w1,w2,w3')
  } finally {
    app.dispose()
  }
}))

test('a non-blank added Session still raises its workspace', () => withHome(async (home) => {
  const app = await boot({
    workspaces: [workspace('w1', 'Alpha', ['s1']), workspace('w2', 'Beta', ['s2'])],
    sessions: [summary('s1', now - 2 * DAY), summary('s2', now - 3 * DAY)],
    dshHome: home,
  })
  try {
    await waitFor(() => app.registry.snapshot().join(',') === 'w1,w2')
    app.ctx.emit('api-session/added', summary('s2', now, { title: 'A real session' }))
    await waitFor(() => app.registry.snapshot().join(',') === 'w2,w1')
  } finally {
    app.dispose()
  }
}))

test('new authenticated WebServer route accepts only the owner Peer', () => withHome(async (home) => {
  const plugin = await boot({ workspaces, sessions, dshHome: home, connection: {} })
  try {
    const { handler, auth } = plugin.routes()
    const path = '/workspace-sort/api/state'
    assert.equal(auth, 'required')
    assert.equal((await callRoute(handler, 'GET', path)).status, 503)
    assert.equal((await callRoute(handler, 'GET', path, undefined, { principal: { kind: 'owner' } })).status, 200)
    assert.equal((await callRoute(handler, 'GET', path, undefined, { principal: { kind: 'remote' } })).status, 403)
    const write = await callRoute(handler, 'POST', '/workspace-sort/api/pin', { workspaceId: 'w1', pinned: true }, { principal: { kind: 'remote' } })
    assert.equal(write.status, 403)
    assert.equal((await callRoute(handler, 'GET', path, undefined, { principal: { kind: 'owner' } })).body.workspaces.find(row => row.id === 'w1').pinned, false)
  } finally {
    plugin.dispose()
  }
}))

test('legacy connection keeps its unauthenticated and untrusted-source status codes', () => withHome(async (home) => {
  let rejection = 401
  const plugin = await boot({ workspaces, sessions, dshHome: home, connection: { requestRejection: () => rejection } })
  try {
    const { handler } = plugin.routes()
    const path = '/workspace-sort/api/state'
    assert.equal((await callRoute(handler, 'GET', path)).status, 401)
    rejection = 403
    assert.equal((await callRoute(handler, 'GET', path)).status, 403)
    rejection = undefined
    assert.equal((await callRoute(handler, 'GET', path)).status, 200)
  } finally {
    plugin.dispose()
  }
}))

test('waits for historical activity rather than rewriting saved order during Web startup', () => withHome(async (home) => {
  const plugin = await boot({
    workspaces: [workspaces[1], workspaces[2], { ...workspaces[0], createdAt: '2026-01-02T00:00:00.000Z' }],
    sessions,
    dshHome: home,
    delaySessionController: true,
  })
  try {
    await new Promise(resolve => setTimeout(resolve, 25))
    assert.deepEqual(plugin.registry.snapshot(), ['w2', 'w3', 'w1'])
    assert.equal(plugin.registry.moves.length, 0)
    await plugin.mountSessionController()
    const result = await callRoute(plugin.routes().handler, 'GET', '/workspace-sort/api/state')
    assert.equal(result.body.capabilities.activitySeeded, true)
    assert.deepEqual(result.body.workspaces.map(workspace => workspace.id), ['w2', 'w3', 'w1'])
    assert.equal(plugin.registry.moves.length, 0)
  } finally {
    plugin.dispose()
  }
}))
