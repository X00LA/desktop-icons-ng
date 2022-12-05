using Gtk;
using Gdk;
using GLib;

class ImageViewerWindow: Object {
    private Gtk.Application _app;
    private Gtk.ApplicationWindow _window;
    private Gtk.GestureClick ?_buttonClick;
    private Gtk.DropTargetAsync ?gridDropController;

    public ImageViewerWindow(Gtk.Application app) {
        this._app = app;
        this._window = null;
    }

    private void _buildUI() {
        this._window = new Gtk.ApplicationWindow(this._app);

        this._buttonClick = new Gtk.GestureClick();
        this._buttonClick.set_button(0);
        this._buttonClick.set_propagation_phase(Gtk.PropagationPhase.BUBBLE);
        (this._window as Gtk.Widget).add_controller(this._buttonClick);
        this._buttonClick.pressed.connect((actor, n_press, x, y) => {
            var button = actor.get_current_button();
            var state = this._buttonClick.get_current_event().get_modifier_state();
            var anotherstate = this._buttonClick.get_current_event_state();
            print("State %u; another state: %u\n", state, anotherstate);
        });

        string[] mimetypes = {"x-special/gnome-icon-list", "text/uri-list", "text/plain;charset=utf-8"};
        var desktopAcceptFormats = new Gdk.ContentFormats(mimetypes);
        this.gridDropController = new Gtk.DropTargetAsync(desktopAcceptFormats, Gdk.DragAction.MOVE | Gdk.DragAction.COPY | Gdk.DragAction.ASK);

        this.gridDropController.accept.connect( (actor, drop) => {
            if (drop.get_formats().match(desktopAcceptFormats))
                return true;
            else
                return false;
        });

        this.gridDropController.drag_enter.connect(() => {
            print("drag enter\n");
            return Gdk.DragAction.MOVE;
        });

        this.gridDropController.drag_motion.connect((actor, drop, x, y) => {
            print("drag-move\n");
            return Gdk.DragAction.MOVE;
        });

        this.gridDropController.drag_leave.connect(() => {
            print("drag-leave\n");
        });

        this.gridDropController.drop.connect((actor, dropv, x, y) => {
            print("Dropped: %s\n", dropv.get_formats().to_string());

            string[] types = {"text/uri-list"};
            dropv.read_async.begin(types, GLib.Priority.DEFAULT, null, (dropactor, result) => {
                string type; 

                try {
                    var success = dropv.read_async.end(result, out type);
                    print("%s\n", type);
                    uint8[] chars = new uint8[] {};
                    var count = success.read(chars, null);
                    print(@"$((string) chars)\n");
                } catch (Error e) {
                    print("Exception while reading drop: %s", e.message);
                }
            });
            return true;
        });

        (this._window as Gtk.Widget).add_controller(this.gridDropController);
    }

    public Gtk.ApplicationWindow getWidget() {
        this._buildUI();
        return this._window;
    }
}

void main() {
    var application = new Gtk.Application("org.gnome.Sandbox.MenuExample", GLib.ApplicationFlags.FLAGS_NONE);

    application.activate.connect( () => {

            var imageViewerWindow = new ImageViewerWindow(application);
            var activeWindow = imageViewerWindow.getWidget();

        activeWindow.present();
    });

    application.run();
}
