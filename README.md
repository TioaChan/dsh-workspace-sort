# DSH Workspace order

A local DeepSeek Harness bundle that sorts the sidebar's **workspace groups**
and lets you **pin** workspaces to the top.

DSH sorts Sessions inside a workspace; the workspace groups themselves always
render in the Host registry's durable order. This bundle owns that durable
order and applies the mode you choose in **Settings → 工作区排序 / Workspace order**:

| Mode | What it does |
| --- | --- |
| **按最近活跃 / Latest activity** | Workspaces whose Sessions received a user prompt most recently rise to the top. Activity is the same number the Session list shows: `max(Session.createdAt, last user prompt time)`, falling back to the workspace creation time when it has no Session. |
| **按名称 / Name** | Natural title order (`Project 2` before `Project 10`). |
| **手动 / Manual** | Only pinned workspaces move to the top; the rest keep the current order and no longer follow Session activity. Switching here from an automatic mode keeps the auto-sorted order until you drag again. |

Pinned workspaces always lead, in pin order (most recently pinned first).
A pin whose workspace was deleted is dropped on the next pass.

## Where it lives

- **Settings → 工作区排序 / Workspace order** — sorting mode, the workspace list
  with last-activity time (or creation time when a workspace has no Session
  activity yet) and session count, one pin toggle per workspace, and a reset
  action. The page refreshes its snapshot when the window regains focus; a
  failed request offers Retry.

Changes apply immediately; no restart or page refresh is needed. The order is
written through `workspaceRegistry.insertBefore`, so it survives restarts and
reaches every connected client through DSH's own Workspace follow stream. The
plugin never writes DOM to reorder the sidebar.

## State and configuration

- Ordering mode and pins: `~/.dsh/workspace-sort/state.json`
- Defaults for a fresh profile live in `cordis.patch.yml`:

```yaml
config:
  sortMode: recent      # recent | name | manual
  reorderDelayMs: 600   # debounce for activity-driven reorders
```

A saved mode from the settings page wins over `sortMode`; the reset action
restores the config default and clears pins.

## Notes and limits

- Reordering the durable registry is a real write. In the two automatic modes a
  manual drag is re-sorted on the next activity or workspace change; use **手动**
  if you want drag order to be authoritative.
- "Latest activity" reads one `sessionController.list()` snapshot at startup
  and then follows `api-session/added` / `api-session/activity`; it never polls.
  Without that service the mode falls back to workspace creation time.
- Sessions inside a workspace, archived state, and workspace records are never
  modified.
- Built and verified against DSH `0.2.2-rc.5`.

## Install

```sh
dsh plugin --profile <profile> add /path/to/this/directory
```

Or in the desktop app: **Plugins → Add plugin → local directory**, then enable
the bundle and open **Settings → 工作区排序**.

## Development

```sh
node --test test/core.test.mjs
```

The pure ordering rules live in `lib/core.js`; `index.js` is the Host half
(registry writes, activity tracking, JSON route) and `client.js` is the
Settings page.
