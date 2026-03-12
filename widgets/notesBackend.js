/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Gtk4 Port Copyright (C) 2022 - 2026 Sundeep Mediratta (smedius@gmail.com)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import EDataServer from 'gi://EDataServer';
import ECal from 'gi://ECal';
import ICalGLib from 'gi://ICalGLib';

import {BackendApp, runBackend} from './backEndApp.js';

const MEMO_EXTENSION = EDataServer.SOURCE_EXTENSION_MEMO_LIST;
const VIEW_QUERY = '#t';

export const NotesBackend = GObject.registerClass(
class NotesBackend extends BackendApp {
    constructor(params) {
        super(params);

        this._registry = null;
        this._source = null;
        this._client = null;
        this._view = null;
        this._viewSignalIds = [];

        this._noteUid = null;
        this._lastSnapshot = null;

        this._editing = false;
        this._deleted = false;
        this._externalChangePending = false;

        this._debugEnabled = this._parseBoolEnv('DING_NOTES_BACKEND_DEBUG');

        // Public RPC API (request/response):
        // - getSnapshot() -> Snapshot
        // - startEditing() -> {ok:boolean}
        // - commitNote({text:string}) ->
        //     {ok:true, changed:true} on write
        //     {ok:true, changed:false, externalApplied:boolean} on no-op
        //     {ok:false, deleted:true} when note no longer exists
        // - deleteNote() ->
        //     {ok:true} on delete
        //     {ok:false, deleted:true} when already deleted
        //
        // Events emitted by this backend:
        // - created: {noteUid:string}
        // - update: Snapshot
        // - deleted: {noteUid:string, staleUid?:boolean}
        //
        // Snapshot shape:
        // {
        //   uid: string|null,
        //   summary: string,      // first line
        //   body: string,         // remaining text
        //   text: string,         // summary + "\n" + body
        //   modifiedUnix: number, // seconds since epoch
        //   deleted: boolean,
        //   staleUid: boolean     // configured UID missing in backend
        // }
        this.registerMethod('getSnapshot', () => this._snapshotForFrontend());

        this.registerMethod('startEditing', () => {
            this._editing = !this._deleted;
            return {ok: !this._deleted};
        });

        this.registerMethod('commitNote', payload => {
            const text = typeof payload?.text === 'string' ? payload.text : '';
            return this._commitNote(text);
        });

        this.registerMethod('deleteNote', () => {
            return this._deleteNote();
        });
    }

    _parseBoolEnv(name) {
        const raw = GLib.getenv(name);
        if (!raw)
            return false;

        const value = String(raw).trim().toLowerCase();
        return ['1', 'true', 'yes', 'on'].includes(value);
    }

    _dbg(...args) {
        if (!this._debugEnabled)
            return;

        this.debug('[NotesBackend]', ...args);
    }

    onHello(ctx) {
        try {
            const configuredNoteUid = ctx?.config?.noteUid;
            this._noteUid =
                typeof configuredNoteUid === 'string' && configuredNoteUid.length > 0
                    ? configuredNoteUid
                    : null;

            this._dbg('hello instance=', ctx?.instanceId ?? '<none>',
                'configured noteUid=', this._noteUid ?? '<none>');

            this._initRegistry();
            this._resolveDefaultMemoSource();
            this._connectClient();

            if (this._noteUid) {
                try {
                    this._loadNote();
                    this._startView();

                    this._dbg('loaded existing note uid=', this._noteUid);
                } catch (e) {
                    this.warn(
                        'Configured note UID could not be loaded; marking stale:',
                        this._noteUid,
                        e?.message ?? e
                    );
                    this._setDeletedSnapshot(this._noteUid, true);
                    this.sendEvent('deleted', {
                        noteUid: this._noteUid,
                        staleUid: true,
                    });
                    this._dbg('stale note uid marked deleted uid=', this._noteUid);
                }
            } else {
                this._createNote();
                this._startView();

                this._dbg('created new note uid=', this._noteUid);
            }
        } catch (e) {
            this.error('Failed to initialize notes backend:', e?.message ?? e);
            return;
        }

        this._emitUpdateSnapshot();
        this._dbg('startup complete uid=', this._noteUid ?? '<none>',
            'deleted=', this._deleted);
    }

    onShutdown() {
        this.log('NotesBackend shutdown');
        this._teardownView();
    }

    _teardownView() {
        if (!this._view)
            return;

        for (const signalId of this._viewSignalIds) {
            try {
                this._view.disconnect(signalId);
            } catch (e) {
                this.warn('Failed to disconnect notes view signal:',
                    e?.message ?? e);
            }
        }

        this._viewSignalIds = [];

        try {
            this._view.stop();
        } catch (e) {
            this.warn('Failed to stop notes view:', e?.message ?? e);
        }
    }

    _initRegistry() {
        if (this._registry)
            return;

        this._registry = EDataServer.SourceRegistry.new_sync(null);
    }

    _resolveDefaultMemoSource() {
        if (this._source)
            return;

        this._source = this._registry.ref_default_memo_list();

        if (!this._source)
            throw new Error('No default memo source available');

        if (!this._source.has_extension(MEMO_EXTENSION))
            throw new Error('Default memo source does not expose memo extension');

        this._dbg('default memo source uid=', this._source.get_uid?.() ?? '<none>',
            'name=', this._source.get_display_name?.() ?? '<none>');
    }

    _connectClient() {
        if (this._client)
            return;

        const waitForConnectedSeconds = 1;
        this._client = ECal.Client.connect_sync(
            this._source,
            ECal.ClientSourceType.MEMOS,
            waitForConnectedSeconds,
            null
        );

        this._dbg('memo client connected sourceType=', this._client.get_source_type?.());
    }

    _loadNote() {
        if (!this._noteUid)
            throw new Error('Cannot load note without UID');

        const [, icomp] = this._client.get_object_sync(this._noteUid, null, null);
        if (!icomp)
            throw new Error(`Note not found: ${this._noteUid}`);

        this._deleted = false;
        this._lastSnapshot = this._snapshotFromComponent(icomp);
        this._dbg('note loaded uid=', this._noteUid,
            'modifiedUnix=', this._lastSnapshot?.modifiedUnix ?? 0);
    }

    _createNote() {
        const icomp = ICalGLib.Component.new_vjournal();
        const uid = GLib.uuid_string_random();

        icomp.set_uid(uid);
        icomp.set_summary('');
        icomp.set_description('');

        try {
            const now = GLib.DateTime.new_now_utc();
            const stamp = ICalGLib.Time.new_from_timet_with_zone(
                now.to_unix(),
                false,
                null
            );
            icomp.set_dtstamp(stamp);
        } catch (e) {
            this.warn('Failed to set DTSTAMP on new note:', e?.message ?? e);
        }

        const result = this._client.create_object_sync(
            icomp,
            ECal.OperationFlags.NONE,
            null
        );

        if (Array.isArray(result))
            this._noteUid = result[1] ?? uid;
        else if (typeof result === 'string' && result.length > 0)
            this._noteUid = result;
        else
            this._noteUid = uid;

        this._loadNote();
        this.sendEvent('created', {noteUid: this._noteUid});
        this._dbg('note created uid=', this._noteUid);
    }

    _startView() {
        if (this._view)
            return;

        try {
            const [, view] = this._client.get_view_sync(VIEW_QUERY, null);
            this._view = view;
        } catch (e) {
            this.warn('Notes view query rejected:', VIEW_QUERY, e?.message ?? e);
        }

        if (!this._view) {
            this.warn('Failed to create memo client view');
            return;
        }

        try {
            this._view.set_flags(ECal.ClientViewFlags.NONE);
        } catch (e) {
            this.warn('Failed to set notes view flags:', e?.message ?? e);
        }

        try {
            this._view.set_fields_of_interest([
                'UID',
                'SUMMARY',
                'DESCRIPTION',
                'DTSTAMP',
            ]);
        } catch (e) {
            this.warn('Failed to set notes view fields of interest:', e?.message ?? e);
        }

        this._viewSignalIds.push(this._view.connect(
            'objects-added',
            (_view, objects) => this._onObjectsAddedOrModified(objects)
        ));

        this._viewSignalIds.push(this._view.connect(
            'objects-modified',
            (_view, objects) => this._onObjectsAddedOrModified(objects)
        ));

        this._viewSignalIds.push(this._view.connect(
            'objects-removed',
            (_view, ids) => this._onObjectsRemoved(ids)
        ));

        this._viewSignalIds.push(this._view.connect('complete', (_view, error) => {
            if (error) {
                this.warn('Notes view reported completion with error:',
                    error.message ?? error);
            }
        }));

        this._view.start();
        this._dbg('client view started query=', VIEW_QUERY);
    }

    _onObjectsAddedOrModified(objects) {
        if (this._deleted || !this._noteUid)
            return;

        for (const icomp of objects ?? []) {
            let uid = null;

            try {
                uid = icomp.get_uid?.() ?? null;
            } catch {}

            if (uid !== this._noteUid)
                continue;

            if (this._editing) {
                this._externalChangePending = true;
                this._dbg('external change deferred while editing uid=', uid);
                return;
            }

            this._lastSnapshot = this._snapshotFromComponent(icomp);
            this._emitUpdateSnapshot();
            this._dbg('external update applied uid=', uid);
            return;
        }
    }

    _onObjectsRemoved(ids) {
        if (this._deleted || !this._noteUid)
            return;

        for (const cid of ids ?? []) {
            let uid = null;

            try {
                uid = cid.get_uid?.() ?? null;
            } catch {}

            if (uid !== this._noteUid)
                continue;

            this._setDeletedSnapshot(this._noteUid);
            this.sendEvent('deleted', {noteUid: this._noteUid});
            this._emitUpdateSnapshot();
            this._dbg('external delete observed uid=', uid);
            return;
        }
    }

    _snapshotFromComponent(icomp) {
        const summary = (icomp.get_summary?.() ?? '').replace(/\r/g, '');
        const body = (icomp.get_description?.() ?? '').replace(/\r/g, '');
        const text = body ? `${summary}\n${body}` : summary;

        let modifiedUnix = 0;
        try {
            const stamp = icomp.get_dtstamp?.();
            modifiedUnix = stamp?.as_timet?.() ?? 0;
        } catch {}

        return {
            uid: icomp.get_uid?.() ?? this._noteUid ?? null,
            summary,
            body,
            text,
            modifiedUnix,
            deleted: false,
            staleUid: false,
        };
    }

    _setDeletedSnapshot(uid, staleUid = false) {
        this._deleted = true;
        this._editing = false;
        this._externalChangePending = false;
        this._lastSnapshot = {
            uid: uid ?? this._noteUid ?? null,
            summary: '',
            body: '',
            text: '',
            modifiedUnix: 0,
            deleted: true,
            staleUid: !!staleUid,
        };
    }

    _snapshotForFrontend() {
        // Always return a complete snapshot object for frontend rendering.
        return this._lastSnapshot
            ? {...this._lastSnapshot}
            : {
                uid: this._noteUid ?? null,
                summary: '',
                body: '',
                text: '',
                modifiedUnix: 0,
                deleted: false,
                staleUid: false,
            };
    }

    _emitUpdateSnapshot() {
        this.sendEvent('update', this._snapshotForFrontend());
    }

    _splitMarkdownText(text) {
        const normalized = String(text ?? '')
            .replace(/\r/g, '')
            .replace(/^\n+/, '')
            .replace(/[ \t]+$/gm, '')
            .replace(/\s+$/, '');

        if (!normalized)
            return {summary: '', body: '', text: ''};

        const lines = normalized.split('\n');
        const summary = lines.shift() ?? '';
        const body = lines.join('\n');

        return {
            summary,
            body,
            text: body ? `${summary}\n${body}` : summary,
        };
    }

    _commitNote(text) {
        if (this._deleted)
            return {ok: false, deleted: true};

        if (!this._noteUid)
            throw new Error('Cannot commit note without UID');

        const next = this._splitMarkdownText(text);
        const prev = this._lastSnapshot ?? {summary: '', body: '', text: ''};

        this._editing = false;
        this._dbg('commit requested uid=', this._noteUid,
            'incomingLength=', String(text ?? '').length);

        if (next.summary === prev.summary && next.body === prev.body) {
            if (this._externalChangePending) {
                this._dbg('commit no-op with deferred external change uid=', this._noteUid);
                const [, latest] =
                    this._client.get_object_sync(this._noteUid, null, null);

                if (!latest) {
                    this._setDeletedSnapshot(this._noteUid);
                    this.sendEvent('deleted', {noteUid: this._noteUid});
                    this._emitUpdateSnapshot();
                    return {ok: false, deleted: true};
                }

                this._lastSnapshot = this._snapshotFromComponent(latest);
                this._externalChangePending = false;
                this._emitUpdateSnapshot();
                this._dbg('deferred external change applied uid=', this._noteUid);
                return {ok: true, changed: false, externalApplied: true};
            }

            this._externalChangePending = false;
            this._dbg('commit skipped (no content change) uid=', this._noteUid);
            return {ok: true, changed: false, externalApplied: false};
        }

        const [, icomp] = this._client.get_object_sync(this._noteUid, null, null);
        if (!icomp) {
            this._setDeletedSnapshot(this._noteUid);
            this.sendEvent('deleted', {noteUid: this._noteUid});
            this._emitUpdateSnapshot();
            return {ok: false, deleted: true};
        }

        icomp.set_summary(next.summary);
        icomp.set_description(next.body);

        try {
            const now = GLib.DateTime.new_now_utc();
            const stamp = ICalGLib.Time.new_from_timet_with_zone(
                now.to_unix(),
                false,
                null
            );
            icomp.set_dtstamp(stamp);
        } catch (e) {
            this.warn('Failed to update DTSTAMP on commit:', e?.message ?? e);
        }

        this._client.modify_object_sync(
            icomp,
            ECal.ObjModType.ALL,
            ECal.OperationFlags.NONE,
            null
        );

        this._lastSnapshot = this._snapshotFromComponent(icomp);
        this._externalChangePending = false;
        this._emitUpdateSnapshot();
        this._dbg('commit applied uid=', this._noteUid,
            'modifiedUnix=', this._lastSnapshot?.modifiedUnix ?? 0);

        return {ok: true, changed: true};
    }

    _deleteNote() {
        if (this._deleted)
            return {ok: false, deleted: true};

        if (!this._noteUid)
            throw new Error('Cannot delete note without UID');

        this._client.remove_object_sync(
            this._noteUid,
            null,
            ECal.ObjModType.ALL,
            ECal.OperationFlags.NONE,
            null
        );

        this._setDeletedSnapshot(this._noteUid);
        this.sendEvent('deleted', {noteUid: this._noteUid});
        this._emitUpdateSnapshot();
        this._dbg('delete applied uid=', this._noteUid);

        return {ok: true};
    }
});

runBackend(NotesBackend);
