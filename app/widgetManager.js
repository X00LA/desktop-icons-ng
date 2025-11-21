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

import {Gdk, Gtk, GLib} from '../dependencies/gi.js';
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

        // Create and attach an actor immediately.
        this._ensureInstanceActor(instance);
        this._positionInstanceActor(instance);

        return instance;
    }

    removeInstance(instanceId) {
        const inst = this._instances.get(instanceId);
        if (!inst)
            return;

        if (inst.actor && inst.actor.get_parent())
            inst.actor.get_parent().remove_child(inst.actor);

        // If the actor had explicit destroy or disposal, call it here.
        inst.actor = null;

        this._instances.delete(instanceId);
    }

    setInstanceFrame(instanceId, x, y, width = null, height = null) {
        const inst = this._instances.get(instanceId);
        if (!inst)
            return;

        const surface = this._surfaces.get(inst.monitorIndex);
        if (!surface)
            return;

        const {grid} = surface;

        // Convert local coords back to normalized using the grid's API.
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

        // Immediately move the actor.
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

        // Use the grid helper instead of manual multiplication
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
        // Placeholder: create a simple colored box as the widget actor.
        const color = new Gdk.RGBA();
        color.parse('#3498db');

        const frame = this.getInstanceFrame(inst.instanceId);
        if (!frame)
            return;

        const box = new Gtk.Frame();
        box.set_size_request(frame.width, frame.height);
        box.set_margin_top(2);
        box.set_margin_bottom(2);
        box.set_margin_start(2);
        box.set_margin_end(2);

        const styleContext = box.get_style_context();
        styleContext.add_class('widget-box');
        styleContext.add_class('desktop-icon');

        inst.actor = box;

        // In real code, we would create the actual widget content here,

        // TODO: swap this to the real HTML widget creation logic.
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
};
