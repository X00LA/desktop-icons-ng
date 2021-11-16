/* GsConnect Proxy
 *
 * Copyright (C) 2021 Sundeep Mediratta (smedius@gmail.com)
 * Translation to javascript of python file with tweaks for DING
 * Based on nautilus-gsconnect.py - A Nautilus extension for sending files via GSConnect by Andy Holmes
 * A great deal of credit and appreciation is owed to the indicator-kdeconnect
 * developers for the sister Python script 'kdeconnect-send-nautilus.py':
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
const GLib = imports.gi.GLib;

var GsConnectProxyInterface =  class {
    constructor() {
        this.gsConnectDevices = {};
        this.gsConnectServiceName = 'org.gnome.Shell.Extensions.GSConnect';
        this.gsConnectServicePath = '/org/gnome/Shell/Extensions/GSConnect';
        this.gsConnectMenu = null;
        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION,
            Gio.DBusProxyFlags.DO_NOT_AUTO_START,
            null,
            this.gsConnectServiceName,
            this.gsConnectServicePath,
            'org.freedesktop.DBus.ObjectManager',
            null,
            this._startGsConnectService.bind(this),
        );
        this._createSendAction();
    }

    _startGsConnectService(proxy, res) {
        Gio.DBusProxy.new_for_bus_finish(res);
        this.gsConnectProxy = proxy;
        this.gsConnectProxy.connect('notify::g-name-owner', this._on_name_owner_changed.bind(this))
        this.gsConnectProxy.connect('g-signal', this._on_g_signal.bind(this))
    }

    _on_g_signal(proxy, sender_name, signal_name, parameters) {
        // Wait until the service is ready
        if (! this.gsConnectproxy.get_name_owner()) {
            return;
        }
        let objects = parameters.unpack();
        if (signal_name == 'InterfacesAdded') {
            for ( let [object_path, props] of Object.entries(objects)) {
                props = props['org.gnome.Shell.Extensions.GSConnect.Device'];
                let action = Gio.DBusActionGroup.get(this.gsConnectProxy.get_connection(), this.gsConnectServiceName, object_path);
                this.gsConnectDevices[object_path] = [props['Name'], action];
            }
        } else if (signal_name == 'InterfacesRemoved') {
            for (object_path of objects) {
                try {
                    delete this.gsConnectDevices[object_path];
                } catch(e) {}
            }
        }
    }

    _on_name_owner_changed(proxy, pspec) {
        // Wait until the service is ready
        if (! this.gsConnectproxy.get_name_owner()) {
            this.gsConnectDevices = {};
        } else {
            this.gsConnectProxy.call('GetManagedObjects',
                null,
                Gio.DBusCallFlags.NO_AUTO_START,
                -1,
                null,
                this._get_managed_objects.bind(this)
            );
        }
    }

    _get_managed_objects(proxy, res) {
        objects = this.gsConnectproxy.call_finish(res)[0];
        for (let [object_path, props] of Object.entries(objects)) {
            props = props['org.gnome.Shell.Extensions.GSConnect.Device'];
            if (! Object.keys(props).length > 0) {
                continue;
            }
            let action = Gio.DBusActionGroup.get(this.gsConnectProxy.get_connection(), this.gsConnectServiceName, object_path);
            this.gsConnectDevices[object_path] = [props['Name'], action];
        }
    }

    _send_files(device) {
        // send files to shareFile action in actiongroup for the devices actiongroup
        let action_group = this.devices[device];
        for ( let file of this.sendablefiles) {
            let variant = GLib.Variant('(sb)', [file.get_uri(), false]);
            action_group.activate_action('shareFile', variant);
        }
    }

    _get_devices() {
        this.devices = {};
        for ( let [name, action_group] of Object.values(this.gsConnectDevices)) {
            if (action_group.get_action_enabled('shareFile')) {
                this.devices[name] = action_group;
            }
        }
        // No capable devices
        if (! Object.keys(this.devices).length > 0) {
            return null;
        } else {
            return true;
        }
    }

    _sendable_file_items(files) {
        // Return a list of select files to be sent
        // Only accept regular files
        for (let f of files) {
            if (f.get_uri_scheme() != 'file') {
                return null;
            }
        }
        return true;
    }

    _createSendAction() {
        let sendfiles = new Gio.SimpleAction({
            name: 'sendfiles',
            parameter_type: new GLib.VariantType('s')
        });
        sendfiles.connect('activate', (action, parameter) => {
            let device = parameter.recursive_unpack();
            this._send_files(device);
        });
    }

    create_gsconnect_menu(files) {
        this.gsConnectMenu = null;
        this.sendablefiles = files.map(f => f.file);
        if (this._sendable_file_items(this.sendablefiles) && this._get_devices()) {
            this.gsConnectMenu = new Gio.Menu();
            for (let device of Object.keys(this.devices)) {
                let menuitem = Gio.MenuItem.new(`${device}`, null);
                menuitem.set_action_and_target_value('sendfiles', GLib.Variant('s', `${device}`));
                this.gsConnectMenu.append_item(menuitem);
            }
            return this.gsConnectMenu;
        } else {
            return null;
        }
    }
}
