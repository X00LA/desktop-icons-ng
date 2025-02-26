/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2025 Sergio Costas (rastersoft@gmail.com)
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
'use strict';
const DBusUtils = imports.dbusUtils;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Gtk = imports.gi.Gtk;
const Gdk = imports.gi.Gdk;

const TemplatesScriptsManager = imports.templatesScriptsManager;
const DesktopIconsUtil = imports.desktopIconsUtil;
const MenuHelper = imports.menuHelper;

const Gettext = imports.gettext.domain('ding');

const _ = Gettext.gettext;

var DesktopMenu = class extends MenuHelper.MenuHelper {
    constructor() {
        super();

        this._lastBgMenu = null;
        this.templatesMonitor = new TemplatesScriptsManager.TemplatesScriptsManager(
            DesktopIconsUtil.getTemplatesDir(),
            TemplatesScriptsManager.TemplatesScriptsManagerFlags.HIDE_EXTENSIONS
        );
    }

    showDesktopMenu(x, y, grid) {
        if (this._lastBgMenu != null) {
            this._lastBgMenu.grid.remove(this._lastBgMenu.menuPopover);
        }
        let menu = this._createDesktopBackgroundMenu();
        let menuPopover = Gtk.PopoverMenu.new_from_model_full(menu, Gtk.PopoverMenuFlags.NESTED);
        menuPopover.add_css_class('desktopmenu');
        let rect = new Gdk.Rectangle();
        rect.x = x;
        rect.y = y;
        rect.width = 1;
        rect.height = 1;
        menuPopover.set_pointing_to(rect);
        grid.put(menuPopover, x, y);
        menuPopover.show();
        menuPopover.popup();
        this._lastBgMenu = {menuPopover, grid};
    }

    _syncUndoRedo() {
        if (!DBusUtils.RemoteFileOperations.isAvailable) {
            return {undo: false, redo: false};
        }
        switch (DBusUtils.RemoteFileOperations.UndoStatus()) {
        case Enums.UndoStatus.UNDO:
            this._undoMenuItem.show();
            this._redoMenuItem.hide();
            return {undo: true, redo: false};
        case Enums.UndoStatus.REDO:
            this._undoMenuItem.hide();
            this._redoMenuItem.show();
            return {undo: false, redo: true};
        default:
            this._undoMenuItem.hide();
            this._redoMenuItem.hide();
            return {undo: false, redo: false};
        }
    }

    _addSortingSubMenu() {
        let arrangeSubMenu = new Gio.Menu();

        let section = this._newSection(arrangeSubMenu);
        this._newMenuElement(_('Keep Arranged...'), 'keep-arranged', section);
        this._newMenuElement(_('Keep Stacked by type...'), 'keep-stacked', section);
        this._newMenuElement(_('Sort Home/Drives/Trash..'), 'sort-special-folders', section);

        this._newMenuElement(_('Sort by Name'), 'arrangeorder', section, GLib.Variant.new_string('NAME'));
        this._newMenuElement(_('Sort by Name Descending'), 'arrangeorder', section, GLib.Variant.new_string('DESCENDINGNAME'));
        this._newMenuElement(_('Sort by Modified Time'), 'arrangeorder', section, GLib.Variant.new_string('MODIFIEDTIME'));
        this._newMenuElement(_('Sort by Type'), 'arrangeorder', section, GLib.Variant.new_string('KIND'));
        this._newMenuElement(_('Sort by Size'), 'arrangeorder', section, GLib.Variant.new_string('SIZE'));

        return arrangeSubMenu;
    }

    _createDesktopBackgroundMenu() {
        let menuContainer = new Gio.Menu();
        let section = this._newSection(menuContainer);
        this._newMenuElement(_('New Folder'), "new-folder", section);

        let templates = this.templatesMonitor.createMenu();
        if (templates !== null) {
            section.append_submenu(_('New Document'), templates);
        }

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Paste'), "paste", section);
        let undoredo = this._syncUndoRedo();
        if (undoredo.undo) {
            this._newMenuElement(_('Undo'), "undo", section);
        }
        if (undoredo.redo) {
            this._newMenuElement(_('Redo'), "redo", section);
        }

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Select All'), "select-all", section);

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Arrange Icons'), "arrange-icons", section);
        section.append_submenu(_('Arrange By...'), this._addSortingSubMenu());

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Show Desktop in Files'), "show-in-files", section);
        this._newMenuElement(_('Open in Terminal'), "open-in-terminal", section);

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Change Background…'), "change-background", section);

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Desktop Icons Settings'), "show-settings", section);
        this._newMenuElement(_('Display Settings'), "display-settings", section);

        return menuContainer;
    }

}