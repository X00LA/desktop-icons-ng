import {Extension, DingManager} from './dependencies/extensionImports.js';

let dingManager;
export default class DingExtension extends Extension {
    constructor(metadata) {
        super(metadata);
        this.DesktopIconsUsableArea = null;
    }

    enable() {
        dingManager = new DingManager(this.path);
        dingManager.enable();
        this.DesktopIconsUsableArea = dingManager.DesktopIconsUsableArea;
    }

    disable() {
        dingManager?.disable();
        dingManager = null;
        this.DesktopIconsUsableArea = null;
    }
}
