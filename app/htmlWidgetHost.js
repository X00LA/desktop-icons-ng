/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Gtk4 Port Copyright (C) 2022 - 2025 Sundeep Mediratta (smedius@gmail.com)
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

import {Gtk, WebKit} from '../dependencies/gi.js';

export {HtmlWidgetHost};

const HtmlWidgetHost = class {
    /**
     * @param {object} params
     *   {
     *     instanceId: string,
     *     widgetId: string,
     *     frameRect: {x, y, width, height},
     *     widgetRegistry: WidgetRegistry | null,
     *     webContext: WebKit.WebContext,
     *     userContentManager: WebKit.UserContentManager,
     *   }
     */
    constructor(params) {
        this._instanceId = params.instanceId;
        this._widgetId = params.widgetId;
        this._frameRect = params.frameRect;
        this._widgetRegistry = params.widgetRegistry;

        this._frame = new Gtk.Frame();
        this._frame.set_size_request(
            this._frameRect.width,
            this._frameRect.height
        );
        this._frame.set_margin_top(2);
        this._frame.set_margin_bottom(2);
        this._frame.set_margin_start(2);
        this._frame.set_margin_end(2);

        this._frame.set_overflow(Gtk.Overflow.HIDDEN);

        this._webView = new WebKit.WebView({
            web_context: params.webContext,
            user_content_manager: params.userContentManager,
        });

        this._frame.set_child(this._webView);

        this._frame.instanceId = this._instanceId;
        this._frame.widgetId = this._widgetId;

        // Kick off async load; avoid unhandled rejection warnings.
        this._loadHtml().catch(e => {
            console.error('HtmlWidgetHost: failed to load HTML widget:', e);
        });
    }

    get actor() {
        return this._frame;
    }

    get webView() {
        return this._webView;
    }

    updateFrame(frameRect) {
        this._frameRect = frameRect;
        this._frame.set_size_request(
            this._frameRect.width,
            this._frameRect.height
        );
    }

    destroy() {
        if (this._webView && typeof this._webView.destroy === 'function')
            this._webView.destroy();

        this._webView = null;
        this._frame = null;
    }

    setHostStatePatch(patch) {
        if (!patch || typeof patch !== 'object')
            return;

        let script;
        try {
            script =
            'if (window.ding && ' +
            'typeof window.ding._setHostState === "function") ' +
            `window.ding._setHostState(${
                JSON.stringify(patch)
            });`;
        } catch (e) {
            console.error('HtmlWidgetHost: failed to build host state script:', e);
            return;
        }

        try {
            this.webView.evaluate_javascript(
                script,
                -1,
                null,
                null,
                null,
                (wv, res) => {
                    try {
                        wv.evaluate_javascript_finish(res);
                    } catch (e) {
                        console.error(
                            'HtmlWidgetHost: failed to finish host state JS:', e
                        );
                    }
                }
            );
        } catch (e) {
            console.error(
                'HtmlWidgetHost: failed to send host state to widget:', e
            );
        }
    }

    async _loadHtml() {
        if (!this._widgetRegistry) {
            this._loadFallback();
            return;
        }

        try {
            const entryFile =
                await this._widgetRegistry.getHtmlEntryFile(this._widgetId);

            let uri;
            if (entryFile) {
                uri = entryFile.get_uri();

                if (this._instanceId) {
                    const sep = uri.includes('?') ? '&' : '?';
                    const encodeduri = encodeURIComponent(this._instanceId);
                    uri = `${uri}${sep}dingInstanceId=${encodeduri}`;
                }

                this._webView.load_uri(uri);
                return;
            }
        } catch (e) {
            console.error(
                'HtmlWidgetHost: getHtmlEntryFile failed for',
                this._widgetId,
                e
            );
        }

        this._loadFallback();
    }

    _loadFallback() {
        // Ensure the host is large enough to render diagnostic text
        const minWidth = 320;
        const minHeight = 220;
        const newWidth = Math.max(this._frameRect.width, minWidth);
        const newHeight = Math.max(this._frameRect.height, minHeight);
        this._frame.set_size_request(newWidth, newHeight);
        this._frameRect.width = newWidth;
        this._frameRect.height = newHeight;

        const html = this._buildFallbackWidgetHtml({
            instanceId: this._instanceId,
            widgetId: this._widgetId,
        });

        // Provide a base URI with dingInstanceId so WIDGET_API can pick it up.
        let baseUri = null;
        if (this._instanceId) {
            const encoded = encodeURIComponent(this._instanceId);
            baseUri = `about:blank?dingInstanceId=${encoded}`;
        }

        this._webView.load_html(html, baseUri);
    }

    _buildFallbackWidgetHtml(inst) {
        const widgetId = inst?.widgetId ?? 'unknown';
        const instanceLabel = inst?.instanceId ?? '(via ding.getInstanceId())';
        const shortId =
        typeof instanceLabel === 'string' && instanceLabel.slice
            ? instanceLabel.slice(0, 8)
            : '--------';

        return `
        <!doctype html>
        <html>
        <head>
            <meta charset="utf-8">
            <style>
                html, body {
                    margin: 0;
                    padding: 0;
                    width: 100%;
                    height: 100%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-family: system-ui, sans-serif;
                    background: transparent;
                    color: #fff;
                }
                body[data-theme="light"] {
                    background: #f5f5f5;
                    color: #111;
                }
                body[data-theme="dark"] {
                    background: #111;
                    color: #f5f5f5;
                }
                body.ding-selected .widget-debug {
                    box-shadow: 0 0 0 2px #4da3ff;
                }
                body.ding-edit-mode .widget-debug {
                    box-shadow: 0 0 0 2px #ffb347;
                }
                body.ding-reduced-motion * {
                    transition: none !important;
                    animation: none !important;
                }

                .widget-debug {
                    box-sizing: border-box;
                    padding: 12px 14px;
                    border-radius: 10px;
                    background: rgba(0, 0, 0, 0.55);
                    font-size: 13px;
                    border: 1px solid rgba(255,255,255,0.1);
                    box-shadow: 0 6px 14px rgba(0,0,0,0.35);
                    min-width: 360px;
                    max-width: 700px;
                    height: 460px;

                    display: flex;
                    flex-direction: column;
                    gap: 8px;
                }

                .ok { color: #8ef08e; }
                .warn { color: #f0d58e; }
                .err { color: #f08e8e; }
                code {
                    font-family: "JetBrains Mono", "SFMono-Regular", monospace;
                    font-size: 12px;
                }

                /* Top: widget info + buttons band */
                .top-panel {
                    flex: 0 0 auto;
                    display: flex;
                    flex-direction: column;
                    gap: 6px;
                }

                .widget-info {
                    padding: 8px 10px;
                    border: 1px solid rgba(255,255,255,0.15);
                    border-radius: 6px;
                    background: rgba(0,0,0,0.25);
                }

                .controls-band {
                    padding: 6px 8px;
                    margin: 0 4px;
                    border-radius: 6px;
                    background: rgba(255,255,255,0.05);
                }

                .controls {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 6px;
                }
                .controls button {
                    font-size: 11px;
                    padding: 3px 8px;
                    cursor: pointer;
                }

                /* Bottom: log label + scrollable log */
                .log-panel {
                    flex: 1 1 auto;
                    display: flex;
                    flex-direction: column;
                    min-height: 140px;
                    gap: 4px;
                }

                /* Just text now, no translucent band */
                .log-header {
                    flex: 0 0 auto;
                    margin: 0 8px 0 8px;
                    font-size: 12px;
                }
                .log-header-title {
                    font-weight: 600;
                }
                .log-header-sub {
                    opacity: 0.8;
                    margin-left: 4px;
                }

                #log {
                    flex: 1 1 auto;
                    overflow-y: auto;
                    padding: 8px;
                    box-sizing: border-box;
                    border: none;
                    border-radius: 6px;
                    background: transparent;
                    font-size: 12px;
                    cursor: pointer; /* click log to trigger save */
                    margin: 0 8px 0 18px;  /* bumped slightly right */
                }

                /* Belt-and-suspenders: if it somehow gets focus, no ring */
                #log:focus,
                #log:focus-visible {
                    outline: none;
                    box-shadow: none;
                }
            </style>
            <script>
                function logLine(msg, cls) {
                    const el = document.getElementById('log');
                    if (!el) return;
                    const line = document.createElement('div');
                    if (cls) line.className = cls;
                    line.textContent = msg;
                    el.appendChild(line);
                    el.scrollTop = el.scrollHeight;
                }

                function renderHostState(state) {
                    logLine('HostState → ' + JSON.stringify(state), 'ok');
                }

                function saveAndVerify() {
                    if (!window.ding) {
                        logLine('ding API missing; cannot save config', 'err');
                        return;
                    }

                    const id =
                        (window.ding.getInstanceId && window.ding.getInstanceId()) ||
                        window.ding.instanceId ||
                        '(none)';

                    if (id && id !== '(none)')
                        window.ding.instanceId = id;

                    const payload = {
                        lastClicked: Date.now(),
                        note: 'Saved from fallback widget UI',
                        rand: Math.random(),
                    };
                    const msg = 'saveConfig() sending: ' + JSON.stringify(payload);
                    logLine(msg, 'ok');
                    try { window.ding.log(msg); } catch (e) {}

                    try {
                        window.ding.saveConfig(payload);
                    } catch (e) {
                        logLine('saveConfig() failed: ' + e, 'err');
                        return;
                    }

                    try {
                        window.ding.getConfig().then(cfg => {
                            const m = 'getConfig() after save: ' + JSON.stringify(cfg);
                            logLine(m, 'ok');
                            try { window.ding.log(m); } catch (e) {}
                        }).catch(e => logLine('getConfig() failed: ' + e, 'err'));
                    } catch (e) {
                        logLine('getConfig() threw: ' + e, 'err');
                    }
                }

                function simulateHostPatch(patch) {
                    if (!window.ding || typeof window.ding._setHostState !== 'function') {
                        logLine('simulateHostPatch: window.ding._setHostState missing', 'err');
                        return;
                    }
                    logLine('simulateHostPatch: ' + JSON.stringify(patch), 'warn');
                    window.ding._setHostState(patch);
                }

                function initHostStateDebug() {
                    if (!window.ding) {
                        logLine('window.ding missing; cannot track host state', 'err');
                        return;
                    }

                    try {
                        const initial = window.ding.getHostState();
                        logLine('initial hostState: ' + JSON.stringify(initial), 'ok');
                        renderHostState(initial);
                    } catch (e) {
                        logLine('getHostState() failed: ' + e, 'err');
                    }

                    window.ding.onHostStateChanged(function(state) {
                        logLine('hostState changed → ' + JSON.stringify(state), 'ok');
                        renderHostState(state);
                    });
                }

                function init() {
                    logLine('Fallback HTML widget loaded', 'warn');

                    const hasWebkit = !!(window.webkit &&
                        window.webkit.messageHandlers &&
                        window.webkit.messageHandlers.dingWidget);
                    logLine('webkit handler: ' + (hasWebkit ? 'present' : 'missing'),
                        hasWebkit ? 'ok' : 'err');

                    if (window.ding) {
                        logLine('window.ding present', 'ok');
                        const fromApi = (window.ding.getInstanceId && window.ding.getInstanceId()) || '(none)';
                        logLine('ding.getInstanceId(): ' + fromApi, fromApi ? 'ok' : 'err');
                        try { window.ding.log('ding.getInstanceId(): ' + fromApi); } catch (e) {}

                        window.ding.getConfig().then(cfg => {
                            logLine('getConfig() resolved: ' + JSON.stringify(cfg), 'ok');
                        }).catch(e => logLine('getConfig() failed: ' + e, 'err'));

                        try {
                            window.ding.log('ding bootstrap probe from fallback');
                            logLine('ding.log() sent', 'ok');
                        } catch (e) {
                            logLine('ding.log() failed: ' + e, 'err');
                        }

                        saveAndVerify();
                        initHostStateDebug();
                    } else {
                        logLine('window.ding missing', 'err');
                    }
                }
            </script>
        </head>
        <body onload="init()">
            <div class="widget-debug">
                <div class="top-panel">
                    <div class="widget-info">
                        <div><strong>HTML widget:</strong> ${widgetId}</div>
                        <div><strong>id:</strong> ${shortId}</div>
                        <div><strong>Instance:</strong> ${instanceLabel}</div>
                        <div style="margin:6px 0; font-size:12px;">
                            Use the buttons to simulate host-state changes.
                            Click the log area below to trigger a config save/read.
                        </div>
                    </div>

                    <div class="controls-band">
                        <div class="controls">
                            <button type="button"
                                onclick="simulateHostPatch({ selected: true })">
                                Select (selected = true)
                            </button>
                            <button type="button"
                                onclick="simulateHostPatch({ selected: false })">
                                Deselect (selected = false)
                            </button>
                            <button type="button"
                                onclick="simulateHostPatch({ editMode: true })">
                                Edit Mode ON
                            </button>
                            <button type="button"
                                onclick="simulateHostPatch({ editMode: false })">
                                Edit Mode OFF
                            </button>
                            <button type="button"
                                onclick="simulateHostPatch({ theme: 'light' })">
                                Theme: Light
                            </button>
                            <button type="button"
                                onclick="simulateHostPatch({ theme: 'dark' })">
                                Theme: Dark
                            </button>
                            <button type="button"
                                onclick="simulateHostPatch({ reducedMotion: true })">
                                Reduced Motion ON
                            </button>
                            <button type="button"
                                onclick="simulateHostPatch({ reducedMotion: false })">
                                Reduced Motion OFF
                            </button>
                        </div>
                    </div>
                </div>

                <div class="log-panel">
                    <div class="log-header">
                        <span class="log-header-title">Log:</span>
                        <span class="log-header-sub">(click inside log area to save &amp; verify config)</span>
                    </div>
                    <!-- NOTE: no tabindex, so click still works but no focus ring -->
                    <div id="log" onclick="saveAndVerify()"></div>
                </div>
            </div>
        </body>
        </html>
    `;
    }
};
