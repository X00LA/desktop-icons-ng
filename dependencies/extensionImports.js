import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';


import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as WorkspaceAnimation from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';

import {DingManager} from './dingManager.js';
import * as EmulateX11 from './emulateX11WindowType.js';
import * as VisibleArea from './visibleArea.js';
import * as GnomeShellOverride from './gnomeShellOverride.js';
import * as PromiseUtils from './utils/promiseUtils.js';
import * as FileUtils from './utils/fileUtils.js';

export {
    GLib,
    Clutter,
    Gio,
    Meta,
    Main,
    ExtensionState,
    Extension,
    Config,
    DND,
    AppFavorites,
    DingManager,
    EmulateX11,
    VisibleArea,
    GnomeShellOverride,
    PromiseUtils,
    FileUtils,
    WorkspaceAnimation
};
