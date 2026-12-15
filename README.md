# DSH Workspace order

A local DeepSeek Harness bundle that sorts the sidebar's **workspace groups**
and lets you **pin** workspaces to the top.

DSH sorts Sessions inside a workspace; the workspace groups themselves always
render in the Host registry's durable order. This bundle owns that durable
order and applies the mode you choose. The mode is reachable from three places:

- the workspace section header's **View options → Group by** menu, which gains
  **By workspace activity** and **By workspace name** entries next to the
  shipped grouping modes;
- **Settings → 工作区排序 / Workspace order**, the full control surface;
- choosing the shipped **Group by → WorkSpace** means manual order (only pins
  move, the registry order you drag is kept).

The modes:

| Mode | What it does |
| --- | --- |
| **按最近活跃 / Latest activity** | Workspaces whose Sessions received a user prompt most recently rise to the top. Activity is the same number the Session list shows: `max(Session.createdAt, last user prompt time)`, falling back to the workspace creation time when it has no Session. Only Sessions with real content count: a blank placeholder Session (created but never prompted, hidden again after switching away) never contributes activity. |
| **按名称 / Name** | Natural title order (`Project 2` before `Project 10`). |
| **手动 / Manual** | Only pinned workspaces move to the top; the rest keep the current order and no longer follow Session activity. Switching here from an automatic mode keeps the auto-sorted order until you drag again. |

Pinned workspaces always lead, in pin order (most recently pinned first).
The activity ordering only ever sorts the **unpinned** block: a workspace that
just became active is never allowed to move above a pinned one, and the pinned
block does not reshuffle by activity. A pin whose workspace was deleted is
dropped on the next pass.

## Where it lives

- **Settings → 工作区排序 / Workspace order** — sorting mode, the workspace list
  with last-activity time (or creation time when a workspace has no Session
  activity yet) and session count, one pin toggle per workspace, and a reset
  action. The page refreshes its snapshot when the window regains focus; a
  failed request offers Retry.
- **A workspace header row's action area** — a pin toggle appears as the first
  hover action beside the row's ⋯ menu (the row's `rowActions`). It shows a
  filled pin while the workspace is pinned, and toggles through the same route.
  The row exposes no slot, so the button is cloned from the row's own menu
  trigger to keep its geometry and hover behavior, and its glyph is the host's
  own sprite icon (`dsw-icon-pin-fill-regular` / `dsw-icon-pin-outline-regular`,
  the same `<use>` markup the native pin buttons render) rather than custom
  artwork.
- **A workspace row's action menu** (right-click or ⋯) — **Pin workspace /
  Unpin workspace**. The entry appears through the native `ctx.contextMenus`
  contribution mechanism and reuses the shipped pin glyphs.
- **View options → Group by** — the two workspace-ordering entries are cloned
  into the shipped popup because that menu exposes no extension slot. This is
  a DOM-level augmentation with a defensive fallback: if a future DSH build
  changes the menu markup, the entries simply do not appear and the Settings
  page remains the complete control surface.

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
  manual drag is re-sorted on the next activity or workspace change; choose
  **Manual** (or the shipped **Group by → WorkSpace**) if you want drag order to
  be authoritative.
- The View options entries rely on the shipped menu's DOM shape (labels, item
  wrappers). Failure is silent by design; the Settings page always works.
- "Latest activity" reads one `sessionController.list()` snapshot at startup
  and then follows `api-session/added` / `api-session/activity`; it never polls.
  Without that service the mode falls back to workspace creation time.
- Sessions inside a workspace, archived state, and workspace records are never
  modified.
- Built against DSH `0.2.2-rc.5`; host and client checked against
  `0.2.3-alpha.4` (DSH NEXT `2.0.26-next`), `0.3.0-rc.1` (DSH NEXT
  `2.0.27-next`), and `0.3.0-rc.2` (DSH NEXT `2.0.28-next`) on macOS with the
  local Web GUI, including the live `settings.section` /
  `settings.section.icon` registration. The declared support range is
  `>=0.2.2-rc.1 <0.4.0-0`. Also smoke-tested on `0.2.2-rc.5`, `0.3.0-alpha.1`,
  and `0.3.0-rc.1` (the RC on Linux x64 with DSH NEXT `2.0.27-next`). The
  native desktop window and Windows builds have not been verified.

## Install

```sh
dsh plugin --profile <profile> add /path/to/this/directory
```

Or in the desktop app: **Plugins → Add plugin → local directory**, then enable
the bundle and open **Settings → 工作区排序**.

## Development

```sh
node --test 'test/*.test.mjs'
```

The pure ordering rules live in `lib/core.js`; `index.js` is the Host half
(registry writes, activity tracking, JSON route) and `client.js` holds the
Settings page plus the two native menu integrations. Tests cover the ordering
rules, the Host route, the view-options augmentation against a DOM double, and
the workspace pin menu contribution.
