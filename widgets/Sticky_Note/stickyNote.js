/* eslint-disable no-restricted-globals */
/* eslint-disable no-undef */
import {DingClient} from './widgetHelper.js';

const STICKY_WIDGET_ID = 'sticky.note';
const COLOR_THEMES = {
    yellow: {paper: '#efe6b4', top: '#f0e28a'},
    pink: {paper: '#f0d6df', top: '#ebb7cc'},
    mint: {paper: '#d9eddc', top: '#bde4c3'},
    blue: {paper: '#d7e7f4', top: '#b8d4ed'},
    peach: {paper: '#f5dfcf', top: '#edc4a5'},
    lavender: {paper: '#e4dcf2', top: '#cdc0e9'},
};

class StickyNoteWidget {
    constructor() {
        this.client = new DingClient({mode: 'widget'});
        this.config = {
            noteUid: null,
            fontSize: 14,
            fontFamily: 'Noto Sans, sans-serif',
            noteColor: 'yellow',
        };

        this.editor = document.getElementById('editor');
        this.noteShell = document.getElementById('note-shell');
        this.title = this.noteShell.querySelector('.title');
        this.deletedState = document.getElementById('deleted-state');
        this.newButton = document.getElementById('btn-new');
        this.colorButtons = Array.from(this.noteShell.querySelectorAll('[data-color]'));
        this.closeButton = document.getElementById('btn-close');
        this.fontSelect = document.getElementById('font-select');
        this.toolbar = document.getElementById('toolbar');

        this._saveTimer = 0;
        this._isDeleted = false;
        this._isEditing = false;
        this._deleteInFlight = false;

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
        else
            this._updateHeaderFromText(this.editor.innerText ?? '');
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
            this._updateHeaderFromText(this.editor.innerText ?? '');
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

        this.noteShell.addEventListener('click', event => {
            const color = event.target?.closest?.('[data-color]')?.dataset?.color;
            if (!color)
                return;

            this.config.noteColor = color;
            this._applyColorTheme();
            this._saveConfig();
        });

        this.toolbar.addEventListener('mousedown', event => {
            // Keep focus in editor for formatting buttons, but allow native
            // controls (font select) to open normally.
            if (event.target?.closest?.('select'))
                return;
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
            case 'align-left':
                document.execCommand('justifyLeft');
                break;
            case 'align-center':
                document.execCommand('justifyCenter');
                break;
            case 'align-right':
                document.execCommand('justifyRight');
                break;
            case 'list-ul':
                document.execCommand('insertUnorderedList');
                break;
            case 'list-ol':
                document.execCommand('insertOrderedList');
                break;
            default:
                return;
            }

            this._scheduleSave();
        });

        this.fontSelect.addEventListener('change', () => {
            this.config.fontFamily = this.fontSelect.value;
            this._applyFontFamily();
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

            if (name === 'deleted')
                this._setDeleted(true, !!payload?.staleUid);
        });

        this.client.onHostState(state => {
            this.noteShell.classList.toggle('widget-selected', !!state?.selected);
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
            const markdown = this._normalizeMarkdown(snapshot.text);
            const plainText = this._markdownToPlainText(markdown);
            this._updateHeaderFromText(plainText);
            if (document.activeElement === this.editor)
                return;

            if (this._normalizeMarkdown(this._editorToMarkdown()) !== markdown)
                this.editor.innerHTML = this._markdownToHtml(markdown);
        } else if (deleted) {
            this._updateHeaderFromText('');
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

        const text = this._normalizeMarkdown(this._editorToMarkdown());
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
        const clamped = Math.max(14, Math.min(72, Number(size) || 14));
        this.config.fontSize = clamped;
        this.editor.style.fontSize = `${clamped}px`;
        if (save)
            this._saveConfig();
    }

    _applyConfig() {
        this._setFontSize(this.config.fontSize, false);
        this._applyFontFamily();
        this._applyColorTheme();
    }

    _setDeleted(deleted, staleUid) {
        this._isDeleted = !!deleted;
        this._setEditing(false);
        this.noteShell.classList.toggle('note-deleted', this._isDeleted);
        this.deletedState.hidden = !this._isDeleted;
        if (this._isDeleted)
            this._updateHeaderFromText('');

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
            fontFamily: this.config.fontFamily,
            noteColor: this.config.noteColor,
        }).catch(() => {});
    }

    _applyFontFamily() {
        const fallback = 'Noto Sans, sans-serif';
        const configured = this.config.fontFamily || fallback;
        const selected = [...this.fontSelect.options]
            .some(option => option.value === configured)
            ? configured
            : fallback;

        this.fontSelect.value = selected;
        this.config.fontFamily = selected;
        this.editor.style.fontFamily = this._toCssFontStack(selected);
    }

    _applyColorTheme() {
        const key = Object.prototype.hasOwnProperty.call(
            COLOR_THEMES,
            this.config.noteColor
        )
            ? this.config.noteColor
            : 'yellow';
        const theme = COLOR_THEMES[key];

        this.config.noteColor = key;
        this.noteShell.style.setProperty('--paper', theme.paper);
        this.noteShell.style.setProperty('--paper-top', theme.top);
        for (const button of this.colorButtons)
            button.classList.toggle('is-active', button.dataset?.color === key);
    }

    _toCssFontStack(stack) {
        return String(stack ?? '')
            .split(',')
            .map(part => part.trim())
            .filter(Boolean)
            .map(name => {
                if (name.includes('"') || name.startsWith("'"))
                    return name;
                if (/^[a-z-]+$/i.test(name))
                    return name;
                return `"${name}"`;
            })
            .join(', ');
    }

    _updateHeaderFromText(text) {
        if (!this.title)
            return;

        const normalized = String(text ?? '').replace(/\r/g, '');
        const firstLine = normalized
            .split('\n')
            .map(line => line.trim())
            .find(line => line.length > 0) ?? '';

        this.title.textContent = firstLine || 'Sticky Note';
    }

    _normalizeMarkdown(value) {
        return String(value ?? '')
            .replace(/\r/g, '')
            .trimEnd();
    }

    _markdownToPlainText(markdown) {
        const probe = document.createElement('div');
        probe.innerHTML = this._markdownToHtml(markdown);
        return probe.innerText ?? probe.textContent ?? '';
    }

    _editorToMarkdown() {
        const blocks = [];
        const children = Array.from(this.editor.childNodes);
        let paragraphLines = [];

        const flushParagraph = () => {
            if (paragraphLines.length === 0)
                return;
            blocks.push(paragraphLines.join('\n'));
            paragraphLines = [];
        };

        for (const node of children) {
            if (node.nodeType === Node.ELEMENT_NODE) {
                const tag = node.tagName.toLowerCase();
                if (tag === 'ul' || tag === 'ol') {
                    flushParagraph();
                    blocks.push(this._listElementToMarkdown(node, tag === 'ol'));
                    continue;
                }

                if (tag === 'div' || tag === 'p') {
                    const align = (node.style?.textAlign ?? '').trim().toLowerCase();
                    const line = this._inlineNodesToMarkdown(Array.from(node.childNodes)).trim();
                    if (!line) {
                        paragraphLines.push('');
                    } else if (align === 'left' || align === 'center' || align === 'right') {
                        paragraphLines.push(`<div align="${align}">${line}</div>`);
                    } else {
                        paragraphLines.push(line);
                    }
                    continue;
                }

                if (tag === 'br') {
                    paragraphLines.push('');
                    continue;
                }
            }

            const line = this._inlineNodesToMarkdown([node]).trim();
            if (line || paragraphLines.length > 0)
                paragraphLines.push(line);
        }

        flushParagraph();
        return this._normalizeMarkdown(blocks.join('\n\n'));
    }

    _listElementToMarkdown(listElement, ordered) {
        const lines = [];
        const items = Array.from(listElement.children).filter(node => node.tagName?.toLowerCase() === 'li');
        for (let index = 0; index < items.length; index++) {
            const marker = ordered ? `${index + 1}. ` : '- ';
            const text = this._inlineNodesToMarkdown(Array.from(items[index].childNodes)).trim();
            lines.push(`${marker}${text}`.trimEnd());
        }
        return lines.join('\n');
    }

    _inlineNodesToMarkdown(nodes) {
        return nodes.map(node => this._inlineNodeToMarkdown(node)).join('');
    }

    _inlineNodeToMarkdown(node) {
        if (node.nodeType === Node.TEXT_NODE)
            return node.nodeValue ?? '';
        if (node.nodeType !== Node.ELEMENT_NODE)
            return '';

        const tag = node.tagName.toLowerCase();
        const inner = this._inlineNodesToMarkdown(Array.from(node.childNodes));
        switch (tag) {
        case 'br':
            return '\n';
        case 'strong':
        case 'b':
            return `**${inner}**`;
        case 'em':
        case 'i':
            return `*${inner}*`;
        case 's':
        case 'strike':
        case 'del':
            return `~~${inner}~~`;
        case 'u':
            return `<u>${inner}</u>`;
        default:
            return inner;
        }
    }

    _markdownToHtml(markdown) {
        const source = this._normalizeMarkdown(markdown);
        if (!source)
            return '';

        const lines = source.split('\n');
        const chunks = [];
        let paragraph = [];
        let listType = null;

        const flushParagraph = () => {
            if (paragraph.length === 0)
                return;
            chunks.push(`<p>${paragraph.map(line => this._renderInlineMarkdown(line)).join('<br>')}</p>`);
            paragraph = [];
        };

        const closeList = () => {
            if (!listType)
                return;
            chunks.push(`</${listType}>`);
            listType = null;
        };

        for (const rawLine of lines) {
            const line = rawLine ?? '';
            const ulMatch = line.match(/^\s*-\s+(.*)$/);
            const olMatch = line.match(/^\s*(\d+)\.\s+(.*)$/);
            const alignMatch = line.match(/^\s*<div align="(left|center|right)">(.*)<\/div>\s*$/i);

            if (ulMatch || olMatch) {
                flushParagraph();
                const nextListType = ulMatch ? 'ul' : 'ol';
                if (listType && listType !== nextListType)
                    closeList();
                if (!listType) {
                    listType = nextListType;
                    chunks.push(`<${listType}>`);
                }
                const itemText = ulMatch ? ulMatch[1] : olMatch[2];
                chunks.push(`<li>${this._renderInlineMarkdown(itemText)}</li>`);
                continue;
            }

            closeList();

            if (!line.trim()) {
                flushParagraph();
                continue;
            }

            if (alignMatch) {
                flushParagraph();
                const align = alignMatch[1].toLowerCase();
                chunks.push(`<div style="text-align:${align};">${this._renderInlineMarkdown(alignMatch[2])}</div>`);
                continue;
            }

            paragraph.push(line);
        }

        closeList();
        flushParagraph();
        return chunks.join('');
    }

    _renderInlineMarkdown(text) {
        let html = this._escapeHtml(String(text ?? ''));
        html = html
            .replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<u>$1</u>')
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/~~([^~]+)~~/g, '<s>$1</s>')
            .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
        return html;
    }

    _escapeHtml(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;');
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
