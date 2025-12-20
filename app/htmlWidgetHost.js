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

import {Gtk, GLib} from '../dependencies/gi.js';
import {WidgetApi} from '../dependencies/localFiles.js';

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
     *     mode: 'prefs' or 'widget'
     *     prefsUri: string relative uri
     *   }
     */
    constructor(params) {
        this._instanceId = params.instanceId;
        this._widgetId = params.widgetId;
        this._frameRect = params.frameRect;
        this._widgetRegistry = params.widgetRegistry;
        this._webContext = params.webContext;
        this._mode = params.mode === 'prefs' ? 'prefs' : 'widget';
        this._prefsUri = params.prefsUri || null;

        this._pendingHostStatePatches = [];
        this._pendingPostMessages = [];
        this._webView = null;

        this._makeGtkWidget();

        this._start();
    }

    get actor() {
        return this._frame;
    }

    _webViewReadyPromise() {
        if (!this._webViewPromise) {
            this._webViewPromise = new Promise(resolve => {
                this._webViewResolve = resolve;
            });
        }

        return this._webViewPromise;
    }


    getWebViewAsync() {
        if (this._webView)
            return this._webView;

        return this._webViewReadyPromise();
    }

    updateFrame(frameRect) {
        this._frameRect = frameRect;
        this._frame.set_size_request(
            frameRect.width,
            frameRect.height
        );
    }

    destroy() {
        this._webView?.unparent();
        this._webView = null;
        this._frame = null;
        this._pendingHostStatePatches = [];
    }

    setHostStatePatch(patch) {
        if (!patch || typeof patch !== 'object')
            return;

        if (!this._webView) {
            this._pendingHostStatePatches.push(patch);
            return;
        }
        this._sendHostStatePatch(patch);
    }

    postMessage(msg) {
        if (!msg || typeof msg !== 'object')
            return;

        if (!this._webView) {
            this._pendingPostMessages.push(msg);
            return;
        }

        this._postMessage(msg);
    }

    _makeGtkWidget() {
        this._frame = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            homogeneous: false,
        });

        this._frame.set_name('ding-widget-frame');
        this._frame.set_overflow(Gtk.Overflow.HIDDEN);
        this._frame.set_size_request(
            this._frameRect.width,
            this._frameRect.height
        );

        this._frame.instanceId = this._instanceId;
        this._frame.widgetId = this._widgetId;
    }

    async _makeWebView() {
        this._webView =
            await this._webContext.newViewForInstance(
                this._widgetId,
                this._instanceId
            );

        this._frame.append(this._webView);
    }

    async _makeUrl() {
        let rel = null;

        if (this._mode === 'prefs') {
            rel = this._prefsUri || null;
        } else {
            const entryFile =
                await this._widgetRegistry.getHtmlEntryFile(this._widgetId);

            rel = entryFile ? entryFile.get_basename() : null;
        }

        if (!rel)
            return null;

        const id = GLib.uri_escape_string(this._instanceId, null, true);
        const path = `/${GLib.uri_escape_string(rel, '/', true)}`;
        const mode = this._mode === 'prefs' ? 'prefs' : 'widget';
        const query =
            `dingMode=${mode}&dingInstanceId=${id}`;

        const guri = GLib.uri_build(
            GLib.UriFlags.NONE,
            'ding-widget',
            null,
            id,
            -1,
            path,
            query,
            null
        );

        return guri.to_string();
    }


    // ─────────────────────────
    // start orchestration
    // ─────────────────────────
    async _start() {
        const [_, url] = await Promise.all([
            this._makeWebView(),
            this._makeUrl(),
        ]).catch(e => logError(e));

        this._webViewResolve?.(this._webView);
        this._webViewPromise = null;
        this._webViewResolve = null;

        if (!this._webView)
            return;

        if (url)
            this._webView.load_uri(url);
        else
            this._loadFallback('Missing entry/prefs URL');

        this._flushPendingHostStatePatches();
        this._flushPendingMessages();
    }

    _flushPendingHostStatePatches() {
        for (const patch of this._pendingHostStatePatches)
            this._sendHostStatePatch(patch);

        this._pendingHostStatePatches.length = 0;
    }

    _flushPendingMessages() {
        for (const msg of this._pendingPostMessages)
            this._postMessage(msg);

        this._pendingPostMessages.length = 0;
    }

    _sendHostStatePatch(patch) {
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

        this._evaluateScript(script);
    }

    _loadFallback(reason) {
        if (!this._webView)
            return;

        const safeReason = GLib.markup_escape_text(String(reason), -1);
        const html = WidgetApi.WIDGET_UNAVAILABLE_HTML.replace(
            '__REASON__',
            safeReason
        );

        this._webView.load_html(html, null);
    }

    _postMessage(msg) {
        let script;

        try {
            script =
            'if (typeof window.postMessage === "function") ' +
            `window.postMessage(${JSON.stringify(msg)}, "*")`;
        } catch (e) {
            console.error(
                'HtmlWidgetHost: failed to build postMessage script:', e
            );
            return;
        }

        this._evaluateScript(script);
    }

    _evaluateScript(script) {
        try {
            this._webView.evaluate_javascript(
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
                            'HtmlWidgetHost: failed to postMessage JS:', e
                        );
                    }
                }
            );
        } catch (e) {
            console.error(
                'HtmlWidgetHost: failed to postMessage to widget:', e
            );
        }
    }
};
