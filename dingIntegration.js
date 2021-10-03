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

/*****************************
 * Integration class
 *
 * This class must be added to other extensions in order to integrate
 * them with DING.
 */

const Signals = imports.signals;

const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();

var DesktopIconsUsableAreaClass = class {
    constructor() {
        this._version = 1;
        Me.imports.extension.DesktopIconsUsableArea = this;
        this._margins = {};
    }

    setMargins(workarea, top, bottom, left, right, doEmit) {
        this._margins[workarea] = {
            'top': top,
            'bottom': bottom,
            'left': left,
            'right': right
        };
        if (doEmit) {
            this.emit('margins-changed');
        }
    }

    resetMargins(doEmit) {
        this._margins = {};
        if (doEmit) {
            this.emit('margins-changed');
        }
    }

    get margins() {
        return this._margins;
    }

    get version() {
        return this._version;
    }

    destroy() {
        this.emit('destroy');
        Me.imports.extension.DesktopIconsUsableArea = null;
    }
}
Signals.addSignalMethods(DesktopIconsUsableAreaClass.prototype);
