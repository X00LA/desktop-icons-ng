import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
console.log(GLib.check_version(2, 89, 0));
let GioUnix;
GioUnix = await import('gi://GioUnix').then(module => module.default).catch(_e => {
    console.log('GioUnix not found.');
});

Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async', 'read_line_finish_utf8');

const argv = ['ls'];
let subprocess;

const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE});


async function readOutput(dataInputStream, cancellable) {
    try {
        const [output, length] = await dataInputStream.read_line_async(
            GLib.PRIORITY_DEFAULT, cancellable);
        if (length)
            console.log(output);
        else
            cancellable.cancel();
    } catch (e) {
        if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            return;

        console.error(e, 'Error');
    }

    await readOutput(dataInputStream, cancellable);
}

try {
    subprocess = launcher.spawnv(argv);
} catch (e) {
    subprocess = null;
    throw e;
}

let cancellable;

if (cancellable)
    cancellable.cancel();

cancellable = new Gio.Cancellable();

/*
    * It reads STDOUT and STDERR and sends it to the journal using global.log(). This allows to
    * have any error from the desktop app in the same journal than other extensions. Every line from
    * the desktop program is prepended with the "process_id" parameter sent in the constructor.
    */
const inputStream = subprocess.get_stdout_pipe();
console.log(inputStream);
const dataInputStream = Gio.DataInputStream.new(inputStream);
await readOutput(dataInputStream, cancellable).catch(e => console.error(e));


