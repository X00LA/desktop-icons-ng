# EDS Memo API and Sync Lifecycle (for Sticky Notes Widget Backend)

This document captures the practical EDS API surface available to this project for memo notes (`VJOURNAL`) and proposes a server-sync lifecycle model.

Scope:
- Focused on APIs usable from GJS (`gi://EDataServer`, `gi://ECal`).
- Focused on memo sources (`SOURCE_EXTENSION_MEMO_LIST`) and memo objects (`ClientSourceType.MEMOS`).
- Not a full `libecal` reference for events/tasks.

## 1) Data model terms

- `VJOURNAL`: iCalendar component type used for memo/note entries.
- `Memo List`: a source/collection that contains memo `VJOURNAL` entries.
- `UID`: stable note id on the memo backend (store this in widget config).

Useful constants (introspected):
- `ECal.ClientSourceType.MEMOS`
- `ECal.ComponentVType.JOURNAL`
- `EDataServer.SOURCE_EXTENSION_MEMO_LIST`
- `EDataServer.SOURCE_EXTENSION_WEBDAV_NOTES`

## 2) Source discovery and account-level APIs

Primary class: `EDataServer.SourceRegistry`

Useful methods:
- `list_sources(extensionName)`
- `list_enabled(extensionName)`
- `ref_default_memo_list()`
- `set_default_memo_list(source)`
- `ref_source(uid)`
- `check_enabled(source)`
- `refresh_backend(sourceUid)` (+ async/sync variants)

Useful source-level methods (`EDataServer.Source`):
- identity/display: `get_uid()`, `get_display_name()`, `set_display_name()`
- status: `get_enabled()`, `get_writable()`, `get_remote_creatable()`, `get_remote_deletable()`
- auth/credentials: `lookup_password*`, `store_password*`, `invoke_authenticate*`
- lifecycle: `write*`, `remove*`

## 3) Memo object CRUD/query APIs

Primary class: `ECal.Client` connected with `ClientSourceType.MEMOS`.

Connection:
- `ECal.Client.connect_sync(source, ECal.ClientSourceType.MEMOS, timeoutSec, cancellable)`

CRUD:
- create: `create_object*`, `create_objects*`
- read: `get_object*`, `get_objects_for_uid*`
- update: `modify_object*`, `modify_objects*`
- delete: `remove_object*`, `remove_objects*`

List/query:
- `get_object_list*` (raw)
- `get_object_list_as_comps*` (components)

Live updates:
- `get_view*` -> `ECal.ClientView`
- `ClientView.start()`, `ClientView.stop()`
- `ClientView.set_flags(ECal.ClientViewFlags.NOTIFY_INITIAL)`
- watch `objects-added`, `objects-modified`, `objects-removed` signals

Component access (`ECal.Component`):
- identify: `get_uid()`, `set_uid()`
- content: `get_summary()`, `set_summary()`, `get_descriptions()`, `set_descriptions()`
- timestamps: `get_created()`, `set_created()`, `get_last_modified()`, `set_last_modified()`, `get_dtstamp()`, `set_dtstamp()`
- categories/meta: `get_categories_list()`, `set_categories_list()`
- serialize: `get_as_string()`
- type: `get_vtype()` (expect `JOURNAL` for notes)

## 4) Conflict and operation flags

Enums from this runtime:
- `ECal.OperationFlags`:
  - `NONE`
  - `CONFLICT_KEEP_LOCAL`
  - `CONFLICT_FAIL`
  - `CONFLICT_USE_NEWER`
  - `CONFLICT_KEEP_SERVER`
  - `CONFLICT_WRITE_COPY`
  - `DISABLE_ITIP_MESSAGE`
- `ECal.ObjModType`:
  - `THIS`, `THIS_AND_PRIOR`, `THIS_AND_FUTURE`, `ALL`, `ONLY_THIS`

For memo notes (non-recurring journals), use `ObjModType.ONLY_THIS` (or `THIS`) consistently.

## 5) Recommended sticky-note mapping

One widget instance = one note.

Store in widget config:
- `memoUid` (server identity)
- visual state only: `x/y/size`, `color`, `fontSize`, editor preferences
- optional sync metadata: `lastKnownModified`, `etagLikeHash`

Store in EDS memo object:
- note title/content (`summary`/`description`)
- server-managed metadata (`created`, `last-modified`, backend identity)

## 6) Sync lifecycle design

### A. Startup/bootstrap
1. Open `SourceRegistry`.
2. Resolve memo list source:
   - explicit source UID from widget config if set
   - else `ref_default_memo_list()`
3. Connect `ECal.Client` with `MEMOS`.
4. If widget has `memoUid`, fetch via `get_object`/`get_objects_for_uid`.
5. If no `memoUid`, create new `VJOURNAL` with `create_object`.
6. Start `ClientView` with `NOTIFY_INITIAL` for live server changes.

### B. Local edit -> server write
1. User edits note.
2. Debounce and call `modify_object` with `OperationFlags.CONFLICT_USE_NEWER` (or `CONFLICT_FAIL` for strict mode).
3. On success, update widget sync metadata and UI state.
4. On conflict/failure, fetch latest server object and resolve:
   - keep local
   - keep server
   - duplicate local (`CONFLICT_WRITE_COPY`) if supported by backend

### C. Server change -> local widget update
1. `ClientView` emits `objects-modified` or `objects-removed`.
2. If changed object UID equals `memoUid`, update widget editor content.
3. If removed:
   - either mark widget as orphaned and offer recreate
   - or auto-create new memo and replace `memoUid`.

### D. Widget lifecycle
1. Widget created:
   - create memo and persist `memoUid`, or attach existing `memoUid`.
2. Widget deleted:
   - policy switch:
     - `deleteRemoteOnWidgetDelete = true`: remove server memo
     - `false`: keep server memo, only remove widget instance.

### E. Offline/retry strategy
1. Queue pending local changes when backend unavailable/auth needed.
2. Retry on reconnect/source status change.
3. Keep last synced snapshot to detect no-op writes and reduce traffic.

## 7) Suggested backend RPC for this project

Use existing backend protocol in `widgets/backEndApp.js`.

Minimal methods:
- `getSnapshot({uid})`
- `createNote({sourceUid, summary, description, color, language})`
- `updateNote({sourceUid, uid, summary, description, color, language, modSeq})`
- `deleteNote({sourceUid, uid})`
- `listNotes({sourceUid, query})` (for future list mode)
- `listMemoSources()`

Events:
- `noteChanged` `{uid, sourceUid, reason}`
- `noteRemoved` `{uid, sourceUid}`
- `sourceStatus` `{sourceUid, online, writable, authRequired}`

## 8) Practical feasibility in this repo

This is implementable with existing architecture:
- Backend process model already exists (`widgets/backEndApp.js`).
- Calendar backend already demonstrates EDS registry/client wiring (`widgets/calendarBackend.js`).
- Widget frontends already support backend request/event channels.

## 9) References

Official EDS docs:
- https://gnome.pages.gitlab.gnome.org/evolution-data-server/libedataserver/
- https://gnome.pages.gitlab.gnome.org/evolution-data-server/libedataserver/class.SourceRegistry.html
- https://gnome.pages.gitlab.gnome.org/evolution-data-server/libecal/
- https://gnome.pages.gitlab.gnome.org/evolution-data-server/libecal/class.Client.html

Protocol context:
- RFC 5545 iCalendar (`VJOURNAL`): https://www.rfc-editor.org/rfc/rfc5545

Project-local references:
- `widgets/calendarBackend.js`
- `widgets/backEndApp.js`
- `app/htmlWidgetHostWithBackend.js`
