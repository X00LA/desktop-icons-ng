import {DingClient} from './widgetHelper.js';

const STICKY_WIDGET_ID = 'sticky.note';

class StickyNoteWidget {
    constructor() {
        this.client = new DingClient({mode: 'widget'});
        this.config = {
            noteUid: null,
            fontSize: 32,
            language: 'auto',
        };

        this.editor = document.getElementById('editor');
        this.noteShell = document.getElementById('note-shell');
        this.deletedState = document.getElementById('deleted-state');
        this.newButton = document.getElementById('btn-new');
        this.closeButton = document.getElementById('btn-close');
        this.langSelect = document.getElementById('lang-select');
        this.toolbar = document.getElementById('toolbar');

        this._saveTimer = 0;
        this._isDeleted = false;
        this._isEditing = false;
        this._deleteInFlight = false;
        this._hostState = null;

        this._wireUi();
        this._wireClient();
        this._init().catch(e => this.client.error('Sticky init failed', e?.message ?? e));
    }

    async _init() {
        const cfg = await this.client.getConfig().catch(() => null);
        if (cfg && typeof cfg === 'object')
            this.config = {...this.config, ...cfg};

        this._applyConfig();

        const snapshot = await this.client.backendRequest('getSnapshot', {}).catch(() => null);
        if (snapshot)
            this._applySnapshot(snapshot);
    }

    _wireUi() {
        this.editor.addEventListener('focus', () => {
            this._setEditing(true);
            this.client.backendRequest('startEditing', {}).catch(() => {});
        });

        this.editor.addEventListener('blur', () => {
            this._setEditing(false);
            this._commit();
        });

        this.editor.addEventListener('input', () => {
            this._scheduleSave();
        });

        this.newButton.addEventListener('click', event => {
            event.preventDefault();
            this._postHostMessage('createWidget', {widgetId: STICKY_WIDGET_ID});
        });

        this.closeButton.addEventListener('click', event => {
            event.preventDefault();
            this._deleteWidgetAndNote();
        });

        this.toolbar.addEventListener('mousedown', event => {
            // Keep focus in the editor while using toolbar buttons.
            event.preventDefault();
        });

        this.toolbar.addEventListener('click', event => {
            const action = event.target?.closest?.('[data-action]')?.dataset?.action;
            if (!action)
                return;

            this.editor.focus();
            switch (action) {
            case 'font-down':
                this._setFontSize(this.config.fontSize - 2);
                break;
            case 'font-up':
                this._setFontSize(this.config.fontSize + 2);
                break;
            case 'bold':
                document.execCommand('bold');
                break;
            case 'italic':
                document.execCommand('italic');
                break;
            case 'underline':
                document.execCommand('underline');
                break;
            case 'strike':
                document.execCommand('strikeThrough');
                break;
            default:
                return;
            }

            this._scheduleSave();
        });

        this.langSelect.addEventListener('change', () => {
            this.config.language = this.langSelect.value;
            this.editor.setAttribute('lang', this._resolveLanguage());
            this._saveConfig();
        });
    }

    _wireClient() {
        this.client.onBackendEvent((name, payload) => {
            if (name === 'created') {
                if (payload?.noteUid && payload.noteUid !== this.config.noteUid) {
                    this.config.noteUid = payload.noteUid;
                    this._saveConfig();
                }
                return;
            }

            if (name === 'update') {
                this._applySnapshot(payload);
                return;
            }

            if (name === 'deleted') {
                this._setDeleted(true, !!payload?.staleUid);
            }
        });

        this.client.onHostState(state => {
            this._hostState = state || null;
            this.noteShell.classList.toggle('widget-selected', !!state?.selected);
            if (state?.locale && this.config.language === 'auto')
                this.editor.setAttribute('lang', state.locale);
        });

        this.client.onConfigChanged?.(cfg => {
            if (!cfg || typeof cfg !== 'object')
                return;

            this.config = {...this.config, ...cfg};
            this._applyConfig();
        });
    }

    _applySnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== 'object')
            return;

        if (snapshot.uid && snapshot.uid !== this.config.noteUid) {
            this.config.noteUid = snapshot.uid;
            this._saveConfig();
        }

        const deleted = !!snapshot.deleted;
        this._setDeleted(deleted, !!snapshot.staleUid);

        if (!deleted && typeof snapshot.text === 'string') {
            if (this.editor.innerText !== snapshot.text)
                this.editor.innerText = snapshot.text;
        }
    }

    _scheduleSave() {
        if (this._isDeleted)
            return;

        if (this._saveTimer)
            clearTimeout(this._saveTimer);

        this._saveTimer = setTimeout(() => {
            this._saveTimer = 0;
            this._commit();
        }, 350);
    }

    _commit() {
        if (this._isDeleted)
            return;

        const text = this.editor.innerText ?? '';
        this.client.backendRequest('commitNote', {text})
            .catch(() => {});
    }

    _deleteWidgetAndNote() {
        if (this._deleteInFlight)
            return;

        this._deleteInFlight = true;
        this.client.backendRequest('deleteNote', {})
            .catch(() => {})
            .finally(() => {
                this._postHostMessage('removeWidget');
                this._deleteInFlight = false;
            });
    }

    _setFontSize(size, save = true) {
        const clamped = Math.max(14, Math.min(72, Number(size) || 32));
        this.config.fontSize = clamped;
        this.editor.style.fontSize = `${clamped}px`;
        if (save)
            this._saveConfig();
    }

    _applyConfig() {
        this._setFontSize(this.config.fontSize, false);

        const language = this.config.language || 'auto';
        if ([...this.langSelect.options].some(o => o.value === language))
            this.langSelect.value = language;
        else
            this.langSelect.value = 'auto';

        this.editor.setAttribute('lang', this._resolveLanguage());
    }

    _resolveLanguage() {
        if (this.config.language && this.config.language !== 'auto')
            return this.config.language;

        return this._hostState?.locale || navigator.language || 'en-US';
    }

    _setDeleted(deleted, staleUid) {
        this._isDeleted = !!deleted;
        this._setEditing(false);
        this.noteShell.classList.toggle('note-deleted', this._isDeleted);
        this.deletedState.hidden = !this._isDeleted;

        if (this._isDeleted) {
            if (staleUid)
                this.deletedState.querySelector('.deleted-body').textContent = 'The linked note does not exist anymore. Delete this widget and create a new sticky note.';
            else
                this.deletedState.querySelector('.deleted-body').textContent = 'This note was deleted. Delete this widget and create a new sticky note.';
        }
    }

    _saveConfig() {
        this.client.patchConfig({
            noteUid: this.config.noteUid,
            fontSize: this.config.fontSize,
            language: this.config.language,
        }).catch(() => {});
    }

    _setEditing(editing) {
        this._isEditing = !!editing && !this._isDeleted;
        this.noteShell.classList.toggle('note-editing', this._isEditing);
    }

    _postHostMessage(type, extra = {}) {
        const api = window?.ding;
        if (!api || typeof api.post !== 'function')
            return;

        const instanceId =
            typeof api.getInstanceId === 'function' ? api.getInstanceId() : api.instanceId;

        try {
            api.post({
                type,
                instanceId,
                ...extra,
            });
        } catch (e) {
            this.client.warn('Host message failed', type, e?.message ?? e);
        }
    }
}

window.addEventListener('DOMContentLoaded', () => {
    new StickyNoteWidget();
});
