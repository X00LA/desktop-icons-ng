using Gtk;
//using Gio - compile with valac --pkg gtk4 --pkg gio-2.0 test_submenu.vala


int main() {
    var application = new Gtk.Application("com.rastersoft.menutest", GLib.ApplicationFlags.FLAGS_NONE);
    application.startup.connect(() => {
    });
    application.activate.connect(() => {
        var window = new Gtk.ApplicationWindow(application);
        var menubutton = new Gtk.Button.from_icon_name("open-menu-symbolic");
        var action1 = new GLib.SimpleAction("actiona", null);
        action1.activate.connect(()=>{print("Action1\n");});
        application.add_action(action1);
        string[] key1 = {"a"};
        application.set_accels_for_action("actiona", key1);

        var action2 = new GLib.SimpleAction("actionb", null);
        action2.activate.connect(()=>{print("Action2\n");});
        application.add_action(action2);
        string[] key2 = {"b"};
        application.set_accels_for_action("actionb", key2);

        var popupmenu = new Menu();
        var submenu = new Menu();
        popupmenu.append("Action 1", "actiona");
        popupmenu.append_submenu("submenu", submenu);
        submenu.append("Action2", "actionb");
        var popup = new Gtk.PopoverMenu.from_model(popupmenu);
        popup.set_parent(window);
        action1.set_enabled(true);
        action2.set_enabled(true);
        menubutton.clicked.connect(() => {
            popup.popup();
        });
        window.child = menubutton;
        window.show();
    });
    application.run();
    return 0;
}
