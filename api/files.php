<?php
/**
 * Acceso a los archivos de música. Las etiquetas las lee y escribe el navegador.
 *
 * GET  ?action=list | stat&path= | read&path=&offset=&length=
 * POST ?action=begin&path= | append&token= (cuerpo binario) | copy&token=&offset=&length=
 *      | commit&token=&size=&mtime= | abort&token= | rename&path=&name= | trash&path=
 * Las peticiones POST exigen la cabecera X-Acuanic: 1.
 */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

$action = $_GET['action'] ?? '';
$relative = $_GET['path'] ?? null;
$number = function (string $name): int {
    $value = $_GET[$name] ?? '';
    if (!is_string($value) || !preg_match('/^\d{1,15}$/', $value)) {
        throw new ApiError('Datos inválidos');
    }
    return (int) $value;
};

if ($action === 'list') {
    set_time_limit(0);
    $root = music_root($CONFIG);
    $files = [];
    $iterator = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::LEAVES_ONLY,
        RecursiveIteratorIterator::CATCH_GET_CHILD // ignora carpetas sin permiso
    );
    foreach ($iterator as $file) {
        if (!$file->isFile() || !isset(AUDIO_TYPES[strtolower($file->getExtension())]) || str_starts_with($file->getFilename(), '.')) {
            continue;
        }
        $name = str_replace('\\', '/', substr($file->getPathname(), strlen($root) + 1));
        try {
            $path = resolve_path($CONFIG, $name); // descarta enlaces hacia fuera
            $files[] = ['path' => $name] + describe_file($path);
        } catch (ApiError) {
        }
    }
    json_response(['ok' => true, 'base' => $root, 'files' => $files]);
}

if ($action === 'stat') {
    json_response(['ok' => true] + describe_file(resolve_path($CONFIG, $relative)));
}

if ($action === 'read') {
    $path = resolve_path($CONFIG, $relative, true);
    $offset = $number('offset');
    $length = max(0, min($number('length'), filesize($path) - $offset, 64 * 1024 * 1024));
    discard_output();
    header('Content-Type: application/octet-stream');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: no-store');
    header('Content-Length: ' . $length);
    $in = fopen($path, 'rb');
    fseek($in, $offset);
    for ($left = $length; $left > 0 && !feof($in); $left -= strlen($chunk)) {
        $chunk = (string) fread($in, min(65536, $left));
        echo $chunk;
    }
    fclose($in);
    exit;
}

/* ---------- Escritura ---------- */

guard_write();
$path = resolve_path($CONFIG, $relative);
$root = music_root($CONFIG);

/** El temporal vive junto al original para que el cambio final sea un simple renombrado. */
$temp = function () use ($path): string {
    $token = $_GET['token'] ?? '';
    if (!is_string($token) || !preg_match('/^[a-f0-9]{24}$/', $token)) {
        throw new ApiError('Datos inválidos');
    }
    $file = dirname($path) . DIRECTORY_SEPARATOR . ".acuanic-$token.tmp";
    if (!is_file($file)) {
        throw new ApiError('La escritura ya no está disponible. Inténtalo de nuevo.', 409);
    }
    return $file;
};

/** rename() falla entre discos distintos: en ese caso se copia y luego se borra. */
function move_file(string $from, string $to): bool
{
    if (!is_dir(dirname($to)) && !mkdir(dirname($to), 0775, true) && !is_dir(dirname($to))) {
        return false;
    }
    if (@rename($from, $to)) {
        return true;
    }
    if (@copy($from, $to) && filesize($to) === filesize($from) && @unlink($from)) {
        return true;
    }
    @unlink($to);
    return false;
}

switch ($action) {
    case 'begin':
        $token = bin2hex(random_bytes(12));
        if (file_put_contents(dirname($path) . DIRECTORY_SEPARATOR . ".acuanic-$token.tmp", '') === false) {
            throw new ApiError('No se puede escribir en la carpeta', 500);
        }
        json_response(['ok' => true, 'token' => $token]);

    case 'append':
    case 'copy':
        $file = $temp();
        $out = fopen($file, 'ab');
        if ($action === 'append') {
            $in = fopen('php://input', 'rb');
            $expected = (int) ($_SERVER['CONTENT_LENGTH'] ?? -1);
            $written = stream_copy_to_stream($in, $out);
        } else {
            $in = fopen($path, 'rb');
            $expected = $number('length');
            fseek($in, $number('offset'));
            $written = stream_copy_to_stream($in, $out, $expected);
        }
        fclose($in);
        fclose($out);
        if ($written !== $expected) {
            @unlink($file);
            throw new ApiError('No se pudo escribir el archivo completo (¿disco lleno?)', 500);
        }
        json_response(['ok' => true]);

    case 'commit':
        $file = $temp();
        $info = describe_file($path);
        if ($info['size'] !== $number('size') || $info['mtime'] !== $number('mtime')) {
            @unlink($file);
            throw new ApiError('El archivo cambió fuera de Acuanic. Vuelve a abrirlo.', 409);
        }
        if (!@rename($file, $path)) {
            @unlink($file);
            throw new ApiError('No se pudo guardar (¿archivo en uso o de solo lectura?)', 500);
        }
        json_response(['ok' => true]);

    case 'abort':
        @unlink($temp());
        json_response(['ok' => true]);

    case 'rename':
        $name = $_GET['name'] ?? null;
        // Solo un nombre de archivo válido en Windows, con la misma extensión.
        if (!is_string($name) || mb_strlen($name) > 180
            || !preg_match('/^[^<>:"\/\\\\|?*\x00-\x1F]+$/u', $name) || str_starts_with($name, '.')
            || preg_match('/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i', $name)
            || extension_of($name) !== extension_of($path)) {
            throw new ApiError('Nombre no válido');
        }
        $target = dirname($path) . DIRECTORY_SEPARATOR . $name;
        $sameFile = strcasecmp($target, $path) === 0;
        if (!$sameFile && file_exists($target)) {
            throw new ApiError('Ya existe un archivo con ese nombre');
        }
        $lrc = lrc_of($path);
        if (!@rename($path, $target)) {
            throw new ApiError('No se pudo renombrar (¿archivo en uso?)');
        }
        if (is_file($lrc) && ($sameFile || !file_exists(lrc_of($target)))) {
            @rename($lrc, lrc_of($target));
        }
        json_response(['ok' => true]);

    case 'trash':
        $trash = ($CONFIG['trash_dir'] ?? $CONFIG['storage_dir'] . '/trash') . '/' . date('Ymd-His') . '-' . bin2hex(random_bytes(3));
        $inside = substr($path, strlen(rtrim($root, DIRECTORY_SEPARATOR)) + 1);
        $lrc = lrc_of($path);
        if (!move_file($path, "$trash/$inside")) {
            throw new ApiError('No se pudo mover (¿archivo en uso o de solo lectura?)');
        }
        if (is_file($lrc)) {
            move_file($lrc, "$trash/" . lrc_of($inside));
        }
        json_response(['ok' => true]);

    default:
        throw new ApiError('Acción desconocida');
}
