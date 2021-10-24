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
const GLib = imports.gi.GLib;

const DBusUtils = imports.dbusUtils;
const DesktopIconsUtil = imports.desktopIconsUtil;
const Prefs = imports.preferences;

const Gettext = imports.gettext.domain('ding');

const _ = Gettext.gettext;

var Actions = class {
    constructor(app, desktopManager) {
        this._app = app;
        this._desktopManager = desktopManager;
        this._currentFileItem = null;

        let newAction = function(name, f) {
            let action = new Gio.SimpleAction({name: name});
            action.connect('activate', f);
            this._app.add_action(action);
        }.bind(this);

        let newActionWithStringParameter = function(name, f) {
            let action = new Gio.SimpleAction({name: name, parameter_type: GLib.VariantType.new('s')});
            action.connect('activate', f);
            this._app.add_action(action);
        }.bind(this);

        newAction("multiopen", () => {
            for (let fileItem of this._desktopManager.getCurrentSelection(false)) {
                fileItem.unsetSelected();
                fileItem.doOpen() ;
            }
        });

        newAction("openWith", () => {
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

        newAction("discreteGPU", () => {
            if (this._currentFileItem) {
                this._currentFileItem.doDiscreteGPU();
            }
        });

        newAction("doCut", () => {
            this._getClipboardText(false);
        });

        newAction("doCopy", () => {
            this._getClipboardText(true);
        });

        newAction("doTrash", () => {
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

        newAction("deletePermanently", () => {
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
        });

        newAction("doUndo", () => {
            DBusUtils.NautilusFileOperations2Proxy.UndoRemote(
                DBusUtils.NautilusFileOperations2Proxy.platformData(),
                (result, error) => {
                    if (error)
                        throw new Error('Error performing undo: ' + error.message);
                }
            );
        });

        newAction("doRedo", () => {
            DBusUtils.NautilusFileOperations2Proxy.RedoRemote(
                DBusUtils.NautilusFileOperations2Proxy.platformData(),
                (result, error) => {
                    if (error)
                        throw new Error('Error performing redo: ' + error.message);
                }
            );
        });

        newAction("doPaste", () => {
            let atom = Gdk.Atom.intern('CLIPBOARD', false);
            let clipboard = Gtk.Clipboard.get(atom);
            clipboard.request_text((clipboard, text) => {
                let [valid, is_cut, files] = this._desktopManager.parseClipboardText(text);
                if (!valid) {
                    return;
                }

                let desktopDir = DesktopIconsUtil.getDesktopDir().get_uri();
                if (is_cut) {
                    DBusUtils.NautilusFileOperations2Proxy.MoveURIsRemote(files, desktopDir,
                        DBusUtils.NautilusFileOperations2Proxy.platformData(),
                        (result, error) => {
                            if (error)
                                throw new Error('Error moving files: ' + error.message);
                        }
                    );
                } else {
                    DBusUtils.NautilusFileOperations2Proxy.CopyURIsRemote(files, desktopDir,
                        DBusUtils.NautilusFileOperations2Proxy.platformData(),
                        (result, error) => {
                            if (error)
                                throw new Error('Error copying files: ' + error.message);
                        }
                    );
                }
            });
        });

        newAction("doRename", () => {
            if (this._currentFileItem) {
                this._desktopManager.doRename(this._currentFileItem, false);
            }
        });

        newAction("allowDisallowLaunching", () => {
            if (this._currentFileItem) {
                this._currentFileItem.onAllowDisallowLaunchingClicked();
            }
        });

        newAction("doEmptyTrash", () => {
            DBusUtils.NautilusFileOperations2Proxy.EmptyTrashRemote(
                true,
                DBusUtils.NautilusFileOperations2Proxy.platformData(),
                (source, error) => {
                    if (error)
                        throw new Error('Error trashing files on the desktop: ' + error.message);
            });
        });

        newAction("eject", () => {
            if (this._currentFileItem) {
                this._currentFileItem.eject();
            }
        });

        newAction("unmount", () => {
            if (this._currentFileItem) {
                this._currentFileItem.unmount();
            }
        });

        newAction("extractHere", () => {
            this._extractFileFromSelection(true);
        });

        newAction("extractTo", () => {
            this._extractFileFromSelection(false);
        });

        newAction("mailTo", () => {
            if (this._desktopManager.checkIfDirectoryIsSelected()) {
                let WindowError = new ShowErrorPopup.ShowErrorPopup(_("Can not email a Directory"),
                                                                    _("Selection includes a Directory, compress the directory to a file first."),
                                                                    null,
                                                                    false);
                WindowError.run();
                return;
            }
            let xdgEmailCommand = [];
            xdgEmailCommand.push('xdg-email')
            for (let fileItem of this._desktopManager.getCurrentSelection(false)) {
                fileItem.unsetSelected;
                xdgEmailCommand.push('--attach');
                xdgEmailCommand.push(fileItem.file.get_path());
            }
            DesktopIconsUtil.trySpawn(null, xdgEmailCommand);
        });

        newAction("doCompress", () => {
            let compressFileItems = this._desktopManager.getCurrentSelection(true);
            this._desktopManager.unselectAll();
            let desktopFolder = DesktopIconsUtil.getDesktopDir().get_uri();
            if (desktopFolder) {
                DBusUtils.GnomeArchiveManagerProxy.CompressRemote(compressFileItems, desktopFolder, true,
                    (result, error) => {
                        if (error) {
                            throw new Error('Error compressing files: ' + error.message);
                        }
                    }
                );
            }
        });

        newAction("newFolderFromSelection", () => {
            if (this._currentFileItem) {
                let newFolderFileItems = this._desktopManager.getCurrentSelection(true);
                this._desktopManager.unselectAll();
                this._currentFileItem.removeFromGrid(true);
                let newFolder = this._desktopManager.doNewFolder(this._currentFileItem.savedCoordinates);
                if (newFolder) {
                    DBusUtils.NautilusFileOperations2Proxy.MoveURIsRemote(
                        newFolderFileItems, newFolder,
                        DBusUtils.NautilusFileOperations2Proxy.platformData(),
                        (result, error) => {
                            if (error) {
                                throw new Error('Error moving files: ' + error.message);
                            }
                        }
                    );
                }
            }
        });

        newAction("showProperties", () => {
            let propertiesFileList = this._desktopManager.getCurrentSelection(true);
            DBusUtils.FreeDesktopFileManagerProxy.ShowItemPropertiesRemote(propertiesFileList, '',
                (result, error) => {
                    if (error)
                        log('Error showing properties: ' + error.message);
                }
            );
        });

        newAction("showInFiles", () => {
            let showInFilesList = this._desktopManager.getCurrentSelection(true);
            DBusUtils.FreeDesktopFileManagerProxy.ShowItemsRemote(showInFilesList, '',
                (result, error) => {
                    if (error)
                        log('Error showing file on desktop: ' + error.message);
                }
            );
        });

        newAction("openInTerminal", () => {
            let fileList = this._desktopManager.getCurrentSelection(false);
            DesktopIconsUtil.launchTerminal(fileList[0].path, null);
        });

        newAction("newFolder", () => {
            this._desktopManager.doNewFolder();
        });

        newAction("selectAll", () => {
            this._desktopManager.selectAll();
        });

        newAction("openDesktopInFiles", () => {
            Gio.AppInfo.launch_default_for_uri_async(DesktopIconsUtil.getDesktopDir().get_uri(),
                null, null,
                (source, result) => {
                    try {
                        Gio.AppInfo.launch_default_for_uri_finish(result);
                    } catch (e) {
                       log('Error opening Desktop in Files: ' + e.message);
                    }
                }
            );
        });
        newAction("openDesktopInTerminal", () => {
            let desktopPath = DesktopIconsUtil.getDesktopDir().get_path();
            DesktopIconsUtil.launchTerminal(desktopPath, null);
        });

        newAction("setBackground", () => {
            let desktopFile = Gio.DesktopAppInfo.new('gnome-background-panel.desktop');
            desktopFile.launch([], null);
        });

        newAction("setDisplaySettings", () => {
            let desktopFile = Gio.DesktopAppInfo.new('gnome-display-panel.desktop');
            desktopFile.launch([], null);
        });

        newAction("setDINGSettings", () => {
            Prefs.showPreferences()
        });

        newActionWithStringParameter("launchScript", (action, menuItemPathVariant) => {
            let pathList = [];
            let uriList = [];
            for (let item of this._desktopManager.getCurrentSelection(false) ) {
                if (!item.isSpecial) {
                    pathList.push("'" + item.file.get_path() + "\n'");
                    uriList.push("'" + item.file.get_uri() + "\n'");
                }
            }
            pathList = pathList.join("");
            uriList = uriList.join("");
            let deskTop = "'" + DesktopIconsUtil.getDesktopDir().get_uri() + "'";
            let execline = `/bin/bash -c "`;
            execline += `NAUTILUS_SCRIPT_SELECTED_FILE_PATHS=${pathList} `;
            execline += `NAUTILUS_SCRIPT_SELECTED_URIS=${uriList} `;
            execline += `NAUTILUS_SCRIPT_CURRENT_URI=${deskTop} `;
            execline += `'${menuItemPathVariant.get_string()[0]}'"`;
            DesktopIconsUtil.spawnCommandLine(execline);
        });

        newActionWithStringParameter("newDocument", (action, templateVariant) => {
            print(templateVariant);
            let file = Gio.File.new_for_path(templateVariant.get_string()[0]);
            if ((file == null) || (!file.query_exists(null))) {
                return;
            }
            let counter = 0;
            let fullName = file.get_basename();
            let offset = DesktopIconsUtil.getFileExtensionOffset(fullName, false);
            let name = fullName.substring(0, offset);
            let extension = fullName.substring(offset);

            let finalName = `${name}${extension}`;
            let destination;
            do {
                if (counter != 0) {
                    finalName = `${name} ${counter}${extension}`
                }
                destination = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP), finalName]));
                counter++;
            } while(destination.query_exists(null));
            try {
                file.copy(destination, Gio.FileCopyFlags.NONE, null, null);
                let info = new Gio.FileInfo();
                info.set_attribute_string('metadata::nautilus-drop-position', `${this._clickX},${this._clickY}`);
                info.set_attribute_string('metadata::nautilus-icon-position', '');
                destination.set_attributes_from_info(info, Gio.FileQueryInfoFlags.NONE, null);
            } catch(e) {
                print(`Failed to create template ${e.message}: ${e.stack}`);
            }
        });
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

    _extractFileFromSelection(extractHere) {
        let extractFileItem = '';
        let folder = ''
        for (let fileItem of this._desktopManager.getCurrentSelection(false)) {
            extractFileItem = fileItem.file.get_uri();
            fileItem.unsetSelected();
        }
        if (extractHere) {
            folder = DesktopIconsUtil.getDesktopDir().get_uri();
        } else {
            let dialog = new Gtk.FileChooserDialog({title: _('Select Extract Destination')});
            dialog.set_action(Gtk.FileChooserAction.SELECT_FOLDER);
            dialog.add_button(_('Cancel'), Gtk.ResponseType.CANCEL);
            dialog.add_button(_('Select'), Gtk.ResponseType.ACCEPT);
            DesktopIconsUtil.windowHidePagerTaskbarModal(dialog, true);
            let response = dialog.run();
            if (response === Gtk.ResponseType.ACCEPT) {
                folder = dialog.get_uri();
            }
            dialog.destroy();
        }
        if (folder) {
            DBusUtils.GnomeArchiveManagerProxy.ExtractRemote(extractFileItem, folder, true,
                (result, error) => {
                    if (error) {
                        throw new Error('Error extracting files: ' + error.message);
                    }
                }
            );
        }
    }

    set currentFileItem(item) {
        this._currentFileItem = item;
    }
}
