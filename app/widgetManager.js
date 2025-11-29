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

        // monitorIndex -> { grid, widgetContainer }
        this._surfaces = new Map();

        // instanceId -> {
        //   instanceId,
        //   widgetId,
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

        const closeWidget = Gio.SimpleAction.new('closeWidget', null);
        closeWidget.connect('activate', this.deleteSelectedInstance.bind(this));
        this._desktopManager.mainApp.add_action(closeWidget);

        this._webcontext = null;
    }

    clearFromGrids() {
        for (const inst of this._instances.values()) {
            if (inst.actor && inst.actor.get_parent())
                inst.actor.get_parent().remove_child(inst.actor);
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

    createInstance(widgetId, monitorIndex, x, y, width, height) {
        const surface = this._surfaces.get(monitorIndex);
        if (!surface) {
            console.error(
                `WidgetManager.createInstance: unknown monitorIndex ${monitorIndex}`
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
            config: {},
        };

        this._instances.set(instanceId, instance);

        this._ensureInstanceActor(instance);
        this._positionInstanceActor(instance);

        return instance;
    }

    removeInstance(instanceId) {
        const inst = this._instances.get(instanceId);
        if (!inst)
            return;

        if (inst.actor) {
            if (inst.actor.get_parent())
                inst.actor.get_parent().remove(inst.actor);

            if (typeof inst.actor.destroy === 'function')
                inst.actor.destroy();
        }

        inst.actor = null;

        this._instances.delete(instanceId);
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

        inst.normX = normX;
        inst.normY = normY;

        // Size remains absolute; widget controls its own content.
        if (width !== null)
            inst.width = width;
        if (height !== null)
            inst.height = height;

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

    // =====================================================================
    // Internal helpers
    // =====================================================================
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

        if (!inst.actor.get_parent())
            widgetContainer.put(inst.actor, x, y);
        else
            widgetContainer.move(inst.actor, x, y);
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

    _ensureWebContext() {
        if (this._webContext)
            return this._webContext;

        this._webContext = new WebKit.WebContext();
        // ToDo: data dir, extensions, sandboxing etc.

        return this._webContext;
    }

    _getWidgetKind(_widgetId) {
        // Stub for future GTK widgets. For now, everything is HTML.
        //
        return 'html';
    }

    _createGtkActorForInstance(inst, _frame) {
        // GTK stub for later: we could create a native Gtk.Widget here, e.g.:
        console.warn(
            `WidgetManager: GTK widget kind requested for ${inst.widgetId}, ` +
            'but GTK widget support is not implemented yet'
        );
        return null;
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

        const webView = new WebKit.WebView({
            web_context: webContext,
        });

        box.set_child(webView);

        // TODO: load real widget HTML from a manifest using inst.widgetId.
        // For now, just show a debug HTML page.
        const html = `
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
                    }
                </style>
            </head>
            <body>
                <div class="widget-debug">
                    HTML widget: ${inst.widgetId}<br>
                    id: ${inst.instanceId.slice(0, 8)}
                </div>
            </body>
            </html>
        `;

        webView.load_html(html, null);
        return box;
    }
};
