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
        const html = this._buildFallbackWidgetHtml();
        this._webView.load_html(html, null);
    }

    _buildFallbackWidgetHtml(inst) {
        const widgetId = inst?.widgetId ?? 'unknown';
        const instanceId = inst?.instanceId ?? '';
        const shortId = instanceId.slice(0, 8) || '--------';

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
                    .widget-debug {
                        padding: 8px 12px;
                        border-radius: 8px;
                        background: rgba(0, 0, 0, 0.4);
                        font-size: 11px;
                        cursor: pointer;
                    }
                </style>
                <script>
                    function init() {
                        if (window.ding) {
                            window.ding.instanceId = '${instanceId}';
                            window.ding.getConfig().then(cfg => {
                                console.log('Initial config for ${shortId}:', cfg);
                            });
                        }
                    }

                    function saveDemoConfig() {
                        try {
                            if (window.ding && typeof window.ding.saveConfig === 'function') {
                                window.ding.instanceId = '${instanceId}';
                                window.ding.saveConfig({
                                    lastClicked: Date.now(),
                                    note: 'Saved from fallback widget UI'
                                });
                            }
                        } catch (e) {
                            console.error('ding fallback saveConfig failed', e);
                        }
                    }
                </script>
            </head>
            <body onload="init()">
                <div class="widget-debug" onclick="saveDemoConfig()">
                    HTML widget: ${widgetId}<br>
                    id: ${shortId}<br>
                    (click to send a config update)
                </div>
            </body>
            </html>
        `;
    }
};
