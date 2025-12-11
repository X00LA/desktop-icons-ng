/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Gtk4 Port Copyright (C) 2022 - 2025 Sundeep Mediratta (smedius@gmail.com)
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

import {Gtk, WebKit} from '../dependencies/gi.js';
import {_} from '../dependencies/gettext.js';
import {WIDGET_API} from '../dependencies/localFiles.js';

export {WebWidgetContext};

/**
 * WebWidgetContext
 *
 * Single runtime for all HTML widgets:
 *  - Owns shared WebKit.WebContext and WebKit.UserContentManager.
 *  - Injects WIDGET_API (window.ding) into all frames.
 *  - Receives script messages ("dingWidget") and parses JSON payloads.
 *  - Delegates semantics to WidgetManager (config, host state, prefs).
 *
 * Lifetime:
 *  - Created lazily by WidgetManager when the first HTML widget is created.
 *  - Destroyed explicitly by WidgetManager when the last HTML widget is removed.
 */
const WebWidgetContext = class {
    constructor(desktopManager, widgetManager) {
        this._desktopManager = desktopManager;
        this._widgetManager = widgetManager;

        this._prefs = desktopManager.Prefs;
        this.Enums = desktopManager.Enums;
        this._mainApp = desktopManager.mainApp;

        this._webContext = null;
        this._userContentManager = null;
        this._scriptHandlerId = 0;

        this._prefsWindow = null;
        this._prefsWebView = null;
        this._prefsInstanceId = null;
    }

    // ---------------------------------------------------------------------
    // Public WebKit runtime access
    // ---------------------------------------------------------------------

    get webContext() {
        this._initWebKitRuntime();
        return this._webContext;
    }

    get userContentManager() {
        this._initWebKitRuntime();
        return this._userContentManager;
    }

    destroy() {
        this.closePreferencesIfAny();

        if (this._userContentManager && this._scriptHandlerId) {
            this._userContentManager.disconnect(this._scriptHandlerId);

            this._scriptHandlerId = 0;
        }

        if (this._userContentManager) {
            this._userContentManager.unregister_script_message_handler(
                'dingWidget',
                null
            );
        }

        this._userContentManager = null;
        this._webContext = null;
    }

    // ---------------------------------------------------------------------
    // Preferences window helpers (called from WidgetManager)
    // ---------------------------------------------------------------------

    /**
     * Open or focus the preferences window for a given instance.
     *
     * Constraints (as per design):
     *  - Only one prefs window at a time (shared runtime).
     *  - Only opens if that instance is currently selected.
     *  - If already open for another instance, closes and reopens for this one.
     *
     * WidgetManager should:
     *  - Call this in response to gear-icon click for the selected widget.
     *  - Call closePreferencesForInstance() or closePreferencesIfForInstance()
     *    when unselecting/destroying the widget.
     *
     * @param {string} instanceId
     * @param {string} prefsUri - ding-widget://... or file://... for prefs.html
     */
    openPreferencesForInstance(instanceId, prefsUri) {
        if (!instanceId || !prefsUri)
            return;

        // Only for currently selected instance
        const selectedId = this._widgetManager.getSelectedInstanceId();
        if (!selectedId || selectedId !== instanceId)
            return;

        if (this._prefsWindow && this._prefsInstanceId === instanceId) {
            this._prefsWindow.present();
            return;
        }

        this.closePreferencesIfAny();

        const inst = this._widgetManager.getInstance(instanceId);
        if (!inst) {
            console.warn(
                'WebWidgetContext.openPreferencesForInstance: no instance',
                instanceId
            );
            return;
        }

        const defaultWidth = 480;
        const defaultHeight = 360;

        const window = new Gtk.Window({
            title: _('Widget Preferences'),
            default_width: defaultWidth,
            default_height: defaultHeight,
        });

        const parentWindow = this._mainApp.get_active_window();
        if (parentWindow)
            window.set_transient_for(parentWindow);

        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
        });

        window.set_child(box);

        const webView = new WebKit.WebView({
            web_context: this.webContext,
            user_content_manager: this.userContentManager,
        });

        box.append(webView);

        this._prefsWindow = window;
        this._prefsWebView = webView;
        this._prefsInstanceId = instanceId;

        // Close handling: clear refs and do not veto close
        window.connect('close-request', () => {
            this._prefsWindow = null;
            this._prefsWebView = null;
            this._prefsInstanceId = null;
            return false;
        });

        // Load prefs URI
        try {
            webView.load_uri(prefsUri);
        } catch (e) {
            console.error(
                'WebWidgetContext: failed to load prefs URI',
                prefsUri,
                e
            );
        }

        window.present();
    }

    closePreferencesForInstance(instanceId) {
        if (!instanceId || instanceId !== this._prefsInstanceId)
            return;

        this.closePreferencesIfAny();
    }

    closePreferencesIfAny() {
        if (!this._prefsWindow)
            return;

        try {
            this._prefsWindow.destroy?.();
        } catch (e) {
            console.error('WebWidgetContext: failed to destroy prefs window:', e);
        }

        this._prefsWindow = null;
        this._prefsWebView = null;
        this._prefsInstanceId = null;
    }

    // ---------------------------------------------------------------------
    // Internal: WebKit runtime setup
    // ---------------------------------------------------------------------

    _initWebKitRuntime() {
        if (this._webContext && this._userContentManager)
            return;

        // Shared WebKit plumbing: one WebContext, one UserContentManager
        this._webContext = new WebKit.WebContext();
        this._userContentManager = new WebKit.UserContentManager();

        const defaultWorld = null; // default JS world

        // Register script message handler for window.ding → "dingWidget"
        try {
            this._userContentManager.register_script_message_handler(
                'dingWidget',
                defaultWorld
            );
        } catch (e) {
            console.error(
                'WebWidgetContext: failed to register dingWidget handler:',
                e
            );
        }

        this._scriptHandlerId = this._userContentManager.connect(
            'script-message-received::dingWidget',
            this._onWidgetScriptMessage.bind(this)
        );

        const whitelist = null;
        const blacklist = null;

        try {
            const userScript = WebKit.UserScript.new(
                WIDGET_API,
                WebKit.UserContentInjectedFrames.ALL_FRAMES,
                WebKit.UserScriptInjectionTime.START,
                whitelist,
                blacklist
            );

            this._userContentManager.add_script(userScript);
        } catch (e) {
            console.error(
                'WebWidgetContext: failed to install WIDGET_API user script:',
                e
            );
        }
    }

    // ---------------------------------------------------------------------
    // Internal: JS API bridge (window.ding)
    // ---------------------------------------------------------------------

    _onWidgetScriptMessage(_manager, jsResult) {
        let jsValue;

        try {
            if (typeof jsResult.get_js_value === 'function')
                jsValue = jsResult.get_js_value();
            else if (typeof jsResult.get_value === 'function')
                jsValue = jsResult.get_value();
            else
                jsValue = jsResult;
        } catch (e) {
            console.error('WebWidgetContext: failed to read widget message:', e);
            return;
        }

        if (jsValue === undefined || jsValue === null)
            return;

        let json = null;

        try {
            if (jsValue.is_string && jsValue.is_string())
                json = jsValue.to_string();
            else if (jsValue.to_json && jsValue.is_object && jsValue.is_object())
                json = jsValue.to_json(0); // stringify objects
            else if (jsValue.to_string)
                json = jsValue.to_string();
        } catch (e) {
            console.error(
                'WebWidgetContext: failed to convert widget message to string:',
                e
            );
            return;
        }

        if (typeof json !== 'string') {
            console.warn(
                'WebWidgetContext: unexpected widget message payload',
                json,
                typeof json,
                'raw jsValue:',
                jsValue,
                'ctor:',
                jsValue?.constructor?.name
            );
            return;
        }

        let payload;
        try {
            payload = JSON.parse(json);
        } catch (e) {
            console.error('WebWidgetContext: invalid widget JSON payload:', e);
            return;
        }

        if (!payload || typeof payload !== 'object')
            return;

        const {
            instanceId,
            type,
            config,
            message,
            requestId,
            mode,
        } = payload;

        // Log messages are always allowed through
        if (type === 'log') {
            console.log(
                'HtmlWidget log:',
                '(instanceId=',
                instanceId,
                ')',
                message
            );
            return;
        }

        if (!instanceId || typeof instanceId !== 'string')
            return;

        const manager = this._widgetManager;
        if (!manager)
            return;

        // Delegate semantics to WidgetManager, reusing its existing helpers.
        switch (type) {
        case 'updateConfig':
            if (config && typeof config === 'object')
                this._widgetManager.updateInstanceConfig(instanceId, config);
            break;

        case 'getConfig': {
            const inst = manager.getInstance(instanceId);
            if (!inst)
                break;

            this._doWidgetGetConfig(instanceId, requestId, inst);
            break;
        }

        case 'hostReady': {
            const inst =
                manager.getInstance(instanceId);

            if (!inst)
                break;

            this._pushFullHostStateForInstance(inst);
            break;
        }

        case 'openPreferences': {
            if (typeof manager.onWidgetOpenPreferences === 'function')
                manager.onWidgetOpenPreferences(instanceId, mode ?? 'widget');
            break;
        }

        case 'closePreferences': {
            if (typeof manager.onWidgetClosePreferences === 'function')
                manager.onWidgetClosePreferences(instanceId, mode ?? 'prefs');
            else
                this.closePreferencesForInstance(instanceId);
            break;
        }

        default:
            // Unknown message type; ignore for now
            break;
        }
    }

    _doWidgetGetConfig(instanceId, requestId, inst) {
        const host = inst.host;
        if (!host || !host.webView)
            return;

        const webView = host.webView;

        const reply = {
            _dingInternal: true,
            requestId,
            config: inst.config || {},
        };

        const script = `window.postMessage(${JSON.stringify(reply)}, "*");`;

        try {
            webView.evaluate_javascript(
                script,
                -1,
                null,
                null,
                null,
                (wv, res) => {
                    try {
                        wv.evaluate_javascript_finish(res);
                    } catch (e) {
                        console.error(
                            'WebWidgetContext: failed to finish config reply JS:',
                            e
                        );
                    }
                }
            );
        } catch (e) {
            console.error('WebWidgetContext: failed to send config reply:', e);
        }
    }

    _debugHostState(op, inst, patch) {
        if (!(this.Enums.WIDGET_MANAGER_DEBUG &
             this.Enums.WidgetManagerDebugFlags.HOST_STATE))
            return;

        const id = inst?.instanceId ?? '<none>';
        console.log('WebWidgetContext[host-state]', op, 'id=', id, 'patch=', patch);
    }

    _pushFullHostStateForInstance(inst) {
        if (!inst || inst.kind !== 'html' || !inst.host)
            return;

        const state = this._widgetManager.computeHostStateForInstance(inst);
        this._debugHostState('full', inst, state);
        inst.host.setHostStatePatch(state);
    }

    updateHtmlWidgetSelected(inst, selected) {
        const patch = {selected};
        this._debugHostState('selected', inst, patch);
        inst.host.setHostStatePatch(patch);
    }

    updateHtmlWidgetAnimation(inst, reducedMotion) {
        const patch = {reducedMotion};
        this._debugHostState('reducedMotion', inst, patch);
        inst.host.setHostStatePatch(patch);
    }

    updateHtmlWidgetLayer(inst, onTop) {
        const patch = {editMode: !!onTop};
        this._debugHostState('editMode', inst, patch);
        inst.host.setHostStatePatch(patch);
    }

    updateHtmlWidgetTheme(inst, theme) {
        const patch = {theme};
        this._debugHostState('theme', inst, patch);
        inst.host.setHostStatePatch(patch);
    }
};

