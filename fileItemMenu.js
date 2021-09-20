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

const DBusUtils = imports.dbusUtils;
const Gtk = imports.gi.Gtk;

const TemplatesScriptsManager = imports.templatesScriptsManager;
const DesktopIconsUtil = imports.desktopIconsUtil;
const Prefs = imports.preferences;

const Gettext = imports.gettext.domain('ding');

const _ = Gettext.gettext;

var FileItemMenu = class {
    constructor(desktopManager) {
        this._desktopManager = desktopManager;
        this._scriptsMonitor = new TemplatesScriptsManager.TemplatesScriptsManager(
            DesktopIconsUtil.getScriptsDir(),
            TemplatesScriptsManager.TemplatesScriptsManagerFlags.ONLY_EXECUTABLE,
            this._onScriptClicked.bind(this));

    }

    _onScriptClicked(menuItemPath) {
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
        execline += `'${menuItemPath}'"`;
        DesktopIconsUtil.spawnCommandLine(execline);
    }

    _addElementToMenu(label, action = null) {
        let element = new Gtk.MenuItem({label: label});
        this._menu.add(element);
        if (action) {
            element.connect('activate', action);
        }
        return element;
    }

    _addSeparator() {
        this._menu.add(new Gtk.SeparatorMenuItem());
    }

    showMenu(fileItem, event) {

        let selectedItemsNum = this._desktopManager.getNumberOfSelectedItems();

        this._menu = new Gtk.Menu();
        this._menu.connect('hide', () => {
            this._menu.destroy();
            this._menu = null;
        });

        this._addElementToMenu(
            selectedItemsNum > 1 ? _("Open All...") : _("Open"),
            () => {this._desktopManager.doMultiOpen();}
        );

        let submenu = this._scriptsMonitor.createMenu();
        if (submenu !== null) {
            this._addElementToMenu(_("Scripts")).set_submenu(submenu);
            this._addSeparator();
        }

        // fileExtra == NONE

        if (fileItem.isAllSelectable) {
            if (!fileItem.isDirectory) {
                this._addElementToMenu(
                    selectedItemsNum > 1 ? _("Open All With Other Application...") : _("Open With Other Application"),
                    () => {this._desktopManager.doOpenWith();}
                ).set_sensitive(selectedItemsNum > 0);

                if (DBusUtils.discreteGpuAvailable && fileItem.trustedDesktopFile) {
                    this._addElementToMenu(
                        _('Launch using Dedicated Graphics Card'),
                        () => {this._doDiscreteGpu();}
                    );
                }
            }

            this._addSeparator();

            let allowCutCopyTrash = this._desktopManager.checkIfSpecialFilesAreSelected();
            this._addElementToMenu(
                _('Cut'),
                () => {this._desktopManager.doCut();}
            ).set_sensitive(!allowCutCopyTrash);

            this._addElementToMenu(
                _('Copy'),
                () => {this._desktopManager.doCopy();}
            ).set_sensitive(!allowCutCopyTrash);

            if (fileItem.canRename() && (selectedItemsNum == 1)) {
                this._addElementToMenu(
                    _('Rename…'),
                    () => {this._doRename();}
                );
            }

            this._addElementToMenu(
                _('Move to Trash'),
                () => {this._desktopManager.doTrash();}
            ).set_sensitive(!allowCutCopyTrash);

            if (Prefs.nautilusSettings.get_boolean('show-delete-permanently')) {
                this._addElementToMenu(
                    _('Delete permanently'),
                    () => {this._desktopManager.doDeletePermanently();}
                ).set_sensitive(!allowCutCopyTrash);
            }

            if (fileItem.isValidDesktopFile && !this._desktopManager.writableByOthers && !fileItem.writableByOthers && (selectedItemsNum == 1 )) {
                this._addSeparator();
                this._addElementToMenu(
                    fileItem.trustedDesktopFile ? _("Don't Allow Launching") : _("Allow Launching"),
                    () => {this._onAllowDisallowLaunchingClicked();}
                );
            }
        }

        // fileExtra == TRASH

        if (fileItem.isTrash) {
            this._addSeparator();
            this._addElementToMenu(
                _('Empty Trash'),
                () => {this._desktopManager.doEmptyTrash();}
            );
        }

        // fileExtra == EXTERNAL_DRIVE

        if (fileItem.isDrive) {
            this._addSeparator();
            if (fileItem.canEject) {
                this._addElementToMenu(
                    _('Eject'),
                    () => {this._eject();}
                );
            }
            if (fileItem.canUnmount) {
                this._addElementToMenu(
                    _('Unmount'),
                    () => {this._unmount();}
                );
            }
        }

        this._addSeparator();

        if ( (!this._desktopManager.checkIfSpecialFilesAreSelected()) && (selectedItemsNum >= 1 )) {
            this._addElementToMenu(
                _("Extract Here"),
                () => {this._desktopManager.extractFileFromSelection(true);}
            );
            this._addElementToMenu(
                _("Extract To..."),
                () => {this._desktopManager.extractFileFromSelection();}
            );

            this._addElementToMenu(
                _('Send to...'),
                () => {this._desktopManager.extractFileFromSelection();}
            );

            this._addElementToMenu(
                Gettext.ngettext('Compress {0} file', 'Compress {0} files', selectedItemsNum).replace('{0}', selectedItemsNum),
                () => {this._desktopManager.doCompressFilesFromSelection();});


            this._addElementToMenu(
                Gettext.ngettext('New Folder with {0} item', 'New Folder with {0} items' , selectedItemsNum).replace('{0}', selectedItemsNum),
                () => {this._desktopManager.doNewFolderFromSelection(this._savedCoordinates, this);}
            );

            this._addSeparator();
        }

        this._addElementToMenu(
            selectedItemsNum > 1 ? _('Common Properties') : _('Properties'),
            () => {this._onPropertiesClicked();}
        );

        this._addSeparator();

        this._addElementToMenu(
            selectedItemsNum > 1 ? _('Show All in Files') : _('Show in Files'),
            () => {this._onShowInFilesClicked();}
        );


        if (fileItem.isDirectory && (fileItem.path != null) && (selectedItemsNum == 1)) {
            this._addElementToMenu(
                _('Open in Terminal'),
                () => {this._onOpenTerminalClicked();}
            );
        }

        this._menu.show_all();
        this._menu.popup_at_pointer(event);
    }

    _onPropertiesClicked() {
        let propertiesFileList = this._desktopManager.getCurrentSelection(true);
        DBusUtils.FreeDesktopFileManagerProxy.ShowItemPropertiesRemote(propertiesFileList, '',
            (result, error) => {
                if (error)
                    log('Error showing properties: ' + error.message);
            }
        );
    }

    _onShowInFilesClicked() {
        let showInFilesList = this._desktopManager.getCurrentSelection(true);
        DBusUtils.FreeDesktopFileManagerProxy.ShowItemsRemote(showInFilesList, '',
            (result, error) => {
                if (error)
                    log('Error showing file on desktop: ' + error.message);
            }
        );
    }

    _eject() {
        if (this._currentFileItem) {
            this._currentFileItem.eject();
        }
    }

    _unmount() {
        if (this._currentFileItem) {
            this._currentFileItem.unmount();
        }
    }

    _doRename() {
        if (this._currentFileItem) {
            this._currentFileItem.doRename();
        }
    }

    _doDiscreteGpu() {
        if (this._currentFileItem) {
            this._currentFileItem.doDiscreteGpu();
        }
    }

    _onAllowDisallowLaunchingClicked() {
        if (this._currentFileItem) {
            this._currentFileItem.onAllowDisallowLaunchingClicked();
        }
    }
}
