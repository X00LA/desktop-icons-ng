import {DingClient} from './widgetHelper.js';

const STICKY_WIDGET_ID = 'sticky.note';
const DEFAULT_FONT = 'Noto Sans, sans-serif';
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
            contentHtml: '',
            fontSize: 14,
            fontFamily: DEFAULT_FONT,
            noteColor: 'yellow',
        };

        this.editor = document.getElementById('editor');
        this.noteShell = document.getElementById('note-shell');
        this.title = this.noteShell.querySelector('.title');
        this.newButton = document.getElementById('btn-new');
        this.colorButtons = Array.from(this.noteShell.querySelectorAll('[data-color]'));
        this.closeButton = document.getElementById('btn-close');
        this.fontSelect = document.getElementById('font-select');
        this.toolbars = Array.from(this.noteShell.querySelectorAll('.note-toolbar'));

        this._isEditing = false;
        this._ignoreConfigUpdate = false;

        this._wireUi();
        this._wireClient();
        this._init().catch(error => this.client.error('Sticky init failed', error?.message ?? error));
    }

    async _init() {
        const config = await this.client.getConfig().catch(() => null);
        if (config && typeof config === 'object')
            this.config = {...this.config, ...config};

        this._applyConfig({applyContent: true});
    }

    _wireUi() {
        this.editor.addEventListener('focus', () => {
            this._setEditing(true);
        });

        this.editor.addEventListener('blur', () => {
            this._setEditing(false);
            this._commit();
        });

        this.editor.addEventListener('input', () => {
            this._updateHeaderFromEditor();
        });

        this.editor.addEventListener('click', event => {
            const item = event.target?.closest?.('ul.checklist > li');
            if (!item)
                return;

            const rect = item.getBoundingClientRect();
            if ((event.clientX - rect.left) > 22)
                return;

            event.preventDefault();
            item.classList.toggle('checked');
            this._commit();
        });

        this.newButton.addEventListener('click', event => {
            event.preventDefault();
            this._postHostMessage('createWidget', {widgetId: STICKY_WIDGET_ID});
        });

        this.closeButton.addEventListener('click', event => {
            event.preventDefault();
            this._postHostMessage('removeWidget');
        });

        this.noteShell.addEventListener('click', event => {
            const color = event.target?.closest?.('[data-color]')?.dataset?.color;
            if (!color)
                return;

            this.config.noteColor = color;
            this._applyColorTheme();
            this._saveConfig();
        });

        for (const toolbar of this.toolbars) {
            toolbar.addEventListener('mousedown', event => {
                if (event.target?.closest?.('select'))
                    return;
                event.preventDefault();
            });

            toolbar.addEventListener('click', event => {
                const action = event.target?.closest?.('[data-action]')?.dataset?.action;
                if (!action)
                    return;

                this._runToolbarAction(action);
            });
        }

        this.fontSelect.addEventListener('change', () => {
            this.config.fontFamily = this.fontSelect.value;
            this._applyFontFamily();
            this._saveConfig();
        });
    }

    _wireClient() {
        this.client.onHostState(state => {
            this.noteShell.classList.toggle('widget-selected', !!state?.selected);
        });

        this.client.onConfigChanged?.(config => {
            if (!config || typeof config !== 'object')
                return;

            this.config = {...this.config, ...config};
            this._applyConfig({applyContent: !this._isEditing});
        });
    }

    _commit() {
        this.config.contentHtml = this.editor.innerHTML ?? '';
        this._saveConfig();
    }

    _runToolbarAction(action) {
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
            this._clearChecklistOnSelection();
            break;
        case 'list-ol':
            document.execCommand('insertOrderedList');
            this._clearChecklistOnSelection();
            break;
        case 'heading-1':
            this._formatBlock('h1');
            break;
        case 'heading-2':
            this._formatBlock('h2');
            break;
        case 'heading-3':
            this._formatBlock('h3');
            break;
        case 'blockquote':
            this._formatBlock('blockquote');
            break;
        case 'link':
            this._insertLink();
            break;
        case 'checklist':
            this._toggleChecklist();
            break;
        case 'clear-format':
            this._clearFormatting();
            break;
        default:
            return;
        }

        this._updateHeaderFromEditor();
    }

    _saveConfig() {
        const header = this._updateHeaderFromEditor();
        this._ignoreConfigUpdate = true;
        this.client.patchConfig({
            contentHtml: this.config.contentHtml,
            fontSize: this.config.fontSize,
            fontFamily: this.config.fontFamily,
            noteColor: this.config.noteColor,
            noteTitle: header,
        }).catch(() => {}).finally(() => {
            this._ignoreConfigUpdate = false;
        });
    }

    _applyConfig({applyContent = false} = {}) {
        this._setFontSize(this.config.fontSize, false);
        this._applyFontFamily();
        this._applyColorTheme();

        if (applyContent && !this._ignoreConfigUpdate)
            this._applyStoredContent();
        else
            this._updateHeaderFromEditor();
    }

    _applyStoredContent() {
        const contentHtml = typeof this.config.contentHtml === 'string' ? this.config.contentHtml : '';
        if (this.editor.innerHTML !== contentHtml)
            this.editor.innerHTML = contentHtml;
        this._updateHeaderFromEditor();
    }

    _setFontSize(size, save = true) {
        const clamped = Math.max(14, Math.min(72, Number(size) || 14));
        this.config.fontSize = clamped;
        this.editor.style.fontSize = `${clamped}px`;
        if (save)
            this._saveConfig();
    }

    _applyFontFamily() {
        const configured = this.config.fontFamily || DEFAULT_FONT;
        const selected = [...this.fontSelect.options].some(option => option.value === configured)
            ? configured
            : DEFAULT_FONT;

        this.config.fontFamily = selected;
        this.fontSelect.value = selected;
        this.editor.style.fontFamily = this._toCssFontStack(selected);
    }

    _applyColorTheme() {
        const key = Object.prototype.hasOwnProperty.call(COLOR_THEMES, this.config.noteColor)
            ? this.config.noteColor
            : 'yellow';
        const theme = COLOR_THEMES[key];

        this.config.noteColor = key;
        this.noteShell.style.setProperty('--paper', theme.paper);
        this.noteShell.style.setProperty('--paper-top', theme.top);
        for (const button of this.colorButtons)
            button.classList.toggle('is-active', button.dataset?.color === key);
    }

    _updateHeaderFromEditor() {
        return this._updateHeaderFromText(this.editor.innerText ?? '');
    }

    _updateHeaderFromText(text) {
        const normalized = String(text ?? '').replace(/\r/g, '');
        const firstLine = normalized
            .split('\n')
            .map(line => this._sanitizeHeaderLine(line))
            .find(line => line.length > 0) ?? '';

        this.title.textContent = firstLine || 'Sticky Note';
        return firstLine;
    }

    _sanitizeHeaderLine(line) {
        return String(line ?? '')
            .replace(/^\s*[•\-*+]\s+/, '')
            .replace(/^\s*\d+\.\s+/, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    _formatBlock(tagName) {
        document.execCommand('formatBlock', false, tagName);
    }

    _insertLink() {
        const selection = window.getSelection();
        const selectedText = selection?.toString()?.trim() ?? '';
        const currentHref = selection?.anchorNode?.parentElement?.closest?.('a')?.getAttribute('href') ?? 'https://';
        const href = window.prompt('Link URL', currentHref);
        if (href === null)
            return;

        const url = href.trim();
        if (!url) {
            document.execCommand('unlink');
            return;
        }

        if (!selectedText)
            document.execCommand('insertHTML', false, `<a href="${this._escapeAttribute(url)}">${this._escapeHtml(url)}</a>`);
        else
            document.execCommand('createLink', false, url);
    }

    _toggleChecklist() {
        document.execCommand('insertUnorderedList');
        const list = this._closestList();
        if (!list || list.tagName.toLowerCase() !== 'ul')
            return;

        list.classList.toggle('checklist');
        if (!list.classList.contains('checklist')) {
            for (const item of list.querySelectorAll('li.checked'))
                item.classList.remove('checked');
        }
    }

    _clearChecklistOnSelection() {
        const list = this._closestList();
        if (!list)
            return;
        list.classList.remove('checklist');
        for (const item of list.querySelectorAll('li.checked'))
            item.classList.remove('checked');
    }

    _clearFormatting() {
        document.execCommand('removeFormat');
        document.execCommand('unlink');

        const selection = window.getSelection();
        const block = selection?.anchorNode?.parentElement?.closest?.('blockquote,h1,h2,h3');
        if (block)
            this._formatBlock('div');
    }

    _closestList() {
        const selection = window.getSelection();
        const anchor = selection?.anchorNode;
        const base = anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement;
        return base?.closest?.('ul, ol') ?? null;
    }

    _setEditing(editing) {
        this._isEditing = !!editing;
        this.noteShell.classList.toggle('note-editing', this._isEditing);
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

    _escapeAttribute(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('"', '&quot;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;');
    }

    _escapeHtml(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;');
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
        } catch (error) {
            this.client.warn('Host message failed', type, error?.message ?? error);
        }
    }
}

window.addEventListener('DOMContentLoaded', () => {
    new StickyNoteWidget();
});
