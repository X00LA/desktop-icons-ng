/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2021 Sergio Costas (rastersoft@gmail.com)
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

const Main = imports.ui.main;
const Mainloop = imports.mainloop;
const Signals = imports.signals;
const GLib = imports.gi.GLib;
const ExtensionUtils = imports.misc.extensionUtils;

var VisibleArea = class {
    constructor() {
        this._usableAreas = {};
        this._signalId = {};
        this._extensionManager = Main.extensionManager;
        this._refreshTimerId = null;
        // This UUID allows to ensure that the object is really a DesktopIconsIntegration object
        this._extensionUUID = "21a63db8-e654-4fea-9ab3-acd49e427834"
    }

    enable() {
        this._emID = this._extensionManager.connect('extension-state-changed', (obj, extension) => {
            if (!extension) {
                return;
            }
            // If an extension is being enabled and lacks the DesktopIconsUsableArea object, we can avoid launching a refresh
            if ((extension.state == ExtensionUtils.ExtensionState.ENABLED) &&
                    (!extension.stateObj ||
                     !extension.stateObj.DesktopIconsUsableArea ||
                     (extension.stateObj.DesktopIconsUsableArea.uuid != this._extensionUUID))) {
                return;
            }
            // if the extension is being disabled, we must do a full refresh, because if there were other extensions originally
            // loaded after that extension, those extensions will be disabled and enabled again without notification
            this._reload();
            this.emit('updated-usable-area');
        });
        this._reload();
    }

    disable() {
        this._extensionManager.disconnect(this._emID);
        if (this._refreshTimerId !== null) {
            GLib.source_remove(this._refreshTimerId);
            this._refreshTimerId = null;
        }
    }

    _reload() {
        if (this._refreshTimerId !== null) {
            GLib.source_remove(this._refreshTimerId);
            this._refreshTimerId = null;
        }
        // Check every extension to see if it has a DesktopIconsIntegration object
        let UUIDs = this._extensionManager.getUuids();
        this._usableAreas = {};
        for(let uuid of UUIDs) {
            let extension = this._extensionManager.lookup(uuid);
            if (!extension || !extension.stateObj) {
                continue;
            }
            let obj = extension.stateObj.DesktopIconsUsableArea;
            if (obj && (extension.state == ExtensionUtils.ExtensionState.ENABLED) && (obj.uuid == this._extensionUUID)) {
                if (!(uuid in this._signalId)) {
                    let s1 = obj.connect('margins-changed', () => {
                        this._refresh();
                    });
                    let s2 = obj.connect('destroy', () => {
                        obj.disconnect(this._signalId[uuid][0]);
                        obj.disconnect(this._signalId[uuid][1]);
                        delete this._signalId[uuid];
                    });
                    this._signalId[uuid] = [s1, s2];
                }
                this.readMargins(obj);
            }
        }
    }

    _refresh() {
        // Read the margins from all the extensions that have a DesktopIconsIntegration
        // object, to update the current margins in all the monitors.
        if (this._refreshTimerId !== null) {
            GLib.source_remove(this._refreshTimerId);
        }
        this._refreshTimerId = Mainloop.timeout_add(500, () => {
            // wait 500ms to allow to receive several signals,
            // while emitting a single one
            this._refreshTimerId = null;
            this._usableAreas = {};
            for(let uuid in this._signalId) {
                let extension = this._extensionManager.lookup(uuid);
                if (!extension || !extension.stateObj) {
                    continue;
                }
                let obj = extension.stateObj.DesktopIconsUsableArea;
                if (obj && (extension.state == ExtensionUtils.ExtensionState.ENABLED)) {
                    this.readMargins(obj);
                }
            }
            this.emit('updated-usable-area');
            return false;
        });
    }

    readMargins(obj) {
        let margins = obj.margins;
        for (let workspace in margins) {
            let index = workspace;
            if (workspace < 0) {
                index = Main.layoutManager.primaryIndex;
            }
            if (!(index in this._usableAreas)) {
                this._usableAreas[index] = {
                    top: 0,
                    bottom: 0,
                    left: 0,
                    right: 0
                };
            }
            for (let index2 of ['top', 'bottom', 'left', 'right']) {
                this._usableAreas[index][index2] = Math.max(this._usableAreas[index][index2], margins[workspace][index2]);
            }
        }
    }

    getWorkspaceGeometry(ws, monitorIndex) {

        let geometry = ws.get_display().get_monitor_geometry(monitorIndex);
        let scale = ws.get_display().get_monitor_scale(monitorIndex);
        let area = ws.get_work_area_for_monitor(monitorIndex);

        // calculate the margins due to the difference between the monitor geometry and the work area
        let marginTop = area.y - geometry.y;
        let marginLeft = area.x - geometry.x;
        let marginRight = geometry.width - area.width - marginLeft;
        let marginBottom = geometry.height - area.height - marginTop;

        if (monitorIndex in this._usableAreas) {
            // If the margins for this monitor are bigger than the margins calculated previously,
            // use the difference. This is because the margin set from the extensions must be from the monitor border,
            // not from the work area border.
            marginTop = Math.max(marginTop, this._usableAreas[monitorIndex]['top']) - marginTop;
            marginBottom = Math.max(marginBottom, this._usableAreas[monitorIndex]['bottom']) - marginBottom;
            marginLeft = Math.max(marginLeft, this._usableAreas[monitorIndex]['left']) - marginLeft;
            marginRight = Math.max(marginRight, this._usableAreas[monitorIndex]['right']) - marginRight;
        } else {
            marginTop = 0;
            marginBottom = 0;
            marginLeft = 0;
            marginRight = 0;
        }

        return {
            x: area.x,
            y: area.y,
            width: area.width,
            height: area.height,
            scale: scale,
            marginTop: marginTop,
            marginBottom: marginBottom,
            marginLeft: marginLeft,
            marginRight: marginRight
        };
    }
}
Signals.addSignalMethods(VisibleArea.prototype);
