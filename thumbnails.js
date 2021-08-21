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

const GnomeDesktop = imports.gi.GnomeDesktop;
const GLib = imports.gi.GLib;

var ThumbnailLoader = class {

    constructor(codePath) {
        this._codePath = codePath;
        this._thumbList = [];
        this._thumbnailScriptWatch = null;
        this._running = false;
        this._thumbnailFactory = GnomeDesktop.DesktopThumbnailFactory.new(GnomeDesktop.DesktopThumbnailSize.LARGE);
    }

    _generateThumbnail(file, callback) {
        this._thumbList.push([file, callback]);
        if (!this._running) {
            this._launchNewBuild();
        }
    }

    _launchNewBuild() {
        if (this._thumbList.length == 0) {
            this._running = false;
            return;
        }
        this._running = true;
        let [file, callback] = this._thumbList.shift();
        let argv = [];
        argv.push(GLib.build_filenamev([this._codePath, 'createThumbnail.js']));
        argv.push(file.path);
        let [success, pid] = GLib.spawn_async(null,
                                              argv,
                                              null,
                                              GLib.SpawnFlags.SEARCH_PATH | GLib.SpawnFlags.DO_NOT_REAP_CHILD, null);
        if (this._thumbnailScriptWatch) {
            GLib.source_remove(this._thumbnailScriptWatch);
        }
        this._thumbnailScriptWatch = GLib.child_watch_add(GLib.PRIORITY_DEFAULT, pid, (pid, exitCode) => {
                if (exitCode == 0) {
                    callback();
                } else {
                    print(`Failed to generate thumbnail for ${file.displayName}`);
                }
                GLib.spawn_close_pid(pid);
                GLib.source_remove(this._thumbnailScriptWatch);
                this._thumbnailScriptWatch = null;
                this._launchNewBuild();
                return false;
            }
        );
    }

    canThumbnail(file) {
        return this._thumbnailFactory.can_thumbnail(file.uri,
                                                    file.attributeContentType,
                                                    file.modifiedTime);
    }

    getThumbnail(file, callback) {
        try {
            let thumbnail = this._thumbnailFactory.lookup(file.uri, file.modifiedTime);
            if (thumbnail == null) {
                if (!this._thumbnailFactory.has_valid_failed_thumbnail(file.uri,
                                                                    file.modifiedTime)) {
                    this._generateThumbnail(file, callback);
                }
            }
            return thumbnail;
        } catch(error) {
            print(`Error when asking for a thumbnail for ${file.displayName}: ${error}`);
        }
        return null;
    }
}
