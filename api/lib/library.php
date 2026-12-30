<?php
declare(strict_types=1);

/* ---------- Rutas seguras ---------- */

const AUDIO_TYPES = [
    'mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4', 'flac' => 'audio/flac',
    'ogg' => 'audio/ogg', 'oga' => 'audio/ogg', 'opus' => 'audio/ogg',
];

function music_root(array $config): string
{
    $root = realpath($config['music_root']);
    if ($root === false || !is_dir($root)) {
        throw new ApiError('La carpeta de música no existe: ' . $config['music_root'], 500);
    }
    return $root;
}

function extension_of(string $path): string
{
    return strtolower(pathinfo($path, PATHINFO_EXTENSION));
}

/** El .lrc que acompaña a un archivo de audio. */
function lrc_of(string $path): string
{
    return preg_replace('/\.[^.\/\\\\]+$/', '.lrc', $path);
}

/**
 * Convierte una ruta relativa en absoluta y garantiza que el archivo:
 * existe, es de audio (o .lrc) y (tras resolver "..", enlaces, etc.) está dentro de la raíz.
 */
function resolve_path(array $config, mixed $relative, bool $allowLrc = false): string
{
    if (!is_string($relative) || $relative === '' || str_contains($relative, "\0")) {
        throw new ApiError('Ruta no válida');
    }
    $root = music_root($config);
    $path = realpath($root . DIRECTORY_SEPARATOR . $relative);
    $prefix = rtrim($root, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;

    if ($path === false || !str_starts_with($path, $prefix) || !is_file($path)
        || !(isset(AUDIO_TYPES[extension_of($path)]) || ($allowLrc && extension_of($path) === 'lrc'))) {
        throw new ApiError('Archivo no encontrado', 404);
    }
    return $path;
}

/** Tamaño, fecha y si tiene .lrc: con esto el navegador sabe si debe releerlo. */
function describe_file(string $path): array
{
    clearstatcache(true, $path);
    return ['size' => filesize($path), 'mtime' => filemtime($path), 'lrc' => is_file(lrc_of($path))];
}
