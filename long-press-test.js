#!/usr/bin/gjs

imports.gi.versions.Gtk = '4.0';
imports.gi.versions.Gdk = '4.0';
imports.gi.versions.WebKit = '6.0';
const { Gtk, Gdk, GLib, WebKit } = imports.gi;

function logEvent(name, ...args) {
    print(`[${GLib.get_monotonic_time()}] ${name}`, ...args);
}

const app = new Gtk.Application({
    application_id: 'com.test.GestureTest',
});

app.connect('activate', () => {
    const win = new Gtk.ApplicationWindow({
        application: app,
        title: 'Gesture Test',
        default_width: 400,
        default_height: 300,
    });

    const overlay = new Gtk.Overlay({
        hexpand: true,
        vexpand: true,
    });

    // Big drawing area to capture events
    const area = new Gtk.DrawingArea({
        hexpand: true,
        vexpand: true,
    });

    const webView = new WebKit.WebView({
        hexpand: true,
        vexpand: true,
    });
    webView.set_can_target(true);
    webView.load_html(`
        <html>
            <body style="margin:0; background:rgba(255,255,255,0.35);">
                <div style="padding:24px; font: 20px sans-serif;">
                    WebView child
                </div>
            </body>
        </html>
    `, 'about:blank');

    overlay.set_child(area);
    overlay.add_overlay(webView);
    win.set_child(overlay);

    // --- Long Press ---
    const longPress = new Gtk.GestureLongPress();
    longPress.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);

    longPress.connect('begin', () => {
        logEvent('LongPress BEGIN');
    });

    longPress.connect('pressed', (_g, x, y) => {
        logEvent('LongPress PRESSED', x, y);
    });

    longPress.connect('cancelled', () => {
        logEvent('LongPress CANCELLED');
    });

    // --- Drag ---
    const drag = new Gtk.GestureDrag();
    drag.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);

    drag.connect('begin', (_g, x, y) => {
        logEvent('Drag BEGIN', x, y);
    });

    drag.connect('drag-update', (_g, dx, dy) => {
        logEvent('Drag UPDATE', dx, dy);
    });

    drag.connect('end', (_g, dx, dy) => {
        logEvent('Drag END', dx, dy);
    });

    // --- Group them (your original model) ---
    longPress.group(drag);

    overlay.add_controller(longPress);
    overlay.add_controller(drag);

    // --- Click (for comparison) ---
    const click = new Gtk.GestureClick();
    click.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);

    click.connect('pressed', (_g, n, x, y) => {
        logEvent('Click PRESSED', {n, x, y});
    });

    click.connect('released', (_g, n, x, y) => {
        logEvent('Click RELEASED', {n, x, y});
    });

    click.connect('stopped', () => {
        logEvent('Click STOPPED');
    });

    click.connect('unpaired-release', (_g, x, y, button, sequence) => {
        logEvent('Click UNPAIRED_RELEASE', {x, y, button, sequence: !!sequence});
    });

    overlay.add_controller(click);

    win.present();
});

app.run([]);
