#!/usr/bin/env gjs

/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2022 Sundeep Mediratta (smedius@gmail.com) port to Gtk.app-
 * to communicate over dbus.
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
'use strict';
imports.gi.versions.GnomeDesktop = '3.0';

const GnomeDesktop = imports.gi.GnomeDesktop;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Gtk = imports.gi.Gtk;

var ThumbnailLoader = class {

    constructor(codePath, asDesktop, thumbnailapp) {
        this.mainApp = thumbnailapp;
        this.asDesktop = asDesktop;
        this._timeoutValue = 5000;
        this._codePath = codePath;
        this._thumbList = [];
        this._thumbnailScriptWatch = null;
        this._running = false;
        this._thumbnailFactoryNormal = GnomeDesktop.DesktopThumbnailFactory.new(GnomeDesktop.DesktopThumbnailSize.NORMAL);
        this._thumbnailFactoryLarge = GnomeDesktop.DesktopThumbnailFactory.new(GnomeDesktop.DesktopThumbnailSize.LARGE);
        if (this._thumbnailFactoryLarge.generate_thumbnail_async) {
            this._useAsyncAPI = true;
            print("Detected async api for thumbnails");
        } else {
            this._useAsyncAPI = false;
            print("Failed to detected async api for thumbnails");
        }
        this._dbusAdvertiseUpdate();
        this.mainApp.hold();
        this._sigtermID = GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, 15, () => {
                GLib.source_remove(this._sigtermID);
                this._forcedExit = true;
                if (this._running) {
                    this._proc.force_exit();
                }
                this.mainApp.release();
                return false;
       });
    }

    _dbusAdvertiseUpdate() {
        let updateThumbnail = new Gio.SimpleAction({
            name: 'updateThumbnail',
            parameter_type: new GLib.VariantType('as')
        });
        updateThumbnail.connect('activate', (action, parameter) => {
            let [fileUri, filePath, fileAttributeContentType, fileModifiedTime] = parameter.recursiveUnpack();
            var file = {
                "uri": fileUri,
                "path": filePath,
                "attributeContentType": fileAttributeContentType,
                "modifiedTime": fileModifiedTime
            }
            this._updateThumbnail(file);
        });
        let actionGroup = new Gio.SimpleActionGroup();
        actionGroup.add_action(updateThumbnail);
        let busname = this.mainApp.get_dbus_object_path();
        this._connection = Gio.DBus.session;
        this._dbusConnectionGroupId = this._connection.export_action_group(
            `${busname}/actions`,
            actionGroup
        );
        if (this.asDesktop) {
            this.remoteDingUpdate = Gio.DBusActionGroup.get(
                Gio.DBus.session,
                'com.rastersoft.ding',
                '/com/rastersoft/ding/actions'
            );
        } else {
            this.remoteDingUpdate = Gio.DBusActionGroup.get(
                Gio.DBus.session,
                'com.rastersoft.dingtest',
                '/com/rastersoft/dingtest/actions'
            );
        }
    }
    
    _updateDesktopIcon(file, thumbnail) {
        let thumbnailUpdateVariant = new GLib.Variant('as', [file.uri, thumbnail]);
        this.remoteDingUpdate.activate_action('updateThumbnail', thumbnailUpdateVariant);
    }
    
    _updateThumbnail(file) {
        if (this.canThumbnail(file)) {
            let thumbnail = this.getThumbnail(file);
            if (thumbnail != null) {
                this._updateDesktopIcon(file, thumbnail);
            }
        }
    }

    _generateThumbnail(file, callback) {
        this._thumbList.push([file, callback]);
        if (!this._running) {
            this._launchNewBuild();
        }
    }

    _launchNewBuild() {
        let file, callback;
        do {
            if (this._thumbList.length == 0) {
                this._running = false;
                return;
            }
            // if the file disappeared while waiting in the queue, don't refresh the thumbnail
            [file, callback] = this._thumbList.shift();
            if (Gio.File.new_for_uri(file.uri).query_exists(null)) {
                if (this._thumbnailFactory.has_valid_failed_thumbnail(file.uri, file.modifiedTime)) {
                    if (callback) {
                        callback();
                    }
                    continue;
                } else {
                    break;
                }
            }
        } while(true);
        this._running = true;
        if (this._useAsyncAPI) {
            this._createThumbnailAsync(file, callback);
        } else {
            this._createThumbnailSubprocess(file, callback);
        }
    }

    _createThumbnailAsync(file, callback) {
        this._doCancel = new Gio.Cancellable();
        let modifiedTime = file.modifiedTime;
        this._thumbnailFactory.generate_thumbnail_async(file.uri, file.attributeContentType, this._doCancel, (obj, res) => {
            this._removeTimeout();
            try {
                let thumbnailPixbuf = obj.generate_thumbnail_finish(res);
                this._thumbnailFactoryLarge.save_thumbnail_async(thumbnailPixbuf, file.uri, modifiedTime, this._doCancel, (obj, res) => {
                    obj.save_thumbnail_finish(res);
                    if (callback) {
                        callback();
                    }
                    this._launchNewBuild();
                });
            } catch(e) {
                print(`Error while creating thumbnail: ${e.message}\n${e.stack}`);
                this._createFailedThumbnailAsync(file, modifiedTime, callback);
            }
        });
        this._timeoutID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._timeoutValue, () => {
            print(`Timeout while generating thumbnail for ${file.displayName}`);
            this._timeoutID = 0;
            this._doCancel.cancel();
            this._createFailedThumbnailAsync(file, modifiedTime, callback);
            return false;
        });
    }

    _createFailedThumbnailAsync(file, modifiedTime, callback) {
        this._doCancel = new Gio.Cancellable();
        this._thumbnailFactoryLarge.create_failed_thumbnail_async(file.uri, modifiedTime, this._doCancel, (obj,res) => {
            try {
                obj.create_failed_thumbnail_finish(res);
            } catch(e) {
                print(`Error while creating failed thumbnail: ${e.message}\n${e.stack}`);
            }
            if (callback) {
                callback();
            }
            this._launchNewBuild();
        });
    }

    _createThumbnailSubprocess(file, callback) {
        let args = [];
        args.push(GLib.build_filenamev([this._codePath, 'createThumbnail.js']));
        args.push(file.path);
        this._proc = new Gio.Subprocess({argv: args});
        this._proc.init(null);
        this._proc.wait_check_async(null, (source, result) => {
            this._removeTimeout();
            try {
                let result2 = source.wait_check_finish(result);
                if (result2) {
                    let status = source.get_status();
                    if (status == 0) {
                        if (callback) {
                            callback();
                        }
                    }
                } else {
                    print(`Failed to generate thumbnail for ${file.displayName}`);
                }
            } catch(error) {
                print(`Exception when generating thumbnail for ${file.displayName}: ${error}`);
            }
            this._launchNewBuild();
        });
        this._timeoutID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._timeoutValue, () => {
            print(`Timeout while generating thumbnail for ${file.displayName}`);
            this._timeoutID = 0;
            this._proc.force_exit();
            this._thumbnailFactoryLarge.create_failed_thumbnail(file.uri, file.modifiedTime);
            return false;
        });
    }

    _removeTimeout() {
        if (this._timeoutID != 0) {
            GLib.source_remove(this._timeoutID);
            this._timeoutID = 0;
        }
    }

    canThumbnail(file) {
        let can_thumb = this._thumbnailFactoryLarge.can_thumbnail(file.uri,
                                                                  file.attributeContentType,
                                                                  file.modifiedTime);
        if (can_thumb) {
            return true;
        }
        let thumbnail = this._thumbnailFactoryLarge.lookup(file.uri, file.modifiedTime);
        if (thumbnail == null) {
            thumbnail = this._thumbnailFactoryNormal.lookup(file.uri, file.modifiedTime);
            if (thumbnail == null) {
                return false;
            }
        }
        return true;
    }

    getThumbnail(file) {
        try {
            let thumbnail = this._thumbnailFactoryLarge.lookup(file.uri, file.modifiedTime);
            if (thumbnail == null) {
                if (!this._thumbnailFactory.has_valid_failed_thumbnail(file.uri, file.modifiedTime)) {
                    this._generateThumbnail(file, this._updateThumbnail.bind(this, file));
                }
            }
            return thumbnail;
        } catch(error) {
            print(`Error when asking for a thumbnail for ${file.displayName}: ${error.message}\n${error.stack}`);
        }
        return null;
    }
}

var asDesktop = false;
var codePath;
var ThumbnailLoaderLoaded = null;
var errorFound;

function parseCommandLine(ARGV) {
    if (ARGV.includes('asdesktop')) {
        asDesktop = true;
    }
}

parseCommandLine(ARGV);

const dingThumbnailApp = new Gtk.Application({application_id: asDesktop ? 'com.rastersoft.dingThumbnailer' : 'com.rastersoft.dingTestThumbnailer',
                                     flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE});

dingThumbnailApp.connect('startup', () => {
});

dingThumbnailApp.connect('activate', () => {
    if (!ThumbnailLoaderLoaded) {
        ThumbnailLoaderLoaded = new ThumbnailLoader(codePath, asDesktop, dingThumbnailApp);
    }
});

dingThumbnailApp.connect('command-line', (app, commandLine) => {
    try {
        let argv =[];
        argv = commandLine.get_arguments();
        if (argv.length == 0) {
            codePath = '.';
        } else {
            codePath = argv[0];
        }
        if ( ! commandLine.get_is_remote()) {
            dingThumbnailApp.activate();
        }
        commandLine.set_exit_status(0);
    } catch (e) {
        errorFound = true;
        print( `Error starting Thumbnail.js: ${e.message}\n${e.stack}`);
        commandLine.set_exit_status(1);
    }
});

dingThumbnailApp.run(ARGV);

if (!errorFound) {
    0;
} else {
    1;
}
