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

import {Gtk} from '../dependencies/gi.js';
import {FallbackHtml} from '../dependencies/localFiles.js';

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
        this._webContext = params.webContext;
        this._pendingHostStatePatches = [];

        this._makeWidget().catch(logError);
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
        this._pendingHostStatePatches = [];
    }

    setHostStatePatch(patch) {
        if (!patch || typeof patch !== 'object')
            return;

        // If the webview is not ready yet (startup), defer until it is.
        if (!this._webView) {
            this._pendingHostStatePatches.push(patch);
            return;
        }

        this._sendHostStatePatch(patch);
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

    async _makeWidget() {
        this._frame = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            homogeneous: false,
        });
        this._frame.set_size_request(
            this._frameRect.width,
            this._frameRect.height
        );
        this._frame.set_overflow(Gtk.Overflow.HIDDEN);
        this._frame.set_name('ding-widget-frame');
        this._frame.instanceId = this._instanceId;
        this._frame.widgetId = this._widgetId;

        this._webView =
            await this._makeWebview(this._widgetId, this._instanceId)
                .catch(e => console.error('Error making webview', e));

        if (!this._webView) {
            console.error('HtmlWidgetHost: webview unavailable; skipping load');
            return;
        }

        this._frame.append(this._webView);

        await this._loadHtml().catch(e => {
            console.error('HtmlWidgetHost: failed to load HTML widget:', e);
        });

        this._flushPendingHostStatePatches();
    }

    async _makeWebview(widgetId, instanceId) {
        const webView =
            await this._webContext.newViewForInstance(widgetId, instanceId);

        return webView;
    }

    async _makeUrl() {
        const entryFile =
                await this._widgetRegistry.getHtmlEntryFile(this._widgetId);

        if (!entryFile)
            return null;

        const entryName = entryFile.get_basename();
        const rel = encodeURIComponent(entryName);
        const uri = `ding-widget://${this._instanceId}/${rel}`;

        return uri;
    }

    async _loadHtml() {
        try {
            const uri = await this._makeUrl();

            if (!uri)
                throw new Error('No entryfile specified');

            this._webView.load_uri(uri);
            return;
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

        return FallbackHtml(widgetId, shortId, instanceLabel);
    }

    _flushPendingHostStatePatches() {
        if (!this._webView || !this._pendingHostStatePatches.length)
            return;

        const patches = this._pendingHostStatePatches.splice(0);
        for (const patch of patches)
            this._sendHostStatePatch(patch);
    }
};
