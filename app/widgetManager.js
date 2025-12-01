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

import {Gio, GLib, Gtk, WebKit} from '../dependencies/gi.js';
import {_} from '../dependencies/gettext.js';
import {WidgetRegistry} from '../dependencies/localFiles.js';

/**
 * WidgetManager
 *
 * - Owned by DesktopManager.
 * - Uses DesktopGrid/WidgetGrid for all geometry math.
 * - Positions widgets inside each grid's `widgetContainer` (Gtk.Fixed).
 *
 * Coordinate model:
 *   - We store per-instance:
 *       * monitorIndex
 *       * normX, normY  (0..1, normalized to grid.normalizedWidth/Height)
 *       * width, height (absolute pixels, widget-owned)
 *   - On layout changes, we rebuild a map of:
 *       monitorIndex -> { grid, widgetContainer }
 *   - To place an instance:
 *       localX = normX * grid.normalizedWidth
 *       localY = normY * grid.normalizedHeight
 *       widgetContainer.put(actor, localX, localY)
 */
export {WidgetManager};

const WidgetManager = class {
    constructor(desktopManager) {
        this._desktopManager = desktopManager;
        this._preferences = desktopManager.Prefs;
        this._desktopIconsUtil = desktopManager.DesktopIconsUtil;
        this._widgetRegistry = new WidgetRegistry(this._desktopIconsUtil);

        // monitorIndex -> { grid, widgetContainer }
        this._surfaces = new Map();

        // instanceId -> {
        //   instanceId,
        //   widgetId,
        //   kind,
        //   monitorIndex,
        //   normX,
        //   normY,
        //   width,
        //   height,
        //   actor,
        //   config,
        // }
        this._instances = new Map();
        this._selectedWidget = null;
        this._chrome = null;
        this._selectedInstanceId = null;

        // When true, suppress emitting stateChanged events
        this._suppressStateEvents = false;

        const closeWidget = Gio.SimpleAction.new('closeWidget', null);
        closeWidget.connect('activate', this.deleteSelectedInstance.bind(this));
        this._desktopManager.mainApp.add_action(closeWidget);

        this._webcontext = null;
        this._userContentManager = null;

        this.loadState(
            this._preferences.widgetState
        );
    }

    clearFromGrids() {
        for (const inst of this._instances.values()) {
            const parent = inst.actor?.get_parent?.();
            if (parent?.remove)
                parent.remove(inst.actor);
        }
    }

    /**
     * Called by DesktopManager from applyDesktopLayoutChange().
     *
     * @param {Array<object>} desktops - the same array WindowManager uses,
     *   containing DesktopGrid/WidgetGrid instances for each monitor.
     *
     * @param {object} changeInfo - layout change info:
     *   {
     *     redisplay: boolean,
     *     monitorschanged: boolean,
     *     gridschanged: boolean,
     *   }
     */
    applyLayoutChange(desktops, changeInfo) {
        if (!changeInfo?.redisplay)
            return;

        this._rebuildSurfacesFrom(desktops);
        this._reattachAllInstances();
    }

    // =====================================================================
    // Public instance API
    // =====================================================================

    /**
     * Create a **brand-new** instance of a widget defined in the WidgetRegistry.
     *
     * ALL properties (kind, width, height, config, placement, monitorIndex) come
     * strictly from the registry descriptor and sane fallback defaults.
     *
     * User cannot override anything here — this function is only for creating a
     * new widget the first time. Existing widgets are restored only by loadState().
     *
     * @param {string} widgetId  – registry key / folder name
     * @returns {object|null} instance record or null on failure
     */
    async createInstanceForWidget(widgetId) {
        if (!widgetId) {
            console.error('createInstanceForWidget: missing widgetId');
            return null;
        }

        if (!this._widgetRegistry) {
            console.error('createInstanceForWidget: widgetRegistry missing');
            return null;
        }

        //
        // 1. Load descriptor (or create a fallback one)
        //
        let descriptor = null;
        try {
            descriptor = await this._widgetRegistry.getDescriptor(widgetId);
        } catch (e) {
            console.error(`Descriptor load failed for ${widgetId}:`, e);
        }

        const kind          = descriptor?.kind          ?? 'html';
        const defaultWidth  = descriptor?.defaultWidth  ?? 200;
        const defaultHeight = descriptor?.defaultHeight ?? 150;
        const defaultConfig = descriptor?.defaultConfig ?? {};

        //
        // 2. Choose monitor index (always first monitor for new widgets)
        //
        const iter = this._surfaces.keys().next();
        if (iter.done) {
            console.error(
                `createInstanceForWidget: no monitors available for ${widgetId}`
            );
            return null;
        }
        const monitorIndex = iter.value;

        const surface = this._surfaces.get(monitorIndex);
        if (!surface) {
            console.error(
                `createInstanceForWidget: invalid monitorIndex ${monitorIndex}`
            );
            return null;
        }

        const {grid} = surface;

        //
        // 3. Size from registry defaults
        //
        const width  = defaultWidth;
        const height = defaultHeight;

        //
        // 4. Compute default placement
        //    (centered horizontally, above vertical center)
        //
        const wNorm = grid.normalizedWidth;
        const hNorm = grid.normalizedHeight;

        const x = Math.max(0, (wNorm - width) / 2);
        const y = Math.max(0, (hNorm - height) / 3);

        //
        // 5. Create the actual instance (generates UUID, attaches actor)
        //
        const instance = this._createInstance(
            widgetId,
            monitorIndex,
            x,
            y,
            width,
            height,
            defaultConfig,
            kind
        );

        if (!instance)
            return null;

        // Persist config addition
        this._stateChanged();

        return instance;
    }

    removeInstance(instanceId) {
        this._removeActor(instanceId);
        this._stateChanged();
    }

    deleteSelectedInstance() {
        if (!this._selectedInstanceId)
            return false;

        const toRemove = this._selectedInstanceId;

        // Clear selection first so CSS + chrome are detached.
        this.selectInstance(null);
        this.removeInstance(toRemove);

        return true;
    }

    setInstanceFrame(instanceId, x, y, width = null, height = null) {
        const inst = this._instances.get(instanceId);
        if (!inst)
            return;

        const surface = this._surfaces.get(inst.monitorIndex);
        if (!surface)
            return;

        const {grid} = surface;

        let [normX, normY] = grid.getNormalizedCoordinates(x, y);

        // Clamp to [0, 1] so we don't drift outside range.
        normX = Math.max(0, Math.min(1, normX));
        normY = Math.max(0, Math.min(1, normY));

        const EPSILON = 1e-4;
        const normXChanged = Math.abs(inst.normX - normX) > EPSILON;
        const normYChanged = Math.abs(inst.normY - normY) > EPSILON;
        let sizeChanged = false;

        if (width !== null && width !== inst.width) {
            inst.width = width;
            sizeChanged = true;
        }

        if (height !== null && height !== inst.height) {
            inst.height = height;
            sizeChanged = true;
        }

        // Don't reposition if nothing changed, to avoid unnecessary state
        // updates that write the json file with new postion triggering UI
        // to refresh.
        if (!normXChanged && !normYChanged && !sizeChanged)
            return;

        inst.normX = normX;
        inst.normY = normY;

        this._positionInstanceActor(inst);
    }

    /*
     * Compute the current absolute frame for an instance based on
     * stored normX/normY + width/height and the grid's normalized size.
     *
     * Returns coordinates in the local coordinate space of the
     * widgetContainer.
     *
     */
    getInstanceFrame(instanceId) {
        const inst = this._instances.get(instanceId);
        if (!inst)
            return null;

        const surface = this._surfaces.get(inst.monitorIndex);
        if (!surface) {
            return {
                x: 0,
                y: 0,
                width: inst.width,
                height: inst.height,
            };
        }

        const {grid} = surface;

        let [x, y] = grid.setNormalizedCoordinates(inst.normX, inst.normY);

        const wNorm = grid.normalizedWidth;
        const hNorm = grid.normalizedHeight;

        const w = inst.width;
        const h = inst.height;

        // Clamp to stay inside the grid's usable area
        if (wNorm > 0 && w <= wNorm) {
            if (x + w > wNorm)
                x = wNorm - w;
            if (x < 0)
                x = 0;
        }

        if (hNorm > 0 && h <= hNorm) {
            if (y + h > hNorm)
                y = hNorm - h;
            if (y < 0)
                y = 0;
        }

        return {x, y, width: w, height: h};
    }

    getAllInstances() {
        return [...this._instances.values()];
    }

    getInstance(instanceId) {
        return this._instances.get(instanceId) || null;
    }

    getSelectedInstanceId() {
        return this._selectedInstanceId;
    }

    clearSelectedInstance() {
        const oldInst = this._instances.get(this._selectedInstanceId);

        if (oldInst?.actor) {
            const ctx = oldInst.actor.get_style_context();
            ctx.remove_class('ding-widget-selected');
        }

        this._selectedInstanceId = null;
        this._detachChrome();
    }

    selectInstance(instanceId) {
        // Clear previous selection
        if (this._selectedInstanceId &&
            this._selectedInstanceId !== instanceId
        ) {
            const oldInst = this._instances.get(this._selectedInstanceId);
            if (oldInst?.actor) {
                const ctx = oldInst.actor.get_style_context();
                ctx.remove_class('ding-widget-selected');
            }
        }

        this._selectedInstanceId = instanceId || null;

        if (!instanceId) {
            this._detachChrome();
            return;
        }

        const inst = this._instances.get(instanceId);
        if (!inst?.actor)
            return;

        const ctx = inst.actor.get_style_context();
        ctx.add_class('ding-widget-selected');

        // Focus the actor so keyboard events go to it
        if (typeof inst.actor.grab_focus === 'function')
            inst.actor.grab_focus();

        this._ensureChrome();
        this._attachChromeToInstance(inst);
    }

    hideSelectionChromeDuringDrag() {
        if (this._chrome)
            this._chrome.hide();

        if (this._selectedInstanceId) {
            const inst = this._instances.get(this._selectedInstanceId);
            if (inst?.actor) {
                const ctx = inst.actor.get_style_context();
                ctx.remove_class('ding-widget-selected');
            }
        }
    }

    updateSelectionChromePositionFor(instanceId) {
        if (!instanceId || instanceId !== this._selectedInstanceId)
            return;

        const inst = this._instances.get(instanceId);
        if (!inst)
            return;

        const ctx = inst.actor.get_style_context();
        ctx.add_class('ding-widget-selected');

        this._ensureChrome();
        this._attachChromeToInstance(inst);
    }

    async listAvailableWidgets() {
        if (!this._widgetRegistry)
            return [];

        const widgets = await this._widgetRegistry.listWidgets().catch((e) => {
            console.error('WidgetManager: listAvailableWidgets failed:', e);
            return [];
        });

        return widgets;
    }


    // =====================================================================
    // Widget state persistence API
    // =====================================================================

    /*
     * Load widget instances from a JSON-compatible object.
     *
     * Schema:
     * {
     *   version: 1,
     *   instances: [
     *     {
     *       instanceId, widgetId, kind,
     *       monitorIndex, normX, normY,
     *       width, height,
     *       config: { ... }   // author-defined future fields
     *     },
     *     ...
     *   ]
     * }
     */
    loadState(state) {
        if (!state || typeof state !== 'object')
            return;

        if (state.version !== 1) {
            console.warn(
                `WidgetManager loadState: Unknown state version ${state.version}`
            );
        }

        if (!Array.isArray(state.instances))
            return;

        const prevSelection = this._selectedInstanceId;

        const previousSuppressionState = this._suppressStateEvents;
        this._suppressStateEvents = true;

        const seen = new Set();

        for (const instData of state.instances) {
            if (!instData.instanceId || !instData.widgetId)
                continue;

            let instance = this._instances.get(instData.instanceId);

            if (instance) {
                instance.widgetId = instData.widgetId;
                instance.monitorIndex = instData.monitorIndex ?? 0;
                instance.kind = instData.kind ?? 'html';
                instance.normX = instData.normX ?? 0;
                instance.normY = instData.normY ?? 0;
                instance.width = instData.width ?? 200;
                instance.height = instData.height ?? 150;
                instance.config = instData.config ?? {};
            } else {
                instance = {
                    instanceId: instData.instanceId,
                    widgetId: instData.widgetId,
                    monitorIndex: instData.monitorIndex ?? 0,
                    kind: instData.kind ?? 'html',
                    normX: instData.normX ?? 0,
                    normY: instData.normY ?? 0,
                    width: instData.width ?? 200,
                    height: instData.height ?? 150,
                    actor: null,
                    config: instData.config ?? {},
                };

                this._instances.set(instance.instanceId, instance);
            }

            seen.add(instance.instanceId);

            this._ensureInstanceActor(instance);
            this._positionInstanceActor(instance);
        }

        for (const instanceId of this._instances.keys()) {
            if (seen.has(instanceId))
                continue;

            this._removeActor(instanceId);
        }

        if (prevSelection && this._instances.has(prevSelection))
            this.selectInstance(prevSelection);
        else
            this.selectInstance(null);

        this._suppressStateEvents = previousSuppressionState;
    }

    /**
     * Export the full current widget state as a JSON-compatible object.
     *
     * The saved schema is identical to loadState().
     */
    exportState() {
        const out = {
            version: 1,
            instances: [],
        };

        for (const inst of this._instances.values()) {
            out.instances.push({
                instanceId: inst.instanceId,
                widgetId: inst.widgetId,
                monitorIndex: inst.monitorIndex,
                kind: inst.kind,
                normX: inst.normX,
                normY: inst.normY,
                width: inst.width,
                height: inst.height,
                config: inst.config ?? {},
            });
        }

        return out;
    }

    /**
     * Notify Preferences that widget state has changed.
     * Triggers async write to $XDG_DATA_HOME/<app-id>/widgets.json
     */
    _stateChanged() {
        if (this._suppressStateEvents || !this._preferences)
            return;

        const stateObj = this.exportState();
        this._preferences.widgetState = stateObj;
    }

    // =====================================================================
    // Internal helpers
    // =====================================================================
    _createInstance(widgetId, monitorIndex, x, y, width, height,
        config = {}, kind) {
        const surface = this._surfaces.get(monitorIndex);
        if (!surface) {
            console.error(
                `WidgetManager.createInstance:
                    unknown monitorIndex ${monitorIndex}`
            );
            return null;
        }

        const {grid} = surface;

        // Convert local coords to normalized using existing grid plumbing.
        // This uses normalizedWidth/Height internally.
        const [normX, normY] = grid.getNormalizedCoordinates(x, y);

        const instanceId = GLib.uuid_string_random();

        const instance = {
            instanceId,
            widgetId,
            monitorIndex,
            normX,
            normY,
            width,
            height,
            actor: null,
            config,
            kind,
        };

        this._instances.set(instanceId, instance);

        this._ensureInstanceActor(instance);
        this._positionInstanceActor(instance);

        return instance;
    }

    _rebuildSurfacesFrom(desktops) {
        this._surfaces.clear();

        for (const grid of desktops) {
            if (!grid)
                continue;

            // DesktopGrid exposes monitorIndex via DisplayGrid.
            const monitorIndex = grid.monitorIndex;
            if (monitorIndex === undefined || monitorIndex === null)
                continue;

            // WidgetGrid exposes the Gtk.Fixed for widgets as widgetContainer.
            const widgetContainer = grid.widgetContainer;
            if (!widgetContainer) {
                console.error(
                    `WidgetManager: grid for monitorIndex ${monitorIndex
                    } is missing widgetContainer`
                );
                continue;
            }

            this._surfaces.set(monitorIndex, {
                grid,
                widgetContainer,
            });
        }
    }

    _reattachAllInstances() {
        for (const inst of this._instances.values()) {
            this._ensureInstanceActor(inst);
            this._positionInstanceActor(inst);
        }
    }

    _ensureInstanceActor(inst) {
        if (inst.actor)
            return;

        this._createActorForInstance(inst);
        inst.actor.widgetInstanceId = inst.instanceId;
    }

    _createActorForInstance(inst) {
        const frame = this.getInstanceFrame(inst.instanceId);
        if (!frame)
            return;

        const kind = this._getWidgetKind(inst.widgetId);

        let actor = null;
        if (kind === 'html') {
            actor = this._createHtmlActorForInstance(inst, frame);
        } else if (kind === 'gtk') {
            actor = this._createGtkActorForInstance(inst, frame);
        } else {
            console.error(
                `WidgetManager: unknown widget kind for ${inst.widgetId}`
            );
        }

        if (!actor)
            return;

        actor.set_name('ding-widget');
        // if (typeof actor.set_focusable === 'function')
        //     actor.set_focusable(true);

        actor.instanceId = inst.instanceId;
        inst.actor = actor;
    }

    _removeActor(instanceId) {
        const inst = this._instances.get(instanceId);
        if (!inst)
            return;

        const parent = inst.actor?.get_parent?.();
        if (parent?.remove)
            parent.remove(inst.actor);

        if (typeof inst.actor?.destroy === 'function')
            inst.actor.destroy();

        this._instances.delete(instanceId);
        inst.actor = null;
    }

    _positionInstanceActor(inst) {
        if (!inst.actor)
            return;

        const surface = this._surfaces.get(inst.monitorIndex);
        if (!surface)
            return;

        const frame = this.getInstanceFrame(inst.instanceId);
        if (!frame)
            return;

        const {widgetContainer} = surface;
        const {x, y} = frame;

        if (!inst.actor.get_parent()) {
            widgetContainer.put(inst.actor, x, y);
        } else {
            widgetContainer.move(inst.actor, x, y);
            this._stateChanged();
        }
    }

    _ensureChrome() {
        if (this._chrome)
            return;

        const btn = new Gtk.Button();
        btn.set_name('ding-widget-close-button');
        btn.set_can_focus(false);
        btn.set_focus_on_click(false);

        const img = Gtk.Image.new_from_icon_name('window-close-symbolic');
        btn.set_child(img);

        btn.connect('clicked', this.deleteSelectedInstance.bind(this));
        this._chrome = btn;
    }

    _attachChromeToInstance(inst) {
        if (!this._chrome)
            return;

        const surface = this._surfaces.get(inst.monitorIndex);
        if (!surface)
            return;

        const {widgetContainer} = surface;
        const frame = this.getInstanceFrame(inst.instanceId);
        if (!frame)
            return;

        const size = 28; // matches CSS button size
        const x = frame.x + (frame.width / 2) - (size / 2);
        const y = frame.y - size - 6;

        if (!this._chrome.get_parent())
            widgetContainer.put(this._chrome, x, y);
        else
            widgetContainer.move(this._chrome, x, y);

        this._chrome.show();
    }

    _detachChrome() {
        if (!this._chrome)
            return;

        const parent = this._chrome.get_parent();
        if (parent)
            parent.remove(this._chrome);

        this._chrome = null;
    }

    _getWidgetKind(_widgetId) {
        // Stub for future GTK widgets. For now, everything is HTML.
        //
        return 'html';
    }

    /* ====================================================================
     * --- IGNORE ---
     * GTK widget support stub (future)
     * --- IGNORE ---
     * ===================================================================== */

    _createGtkActorForInstance(inst, _frame) {
        // GTK stub for later: we could create a native Gtk.Widget here, e.g.:
        console.warn(
            `WidgetManager: GTK widget kind requested for ${inst.widgetId}, ` +
            'but GTK widget support is not implemented yet'
        );
        return null;
    }

    /* ====================================================================
     * WebKit WebContext management and HTML widget support
     * ===================================================================== */

    _ensureWebContext() {
        if (this._webContext)
            return this._webContext;

        this._webContext = new WebKit.WebContext();
        // ToDo: data dir, extensions, sandboxing etc.

        return this._webContext;
    }

    _ensureUserContentManager() {
        if (this._userContentManager)
            return this._userContentManager;

        const ucm = new WebKit.UserContentManager();

        try {
            // Widgets call:
            //  window.webkit.messageHandlers.dingWidget
            // .postMessage(JSON.stringify({...}));
            ucm.register_script_message_handler('dingWidget');
        } catch (e) {
            console.error('WidgetManager: failed to register script handler:', e);
        }

        ucm.connect(
            'script-message-received::dingWidget',
            this._onScriptMessageReceived.bind(this)
        );

        this._userContentManager = ucm;
        return ucm;
    }

    _onScriptMessageReceived(_manager, message) {
        let instanceId = null;

        try {
            // Map message → instance via the WebView we created.
            const webView = message.get_web_view?.();
            instanceId =
                webView?.widgetInstanceId ??
                webView?.get_parent?.()?.widgetInstanceId ??
                null;
        } catch (e) {
            console
            .error('WidgetManager: failed to resolve instance for message:', e);

            return;
        }

        if (!instanceId)
            return;

        let payload = null;

        try {
            const jsValue = message.get_value?.();
            const json = jsValue?.to_string?.();
            if (!json)
                return;

            payload = JSON.parse(json);
        } catch (e) {
            console.error('WidgetManager: invalid widget message payload:', e);
            return;
        }

        if (!payload || typeof payload !== 'object')
            return;

        if (payload.type === 'updateConfig' &&
            payload.config && typeof payload.config === 'object'
        )
            this._updateInstanceConfig(instanceId, payload.config);
    }

    _updateInstanceConfig(instanceId, newConfig) {
        const inst = this._instances.get(instanceId);
        if (!inst)
            return;

        inst.config = newConfig;
        this._stateChanged();
    }

    _createHtmlActorForInstance(inst, frame) {
        const box = new Gtk.Frame();
        box.set_size_request(frame.width, frame.height);
        box.set_margin_top(2);
        box.set_margin_bottom(2);
        box.set_margin_start(2);
        box.set_margin_end(2);

        box.set_name('ding-widget');

        const webContext = this._ensureWebContext();
        const userContentManager = this._ensureUserContentManager();

        const webView = new WebKit.WebView({
            web_context: webContext,
            user_content_manager: userContentManager,
        });

        // Allow us to map script messages back to this instance.
        box.widgetInstanceId = inst.instanceId;
        webView.widgetInstanceId = inst.instanceId;

        box.set_child(webView);

        // Asynchronous HTML loading from widget registry.
        this._loadHtmlForInstance(inst, webView);

        return box;
    }

    async _loadHtmlForInstance(inst, webView) {
        if (!this._widgetRegistry) {
            const html = this._buildFallbackWidgetHtml(inst);
            webView.load_html(html, null);
            return;
        }

        try {
            const entryFile =
                await this._widgetRegistry.getHtmlEntryFile(inst.widgetId);

            if (entryFile) {
                const uri = entryFile.get_uri();
                webView.load_uri(uri);
                return;
            }
        } catch (e) {
            console.error(
                'WidgetManager: failed to load HTML entry for',
                inst.widgetId,
                e
            );
        }

        const html = this._buildFallbackWidgetHtml(inst);
        webView.load_html(html, null);
    }

    _buildFallbackWidgetHtml(inst) {
        const widgetId = inst?.widgetId ?? 'unknown';
        // Debug short instance id
        const instanceId = inst?.instanceId?.slice(0, 8) ?? '--------';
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
                    function saveDemoConfig() {
                        try {
                            if (window.webkit &&
                                window.webkit.messageHandlers &&
                                window.webkit.messageHandlers.dingWidget) {
                                window.webkit.messageHandlers.dingWidget.postMessage(
                                    JSON.stringify({
                                        type: 'updateConfig',
                                        config: {
                                            lastClicked: Date.now(),
                                            note: 'Saved from fallback widget UI'
                                        }
                                    })
                                );
                            }
                        } catch (e) {
                            console.error('ding demo saveConfig failed', e);
                        }
                    }
                </script>
            </head>
            <body>
                <div class="widget-debug" onclick="saveDemoConfig()">
                    HTML widget: ${widgetId}<br>
                    id: ${instanceId}<br>
                    (click to send a config update)
                </div>
            </body>
            </html>
        `;
    }
};
