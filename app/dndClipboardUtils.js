/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2025 Sergio Costas <rastersoft@gmail.com>
 * Some pieces Copyright (C) Sundeep Mediratta (smedius@gmail.com)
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

const Enums = imports.enums;
const GLib = imports.gi.GLib;
const Gdk = imports.gi.Gdk;
const Gio = imports.gi.Gio;
const FileUtils = imports.fileUtils;

function manageCutCopy(action) {
    const uriList = fillDragDataGet(Enums.DndTargetInfo.TEXT_URI_LIST, action.fileList);
    if (!uriList?.length)
        return;

    let clipboard = Gdk.Display.get_default().get_clipboard();
    const textCoder = new TextEncoder();

    let content = action.copy ? 'copy\n' : 'cut\n';
    content += uriList?.replaceAll('\r', '').trim();
    const encodedUriList = textCoder.encode(uriList);

    const gnomeContentProvider = Gdk.ContentProvider.new_for_bytes(Enums.DndTargetInfo.GNOME_CLIPBOARD,
        textCoder.encode(content));
    const textUriListContentProvider = Gdk.ContentProvider.new_for_bytes(Enums.DndTargetInfo.URI_LIST,
        encodedUriList);

    const clipboardContentProvider = Gdk.ContentProvider.new_union([
        gnomeContentProvider,
        textUriListContentProvider,
    ]);
    clipboard.set_content(clipboardContentProvider);
}

async function readClipboard(mimetypes) {
    let clipboard = Gdk.Display.get_default().get_clipboard();
    const formats = clipboard.get_formats();
    if (!formats) {
        return null;
    }
    for (let mimetype of mimetypes) {
        if (!formats.contain_mime_type(mimetype)) {
            continue;
        }
        try {
            let success = await clipboard.read_async_promise([mimetype], GLib.PRIORITY_DEFAULT, null);
            let bytes = await FileUtils.readAll(success[0]);
            return {"mimetype": mimetype, "data": bytes};
        } catch(e) {
            console.log(`Exception while reading clipboard media-type "${mimetype}": ${e.message}\n${e.stack}`);
        }
    }
    return null;
}

function processFileList(mimetype, data) {
    const decoder = new TextDecoder();
    const content = decoder.decode(data);
    print(content);
    const retval = {"action": null, "files": []}
    switch(mimetype) {
    case Enums.DndTargetInfo.GNOME_CLIPBOARD:
        let [action, ...clipboarFiles] = content.split('\n');
        retval.action = action;
        clipboarFiles.forEach(file => {
            let file2 = file.replace('\r', '').trim();
            if (file2 != '') {
                retval.files.push(file2);
            }
        });
        break;
    case Enums.DndTargetInfo.DING_ICON_LIST:
    case Enums.DndTargetInfo.TEXT_URI_LIST:
        let uriFiles = content.split('\n');
        retval.action = 'copy';
        uriFiles.forEach(file => {
            let file2 = file.replace('\r', '').trim();
            if (file2 != '') {
                retval.files.push(file2);
            }
        });
        break;
    case Enums.DndTargetInfo.GNOME_ICON_LIST:
        let gnomeFiles = content.split('\n');
        retval.action = 'copy';
        gnomeFiles.forEach(file => {
            let file2 = file.split('\r')[0].trim();
            if (file2 != '') {
                retval.files.push(file2);
            }
        });
        break;
    }
    return retval;
}

function fillDragDataGet(target, fileList) {
    if (!fileList)
        return null;

    let uriList = '';

    switch (target) {
        case Enums.DndTargetInfo.GNOME_ICON_LIST:
            for (let fileItem of fileList) {
                uriList += fileItem.uri;
                const coordinates = fileItem.getCoordinates();
                if (coordinates !== null) {
                    uriList += `\r${coordinates[0]}:${coordinates[1]}:${coordinates[2] - coordinates[0] + 1}:${coordinates[3] - coordinates[1] + 1}`;
                }
                uriList += '\r\n';
            }
            return uriList;
        case Enums.DndTargetInfo.DING_ICON_LIST:
        case Enums.DndTargetInfo.TEXT_URI_LIST:
            uriList = fileList.map(f => f.uri).join('\r\n');
            uriList += '\r\n';
            return uriList;
    }
    return null;
}

function loadDragData({fileList, specialFilesSelected}) {
    const textCoder = new TextEncoder();

    const uriList = fillDragDataGet(Enums.DndTargetInfo.DING_ICON_LIST, fileList);
    if (!uriList) {
        return null;
    }
    const encodedUriList = textCoder.encode(uriList);
    const dingContentProvider = Gdk.ContentProvider.new_for_bytes(Enums.DndTargetInfo.DING_ICON_LIST,
        encodedUriList);

    if (specialFilesSelected) {
        return dingContentProvider;
    }

    const gnomeUriList = fillDragDataGet(Enums.DndTargetInfo.GNOME_ICON_LIST, fileList);
    if (!gnomeUriList) {
        return null;
    }
    const gnomeContentProvider = Gdk.ContentProvider.new_for_bytes(Enums.DndTargetInfo.GNOME_ICON_LIST,
        textCoder.encode(gnomeUriList));

    const textPathList = fillDragDataGet(Enums.DndTargetInfo.TEXT_PLAIN, fileList);
    if (!textPathList) {
        return null;
    }
    const encodedPathList = textCoder.encode(textPathList);

    const textUriListContentProvider = Gdk.ContentProvider.new_for_bytes(Enums.DndTargetInfo.URI_LIST,
        encodedUriList);
    const textListContentProvider = Gdk.ContentProvider.new_for_bytes(Enums.DndTargetInfo.TEXT_PLAIN,
        encodedPathList);
    const textUtf8ListContentProvider = Gdk.ContentProvider.new_for_bytes(Enums.DndTargetInfo.TEXT_PLAIN_UTF8,
        encodedPathList);

    return Gdk.ContentProvider.new_union([
        dingContentProvider,
        gnomeContentProvider,
        textUriListContentProvider,
        textListContentProvider,
        textUtf8ListContentProvider,
    ]);
}


async function manageIconDrop(fileItem, drop, x, y) {

    let gdkDropAction = drop.get_actions();
    if (!Gdk.DragAction.is_unique(gdkDropAction)) {
        if (((gdkDropAction & Gdk.DragAction.COPY) != 0) && ((gdkDropAction & Gdk.DragAction.MOVE) != 0)) {
            gdkDropAction = Gdk.DragAction.ASK;
        }
    }
    let gdkReturnAction = Gdk.DragAction.COPY;

    const gdkDropFormats = drop.get_formats();
    if (gdkDropFormats.contain_mime_type(Enums.DndTargetInfo.DING_ICON_LIST)) {
        try {
            const data = await drop.read_value_async_promise(GLib.Bytes.$gtype, GLib.PRIORITY_DEFAULT, null);
            print(data.get_files());
        } catch(e) {
            print(e);
        }
    }

    try {
        const [dropData, mimetype] = await drop.read_async_promise(Enums.MIME_TYPES, GLib.PRIORITY_DEFAULT, null);

        const data = await FileUtils.readAll(dropData);
        const textDecoder = new TextDecoder();
        print(`Doing ${mimetype}`);
        print(textDecoder.decode(data));
        print("Done");
/*            const data = dropData.
            switch(mimetype) {
            case DndTargetInfo.DING_ICON_LIST:

            }*/

            return false;
            if (!dropData || !acceptFormat) {
                drop.finish(0);
                this._receiveLeave();
                return false;
            }

            gdkReturnAction = await fileItem.receiveDrop(dropData, acceptFormat, gdkDropAction);
            if (gdkReturnAction) {
                drop.finish(gdkReturnAction);
                this._receiveLeave();
                return true;
            } else {
                drop.finish(0);
                this._receiveLeave();
                return false;
            }
    } catch (e) {
        console.error(e);
        drop.finish(0);
        this._receiveLeave();
    }
    return false;
}

function makeFileListFromSelection(dropData, acceptFormat) {
    if (!dropData) {
        return null;
    }
    if (acceptFormat === Enums.DndTargetInfo.TEXT_PLAIN) {
        return null;
    }

    let fileList;

    if (acceptFormat === Enums.DndTargetInfo.GNOME_ICON_LIST) {
        fileList = GLib.Uri.list_extract_uris(dropData);
    } else if (acceptFormat === Enums.DndTargetInfo.DING_ICON_LIST) {
        fileList = dropData.get_files().map(f => f.get_uri());
    } else {
        fileList = dropData.split('\n').map(f => {
            if (GLib.Uri.peek_scheme(f))
                return f;
            else
                return GLib.filename_to_uri(f, null);
        });
    }

    // filename_to_uri can return null
    fileList = fileList.filter(f => {
        if (!f) {
            return false;
        } else {
            return true;
        }
    });

    if (fileList && fileList.length) {
        return fileList;
    } else {
        return null;
    }
}