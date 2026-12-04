import assert from 'node:assert/strict'
import test from 'node:test'

import {
  compareTitles,
  normalizeMode,
  normalizePinned,
  normalizeState,
  orderMoves,
  planWorkspaceOrder,
  workspaceActivity,
} from '../lib/core.js'

/** Build a workspace view for a test. */
function workspace(id, title, sessionIds = [], createdAt = '2026-01-01T00:00:00.000Z') {
  return { id, title, sessionIds, createdAt }
}

const day = 86_400_000
const at = day => new Date(Date.UTC(2026, 0, 1) + day).toISOString()

test('normalizeMode keeps supported modes and falls back', () => {
  assert.equal(normalizeMode('name'), 'name')
  assert.equal(normalizeMode('recent'), 'recent')
  assert.equal(normalizeMode('manual'), 'manual')
  assert.equal(normalizeMode('bogus'), 'recent')
  assert.equal(normalizeMode(undefined, 'manual'), 'manual')
})

test('normalizePinned drops duplicates, blanks and non-strings', () => {
  assert.deepEqual(normalizePinned(['b', 'a', 'b', '', null, 3, 'a']), ['b', 'a'])
  assert.deepEqual(normalizePinned('nope'), [])
  assert.deepEqual(normalizePinned(undefined), [])
})

test('normalizeState produces a complete state', () => {
  assert.deepEqual(normalizeState({ mode: 'name', pinned: ['w1'] }), { mode: 'name', pinned: ['w1'] })
  assert.deepEqual(normalizeState(null, { mode: 'manual' }), { mode: 'manual', pinned: [] })
})

test('compareTitles is locale aware, numeric and stable', () => {
  assert.ok(compareTitles({ title: 'apple' }, { title: 'banana' }) < 0)
  assert.ok(compareTitles({ title: '项目 2' }, { title: '项目 10' }) < 0)
  // Case-insensitive ties fall back to code units so equal titles never swap.
  assert.ok(compareTitles({ title: 'Alpha' }, { title: 'alpha' }) < 0)
  assert.equal(compareTitles({ title: 'same' }, { title: 'same' }), 0)
})

test('workspaceActivity uses the newest member Session and falls back to creation', () => {
  const activity = new Map([['s1', 5 * day], ['s2', 9 * day]])
  assert.equal(workspaceActivity(workspace('w', 'w', ['s1', 's2']), activity), 9 * day)
  assert.equal(workspaceActivity(workspace('w', 'w', []), activity), Date.UTC(2026, 0, 1))
  assert.equal(workspaceActivity(workspace('w', 'w', ['missing']), activity), Date.UTC(2026, 0, 1))
})

test('recent mode sorts pinned first, then by newest activity, then stable order', () => {
  const workspaces = [workspace('a', 'A', ['sa']), workspace('b', 'B', ['sb']), workspace('c', 'C', ['sc'])]
  const activity = new Map([['sa', 1 * day], ['sb', 3 * day], ['sc', 2 * day]])
  const plan = planWorkspaceOrder({ workspaces, activity, pinned: [], mode: 'recent' })
  assert.deepEqual(plan.order, ['b', 'c', 'a'])

  const pinnedPlan = planWorkspaceOrder({ workspaces, activity, pinned: ['a'], mode: 'recent' })
  assert.deepEqual(pinnedPlan.order, ['a', 'b', 'c'])
  assert.deepEqual(pinnedPlan.pinned, ['a'])
})

test('name mode sorts by title while pinned stays first', () => {
  const workspaces = [workspace('a', 'zeta'), workspace('b', 'Alpha 10'), workspace('c', 'Alpha 2')]
  const plan = planWorkspaceOrder({ workspaces, pinned: ['a'], mode: 'name' })
  assert.deepEqual(plan.order, ['a', 'c', 'b'])
})

test('manual mode keeps registry order but still fronts pinned workspaces', () => {
  const workspaces = [workspace('a', 'A'), workspace('b', 'B'), workspace('c', 'C')]
  const plan = planWorkspaceOrder({ workspaces, pinned: ['c'], mode: 'manual' })
  assert.deepEqual(plan.order, ['c', 'a', 'b'])
})

test('stale pinned ids are filtered out of the plan', () => {
  const workspaces = [workspace('a', 'A')]
  const plan = planWorkspaceOrder({ workspaces, pinned: ['gone', 'a'] })
  assert.deepEqual(plan.order, ['a'])
  assert.deepEqual(plan.pinned, ['a'])
})

test('recent ties keep the current registry position', () => {
  const workspaces = [workspace('a', 'A', ['x']), workspace('b', 'B', ['y']), workspace('c', 'C', ['z'])]
  const activity = new Map([['x', day], ['y', day], ['z', day]])
  const plan = planWorkspaceOrder({ workspaces, activity, mode: 'recent' })
  assert.deepEqual(plan.order, ['a', 'b', 'c'])
})

test('orderMoves already sorted is a no-op', () => {
  assert.deepEqual(orderMoves(['a', 'b', 'c'], ['a', 'b', 'c']), [])
})

test('orderMoves can reverse an order', () => {
  const moves = orderMoves(['a', 'b', 'c'], ['c', 'b', 'a'])
  let working = ['a', 'b', 'c']
  for (const move of moves) {
    const from = working.indexOf(move.id)
    working.splice(from, 1)
    if (move.beforeId === undefined) working.push(move.id)
    else working.splice(working.indexOf(move.beforeId), 0, move.id)
  }
  assert.deepEqual(working, ['c', 'b', 'a'])
})

test('orderMoves moves only the displaced entries and ignores unknown ids', () => {
  const moves = orderMoves(['a', 'b', 'c', 'd'], ['b', 'a', 'c', 'd', 'missing'])
  assert.deepEqual(moves, [{ id: 'a', beforeId: 'c' }])
  // Ids absent from the current order cannot be positioned and are ignored.
  assert.deepEqual(orderMoves(['a', 'b'], ['missing', 'b', 'a']), [{ id: 'a' }])
})
