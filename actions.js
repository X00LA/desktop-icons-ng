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

const Gio = imports.gi.Gio;
const Gtk = imports.gi.Gtk;

var Actions = class {
    constructor(app, desktopManager) {
        this._app = app;
        this._desktopManager = desktopManager;

        let newAction = function(name, f) {
            let action = new Gio.SimpleAction({name: name});
            action.connect('activate', f);
            this._app.add_action(action);
        }.bind(this);

        newAction("multiopen", () => {
            for (let fileItem of this._desktopManager.getCurrentSelection(false)) {
                fileItem.unsetSelected();
                fileItem.doOpen() ;
            }
        });

        newAction("openwith", () => {
            let fileItems = this._desktopManager.getCurrentSelection(false);
            if (fileItems) {
                let mimetype = Gio.content_type_guess(fileItems[0].fileName, null)[0];
                let chooser = Gtk.AppChooserDialog.new_for_content_type(null,
                                                                        Gtk.DialogFlags.MODAL + Gtk.DialogFlags.USE_HEADER_BAR,
                                                                        mimetype);
                chooser.show_all();
                let retval = chooser.run();
                chooser.hide();
                if (retval == Gtk.ResponseType.OK) {
                    let appInfo = chooser.get_app_info();
                    if (appInfo) {
                        let fileList = [];
                        for (let item of fileItems) {
                            fileList.push(item.file);
                        }
                        appInfo.launch(fileList, null);
                    }
                }
            }
        });

        newAction("discreteGPU", (fileItem) => {
            fileItem.doDiscreteGPU();
        });

        newAction("cut", () => {
            this._getClipboardText(false);
        });

        newAction("copy", () => {
            this._getClipboardText(true);
        });

        newAction("dotrash", () => {
            const selection = this._desktopManager.getCurrentSelection(true, false);

            if (selection.length) {
                DBusUtils.NautilusFileOperations2Proxy.TrashURIsRemote(selection,
                    DBusUtils.NautilusFileOperations2Proxy.platformData(),
                    (source, error) => {
                        if (error)
                            throw new Error('Error trashing files on the desktop: ' + error.message);
                    }
                );
            }
        });

        newAction("deletepermanently", () => {
            const toDelete = this._desktopManager.getCurrentSelection(true, false);

            if (!toDelete.length) {
                return;
            }

            DBusUtils.NautilusFileOperations2Proxy.DeleteURIsRemote(toDelete,
                DBusUtils.NautilusFileOperations2Proxy.platformData(),
                (_source, error) => {
                    if (error)
                        throw new Error('Error deleting files on the desktop: ' + error.message);
                });
        })
    }

    _getClipboardText(isCopy) {
        let selection = this._desktopManager.getCurrentSelection(true);
        if (selection) {
            let atom = Gdk.Atom.intern('CLIPBOARD', false);
            let clipboard = Gtk.Clipboard.get(atom);
            let text = 'x-special/nautilus-clipboard\n' + (isCopy ? 'copy' : 'cut') + '\n';
            for (let item of selection) {
                text += item + '\n';
            }
            clipboard.set_text(text, -1);
        }
    }
}
