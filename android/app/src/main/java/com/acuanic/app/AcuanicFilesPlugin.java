package com.acuanic.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.UUID;

/**
 * Acceso a la música del teléfono. Todas las rutas son relativas a la carpeta de música
 * elegida y se comprueba que no se salgan de ella.
 */
@CapacitorPlugin(name = "AcuanicFiles")
public class AcuanicFilesPlugin extends Plugin {

    private static final String TRASH = ".acuanic-papelera";
    private static final int PERMISSION_REQUEST = 4711;
    private static final String AUDIO = ".*\\.(mp3|m4a|flac|ogg|oga|opus)$";

    private boolean granted() {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        return getContext().checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void hasAccess(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", granted());
        call.resolve(result);
    }

    /** Android 11 o superior: abre el ajuste "Acceso a todos los archivos". */
    @PluginMethod
    public void requestAccess(PluginCall call) {
        if (!granted()) {
            if (Build.VERSION.SDK_INT >= 30) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(intent);
            } else {
                getActivity().requestPermissions(
                        new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, PERMISSION_REQUEST);
            }
        }
        call.resolve();
    }

    private File root(PluginCall call) throws IOException {
        if (!granted()) throw new IOException("Falta el permiso para acceder a los archivos.");
        File storage = Environment.getExternalStorageDirectory().getCanonicalFile();
        File root = new File(storage, call.getString("root", "Music")).getCanonicalFile();
        if (!root.equals(storage) && !root.getPath().startsWith(storage.getPath() + File.separator)) {
            throw new IOException("Carpeta no permitida.");
        }
        if (!root.isDirectory()) throw new IOException("La carpeta de música no existe.");
        return root;
    }

    private File inside(File root, String relative) throws IOException {
        if (relative == null) throw new IOException("Ruta no válida.");
        File file = new File(root, relative).getCanonicalFile();
        String lower = file.getName().toLowerCase();
        if (!file.getPath().startsWith(root.getPath() + File.separator)
                || !(lower.matches(AUDIO) || lower.endsWith(".lrc"))) {
            throw new IOException("Ruta no permitida.");
        }
        return file;
    }

    private static File sidecar(File audio) {
        String path = audio.getPath();
        return new File(path.substring(0, path.lastIndexOf('.')) + ".lrc");
    }

    private static JSObject describe(File file) {
        JSObject item = new JSObject();
        item.put("size", file.length());
        item.put("mtime", file.lastModified());
        item.put("lrc", sidecar(file).isFile());
        return item;
    }

    private void walk(File dir, String prefix, JSArray out, int depth) throws IOException {
        File[] children = dir.listFiles();
        if (children == null || depth > 12) return;
        for (File child : children) {
            if (child.getName().startsWith(".")) continue;
            // Los enlaces que apuntan fuera de su sitio se ignoran.
            if (!child.getCanonicalPath().equals(child.getAbsolutePath())) continue;
            if (child.isDirectory()) {
                walk(child, prefix + child.getName() + "/", out, depth + 1);
            } else if (child.getName().toLowerCase().matches(AUDIO)) {
                JSObject item = describe(child);
                item.put("path", prefix + child.getName());
                out.put(item);
            }
        }
    }

    @PluginMethod
    public void list(PluginCall call) {
        try {
            File root = root(call);
            JSArray files = new JSArray();
            walk(root, "", files, 0);
            JSObject result = new JSObject();
            result.put("base", root.getPath());
            result.put("files", files);
            call.resolve(result);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void stat(PluginCall call) {
        try {
            File file = inside(root(call), call.getString("path"));
            if (!file.isFile()) throw new IOException("Archivo no encontrado.");
            call.resolve(describe(file));
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Lee un trozo del archivo. offset negativo cuenta desde el final. */
    @PluginMethod
    public void read(PluginCall call) {
        try {
            File file = inside(root(call), call.getString("path"));
            long offset = call.getData().optLong("offset", 0);
            long length = call.getData().optLong("length", 0);
            try (RandomAccessFile in = new RandomAccessFile(file, "r")) {
                if (offset < 0) offset = Math.max(0, in.length() + offset);
                length = Math.max(0, Math.min(length, in.length() - offset));
                if (length > 65L * 1024 * 1024) throw new IOException("Etiqueta demasiado grande.");
                byte[] buffer = new byte[(int) length];
                in.seek(offset);
                in.readFully(buffer);
                JSObject result = new JSObject();
                result.put("data", Base64.encodeToString(buffer, Base64.NO_WRAP));
                call.resolve(result);
            }
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    private static void copy(InputStream in, OutputStream out, long length) throws IOException {
        byte[] buffer = new byte[65536];
        while (length > 0) {
            int n = in.read(buffer, 0, (int) Math.min(buffer.length, length));
            if (n < 0) throw new IOException("El archivo terminó antes de lo esperado.");
            out.write(buffer, 0, n);
            length -= n;
        }
    }

    /* Escritura: el archivo nuevo se arma en un temporal y solo al final sustituye al original. */

    private static File temporary(File audio, String token) throws IOException {
        if (token == null || !token.matches("[a-f0-9-]{36}")) throw new IOException("Datos no válidos.");
        File temp = new File(audio.getParentFile(), ".acuanic-" + token + ".tmp");
        if (!temp.isFile()) throw new IOException("La escritura ya no está disponible.");
        return temp;
    }

    @PluginMethod
    public void begin(PluginCall call) {
        try {
            File file = inside(root(call), call.getString("path"));
            String token = UUID.randomUUID().toString();
            if (!new File(file.getParentFile(), ".acuanic-" + token + ".tmp").createNewFile()) {
                throw new IOException("No se puede escribir en la carpeta.");
            }
            JSObject result = new JSObject();
            result.put("token", token);
            call.resolve(result);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void append(PluginCall call) {
        try {
            File file = inside(root(call), call.getString("path"));
            byte[] data = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
            try (FileOutputStream out = new FileOutputStream(temporary(file, call.getString("token")), true)) {
                out.write(data);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Añade al temporal un trozo del original sin pasarlo por la interfaz web. */
    @PluginMethod
    public void copy(PluginCall call) {
        try {
            File file = inside(root(call), call.getString("path"));
            long offset = call.getData().optLong("offset", -1);
            long length = call.getData().optLong("length", -1);
            if (offset < 0 || length < 0) throw new IOException("Datos no válidos.");
            File temp = temporary(file, call.getString("token"));
            try (FileInputStream in = new FileInputStream(file); FileOutputStream out = new FileOutputStream(temp, true)) {
                in.getChannel().position(offset);
                copy(in, out, length);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void commit(PluginCall call) {
        try {
            File file = inside(root(call), call.getString("path"));
            File temp = temporary(file, call.getString("token"));
            if (file.length() != call.getData().optLong("size", -1)
                    || file.lastModified() != call.getData().optLong("mtime", -1)) {
                temp.delete();
                throw new IOException("El archivo cambió fuera de Acuanic. Vuelve a abrirlo.");
            }
            if (!temp.renameTo(file)) {
                temp.delete();
                throw new IOException("No se pudo guardar el archivo.");
            }
            announce(file);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void abort(PluginCall call) {
        try {
            temporary(inside(root(call), call.getString("path")), call.getString("token")).delete();
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Renombra el archivo (y su .lrc) en la misma carpeta, sin sobrescribir. */
    @PluginMethod
    public void rename(PluginCall call) {
        try {
            File root = root(call);
            File file = inside(root, call.getString("path"));
            String name = call.getString("name", "");
            if (name.contains("/") || name.startsWith(".") || !name.toLowerCase().matches(AUDIO)
                    || !name.substring(name.lastIndexOf('.')).equalsIgnoreCase(
                            file.getName().substring(file.getName().lastIndexOf('.')))) {
                throw new IOException("Nombre no válido.");
            }
            File target = new File(file.getParentFile(), name);
            boolean sameFile = target.getPath().equalsIgnoreCase(file.getPath());
            if (!sameFile && target.exists()) throw new IOException("Ya existe un archivo con ese nombre.");
            File lrc = sidecar(file);
            if (!file.renameTo(target)) throw new IOException("No se pudo renombrar.");
            if (lrc.isFile() && (sameFile || !sidecar(target).exists())) lrc.renameTo(sidecar(target));
            announce(file);
            announce(target);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** No borra: mueve a una papelera oculta dentro de la carpeta de música. */
    @PluginMethod
    public void trash(PluginCall call) {
        try {
            File root = root(call);
            String relative = call.getString("path");
            File file = inside(root, relative);
            File target = new File(root, TRASH + "/" + System.currentTimeMillis() + "/" + relative);
            File parent = target.getParentFile();
            if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("No se pudo crear la papelera.");
            File lrc = sidecar(file);
            if (!file.renameTo(target)) throw new IOException("No se pudo mover a la papelera.");
            if (lrc.isFile()) lrc.renameTo(sidecar(target));
            announce(file);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Avisa a Android para que otras apps vean el cambio. */
    private void announce(File file) {
        MediaScannerConnection.scanFile(getContext(), new String[]{file.getPath()}, null, null);
    }
}
