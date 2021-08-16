/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2020 Sergio Costas (rastersoft@gmail.com)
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

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Enums = imports.enums;
const Gtk = imports.gi.Gtk;
const DesktopIconsUtil = imports.desktopIconsUtil;

var TemplateManager = class {

    constructor() {
        this.templateDirMonitors = [];
        this._templateDir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_TEMPLATES);
        if (this._templateDir == GLib.get_home_dir()) {
            this._templateDir = null;
        }
        if (this._templateDir != null) {
            this._templateGFile = Gio.File.new_for_path(this._templateDir);
            this._monitor = this._templateGFile.monitor_directory(Gio.FileMonitorFlags.NONE, null);
            this._monitor.connect("changed", () => {
                this._refreshTemplates();
            });
            this._refreshTemplates();
        } else {
            this._templateGFile = null;
        }
    }

    async _refreshTemplates() {
        try {
            this.templateDirMonitors.map(f => {
                f[0].disconnect(f[1]);
                f[0].cancel();
            });
            this.templateDirMonitors = [];
            this.templateMenu = await this._makeTemplateMenu(this._templateDir)
        } catch(e) {
            this.templateMenu = null;
        };
    }

    _readDirectory(directory) {
        return new Promise((resolve, reject) => {
            if (this.templatesEnumerateCancellable) {
                this.templatesEnumerateCancellable.cancel();
            }
            this.templatesEnumerateCancellable = new Gio.Cancellable();
            this.filelist = [];
            directory.enumerate_children_async(
                Enums.DEFAULT_ATTRIBUTES,
                Gio.FileQueryInfoFlags.NONE,
                GLib.PRIORITY_DEFAULT,
                this.templatesEnumerateCancellable,
                (source, result) => {
                    try {
                        let fileEnum = source.enumerate_children_finish(result);
                        let info;
                        while (info = fileEnum.next_file(null)) {
                            this.filelist.push(info);
                        }
                    } catch(e) {
                        reject ('file-read-error');
                    }
                    this.filelist.sort((a,b) => {
                        return a.get_name().localeCompare(b.get_name(),
                        {sensitivity: 'accent' , numeric: 'true', localeMatcher: 'lookup' })
                    });
                    resolve(this.filelist);
                }
            );
        });
    }

    async _makeTemplateMenu(directory) {
        let menu = new Gtk.Menu();
        let gdirectory = Gio.File.new_for_path(directory);
        let childDirHasFile = false
        let filelist = await this._readDirectory(gdirectory);
        for (let f of filelist) {
            if (f.get_file_type() != Gio.FileType.DIRECTORY) {
                let [ entry, action] = this.createTemplateMenuEntry(f);
                menu.add(entry);
                entry.connect("activate", ()=> {
                    `${action}`;
                });
                childDirHasFile = true;
            } else if (f.get_file_type() == Gio.FileType.DIRECTORY) {
                let dir = f.get_name();
                let newbasedir = (GLib.build_filenamev([directory, dir]));
                let gnewbasedir = Gio.File.new_for_path(newbasedir);
                let entry = new Gtk.MenuItem({"label": f.get_name()});
                let dirMonitor = gnewbasedir.monitor_directory(Gio.FileMonitorFlags.NONE, null);
                let dirMonitorID = dirMonitor.connect("changed", () => {
                    this._refreshTemplates();
                });
                this.templateDirMonitors.push([dirMonitor, dirMonitorID]);
                let submenu = await this._makeTemplateMenu(newbasedir);
                if (submenu) {
                    menu.add(entry);
                    entry.set_submenu(submenu);
                    childDirHasFile = true;
                }
            }
        }
        if (childDirHasFile) {
            return menu
        } else {
            return null;
        }
    }

    getTemplates(template) {
        let data = {};
        data["icon"] = template.get_icon();
        let name = template.get_name();
        let offset = DesktopIconsUtil.getFileExtensionOffset(name, false);
        data["name"] = name.substring(0, offset);
        data["extension"] = name.substring(offset);
        data["file"] = name;
        return data;
    }

    createTemplateMenuEntry(fileinfo) {
        let data = this.getTemplates(fileinfo);
        let entry = new Gtk.MenuItem({"label": data["name"]});
        let action = `this.DesktopManager._newDocument(${data["file"]})`;
            return [entry, action];
    }

    getTemplateFile(name) {
        if (this._templateGFile == null) {
            return null;
        }
        let template = Gio.File.new_for_path(GLib.build_filenamev([this._templateDir, name]));
        if (template.query_exists(null)) {
            return template;
        } else {
            return null;
        }
    }
}
