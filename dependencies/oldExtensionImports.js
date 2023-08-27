const { GLib, Gio, Meta, Clutter } = imports.gi;

const Main = imports.ui.main;
const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();
const DND = imports.ui.dnd;
const AppFavorites = imports.ui.appFavorites;
const GioSSS = Gio.SettingsSchemaSource;
const Signals = imports.signals;
const Config = imports.misc.config;
const ByteArray = imports.byteArray;

var WorkspaceAnimation = null;
try {
    WorkspaceAnimation = imports.ui.workspaceAnimation;
} catch (err) {
    log('Workspace Animation does not exist');
}

const EmulateX11 = Me.imports.emulateX11WindowType;
const VisibleArea = Me.imports.visibleArea;
const GnomeShellOverride = Me.imports.gnomeShellOverride;
const PromiseUtils = Me.imports.utils.promiseUtils;
const FileUtils = Me.imports.utils.fileUtils;
