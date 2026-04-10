#!/usr/bin/gjs

imports.gi.versions.Gtk = '4.0';
imports.gi.versions.Gdk = '4.0';

const { Gtk, Gdk, GLib } = imports.gi;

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

    const box = new Gtk.Box({
        hexpand: true,
        vexpand: true,
    });

    // Big drawing area to capture events
    const area = new Gtk.DrawingArea({
        hexpand: true,
        vexpand: true,
    });

    box.append(area);
    win.set_child(box);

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

    area.add_controller(longPress);
    area.add_controller(drag);

    // --- Click (for comparison) ---
    const click = new Gtk.GestureClick();
    click.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);

    click.connect('pressed', (_g, n, x, y) => {
        logEvent('Click PRESSED', x, y);
    });

    click.connect('released', (_g, n, x, y) => {
        logEvent('Click RELEASED', x, y);
    });

    area.add_controller(click);

    win.present();
});

app.run([]);