<?php
declare(strict_types=1);

/* ---------- Rutas seguras ---------- */

function music_root(array $config): string
{
    $root = realpath($config['music_root']);
    if ($root === false || !is_dir($root)) {
        throw new ApiError('La carpeta de música no existe: ' . $config['music_root'], 500);
    }
    return $root;
}

/** El id es la ruta relativa en base64url. El cliente lo trata como opaco. */
function encode_id(string $relative): string
{
    return rtrim(strtr(base64_encode($relative), '+/', '-_'), '=');
}

/**
 * Convierte un id en ruta absoluta y garantiza que el archivo:
 * existe, es .mp3 y (tras resolver "..", enlaces, etc.) está dentro de la raíz.
 * @return array{0:string,1:string} [ruta absoluta, ruta relativa]
 */
function resolve_id(array $config, mixed $id): array
{
    if (!is_string($id) || $id === '' || !preg_match('/^[A-Za-z0-9_-]+$/', $id)) {
        throw new ApiError('Id inválido');
    }
    $relative = base64_decode(strtr($id, '-_', '+/'), true);
    if ($relative === false || str_contains($relative, "\0")) {
        throw new ApiError('Id inválido');
    }
    $root = music_root($config);
    $path = realpath($root . DIRECTORY_SEPARATOR . $relative);
    $prefix = rtrim($root, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;

    if ($path === false || !str_starts_with($path, $prefix)
        || !is_file($path) || strtolower(pathinfo($path, PATHINFO_EXTENSION)) !== 'mp3') {
        throw new ApiError('Archivo no encontrado', 404);
    }
    return [$path, str_replace(DIRECTORY_SEPARATOR, '/', substr($path, strlen($prefix)))];
}

/** Cambia cuando cambia el archivo: detecta ediciones externas antes de guardar. */
function file_version(string $path): string
{
    clearstatcache(true, $path);
    return filemtime($path) . '-' . filesize($path);
}

/** Clave de caché del índice. Sube el prefijo si cambia la forma de leer los tags. */
function index_version(string $path): string
{
    $lrc = preg_replace('/\.mp3$/i', '.lrc', $path);
    return '2-' . file_version($path) . (is_file($lrc) ? '-lrc' : '');
}

/* ---------- Caché de miniaturas ---------- */

/**
 * storage/thumbs/{hash de la ruta}-{hash de la portada}.jpg
 * Al cambiar la portada cambia el nombre (caché del navegador invalidada).
 * Devuelve el nombre del archivo o null si no hay portada.
 */
function sync_thumb(array $config, string $relative, ?array $cover): ?string
{
    $dir = $config['storage_dir'] . '/thumbs';
    if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
        throw new ApiError('No se pudo crear storage/thumbs', 500);
    }
    $key = sha1($relative);
    $name = $cover ? $key . '-' . substr(sha1($cover['data']), 0, 12) . '.jpg' : null;

    foreach (glob("$dir/$key-*.jpg") ?: [] as $old) {
        if (basename($old) !== $name) {
            @unlink($old);
        }
    }
    if ($name === null || is_file("$dir/$name")) {
        return $name;
    }
    return make_thumb($cover['data'], "$dir/$name", (int) $config['thumb_size']) ? $name : null;
}

function make_thumb(string $data, string $target, int $size): bool
{
    // Sin GD se guarda la imagen original (el navegador detecta el formato).
    if (!function_exists('imagecreatefromstring')) {
        return file_put_contents($target, $data) !== false;
    }
    $info = @getimagesizefromstring($data);
    if (!$info || $info[0] * $info[1] > 40_000_000) {
        return false;
    }
    $source = @imagecreatefromstring($data);
    if (!$source) {
        return false;
    }
    $side = min($info[0], $info[1]); // recorte cuadrado centrado
    $out = min($size, $side);
    $thumb = imagecreatetruecolor($out, $out);
    imagefill($thumb, 0, 0, imagecolorallocate($thumb, 17, 20, 38));
    imagecopyresampled($thumb, $source, 0, 0, intdiv($info[0] - $side, 2), intdiv($info[1] - $side, 2), $out, $out, $side, $side);
    return imagejpeg($thumb, $target, 82);
}

/* ---------- Índice de la biblioteca ---------- */

/** Resumen ligero de una pista (lo que necesita la lista). */
function track_summary(array $config, string $path, string $relative): array
{
    $tags = Id3::read($path);
    $lrc = preg_replace('/\.mp3$/i', '.lrc', $path);

    return [
        'id'        => encode_id($relative),
        'path'      => $relative,
        'title'     => $tags['title'] ?: pathinfo($relative, PATHINFO_FILENAME),
        'artist'    => $tags['artist'],
        'album'     => $tags['album'],
        'year'      => $tags['year'],
        'genre'     => $tags['genre'],
        'track'     => $tags['track'],
        'hasCover'  => $tags['cover'] !== null,
        'hasLyrics' => trim($tags['lyrics']) !== '' || is_file($lrc),
        'thumb'     => sync_thumb($config, $relative, $tags['cover']),
    ];
}

function read_index(array $config): array
{
    $file = $config['storage_dir'] . '/index.json';
    $data = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
    return is_array($data) ? $data : [];
}

function write_index(array $config, array $index): void
{
    if (!is_dir($config['storage_dir'])) {
        mkdir($config['storage_dir'], 0775, true);
    }
    file_put_contents($config['storage_dir'] . '/index.json', json_encode($index, JSON_INVALID_UTF8_SUBSTITUTE), LOCK_EX);
}
