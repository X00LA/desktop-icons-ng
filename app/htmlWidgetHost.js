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
            <!--
                Fallback HTML widget
                --------------------
                This page is served when no widget descriptor is found. It documents
                the contract expected of HTML widgets so authors can copy/paste:

                window.ding API (injected by WIDGET_API):
                  - window.ding.instanceId: set from URL query param
                    (dingInstanceId/widgetInstanceId/instanceId) if provided
                  - window.ding.getInstanceId(): returns current instanceId
                  - window.ding.getConfig(): Promise<object|null>
                  - window.ding.saveConfig(data): persist JSON-serializable config
                  - window.ding.log(message): send a log back to the host console

                Behaviour here:
                  - On load, probes the webkit handler, fetches current config,
                    posts a log, then saves a payload and reads it back.
                  - Clicking the card triggers another save/read cycle.
                  - All steps are logged both in-page and via window.ding.log.
            -->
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
                        background: #111;
                        color: #fff;
                    }
                    .widget-debug {
                        padding: 16px 20px;
                        border-radius: 10px;
                        background: rgba(0, 0, 0, 0.55);
                        font-size: 13px;
                        cursor: pointer;
                        border: 1px solid rgba(255,255,255,0.1);
                        box-shadow: 0 6px 14px rgba(0,0,0,0.35);
                        min-width: 300px;
                        max-width: 540px;
                        height: 420px;
                        display: flex;
                        flex-direction: column;
                    }
                    .ok { color: #8ef08e; }
                    .warn { color: #f0d58e; }
                    .err { color: #f08e8e; }
                    code { font-family: "JetBrains Mono", "SFMono-Regular", monospace; font-size: 12px; }
                    .widget-info {
                        flex: 0 0 auto;
                        margin-bottom: 8px;
                        padding: 10px;
                        border: 1px solid rgba(255,255,255,0.15);
                        border-radius: 6px;
                        background: rgba(0,0,0,0.25);
                    }
                    /* Scrollable log area so header stays visible */
                    #log {
                        flex: 1 1 0;
                        overflow-y: auto;
                        margin-top: 0;
                        padding: 10px;
                        box-sizing: border-box;
                        border: 1px solid rgba(255,255,255,0.1);
                        border-radius: 6px;
                        background: rgba(0,0,0,0.25);
                    }
                </style>
                <script>
                    function logLine(msg, cls) {
                        const el = document.getElementById('log');
                        const line = document.createElement('div');
                        if (cls) line.className = cls;
                        line.textContent = msg;
                        el.appendChild(line);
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

                        // Read back immediately to verify persistence round-trip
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

                    // Run on load: probe handler presence, log config, and run save/verify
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

                            // Perform a save/read cycle on load
                            saveAndVerify();
                        } else {
                            logLine('window.ding missing', 'err');
                        }
                    }

                </script>
            </head>
            <body onload="init()">
                <div class="widget-debug" onclick="saveAndVerify()">
                    <div class="widget-info">
                        <div><strong>HTML widget:</strong> ${widgetId}</div>
                        <div><strong>id:</strong> ${shortId}</div>
                        <div><strong>Instance:</strong> ${instanceLabel}</div>
                        <div style="margin:8px 0; font-size:12px;">Click to send a config update.</div>
                    </div>
                    <div id="log"></div>
                </div>
            </body>
            </html>
        `;
    }
};
