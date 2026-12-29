<?php
/**
 * GET api/scan.php              -> lista de la biblioteca
 * GET api/scan.php?id=<id>      -> todos los tags de una pista (incluida la letra)
 * Solo reprocesa los MP3 cuyo tamaño o fecha cambiaron (storage/index.json).
 */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

if (isset($_GET['id'])) {
    [$path, $relative] = resolve_id($CONFIG, $_GET['id']);
    $tags = Id3::read($path);
    $summary = track_summary($CONFIG, $path, $relative);
    $lrcPath = preg_replace('/\.mp3$/i', '.lrc', $path);
    $lrc = is_file($lrcPath) && filesize($lrcPath) < 512 * 1024 ? (string) file_get_contents($lrcPath) : '';

    unset($tags['cover']);
    json_response(['ok' => true, 'track' => array_merge($summary, $tags, [
        'title'   => $tags['title'], // sin el nombre de archivo como respaldo
        'lrc'     => $lrc,
        'version' => file_version($path),
    ])]);
}

set_time_limit(0); // el primer escaneo puede tardar
$root = music_root($CONFIG);
$old = read_index($CONFIG);
$index = [];
$tracks = [];
$errors = [];

$iterator = new RecursiveIteratorIterator(
    new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS),
    RecursiveIteratorIterator::LEAVES_ONLY,
    RecursiveIteratorIterator::CATCH_GET_CHILD // ignora carpetas sin permiso
);

foreach ($iterator as $file) {
    if (!$file->isFile() || strtolower($file->getExtension()) !== 'mp3') {
        continue;
    }
    $relative = str_replace('\\', '/', substr($file->getPathname(), strlen($root) + 1));
    try {
        [$path] = resolve_id($CONFIG, encode_id($relative)); // descarta enlaces hacia fuera
        $lrc = preg_replace('/\.mp3$/i', '.lrc', $path);
        $version = index_version($path);
        $cached = $old[$relative] ?? null;

        $fresh = $cached && $cached['version'] === $version
            && (!$cached['track']['thumb'] || is_file($CONFIG['storage_dir'] . '/thumbs/' . $cached['track']['thumb']));

        $track = $fresh ? $cached['track'] : track_summary($CONFIG, $path, $relative);
        $index[$relative] = ['version' => $version, 'track' => $track];
        $tracks[] = $track;
    } catch (Throwable $e) {
        $errors[] = ['path' => $relative, 'error' => $e->getMessage()];
    }
}

// Borra miniaturas de archivos que ya no existen.
foreach (array_diff_key($old, $index) as $relative => $_) {
    sync_thumb($CONFIG, $relative, null);
}
write_index($CONFIG, $index);

usort($tracks, fn($a, $b) => [$a['artist'], $a['album'], (int) $a['track'], $a['title']]
    <=> [$b['artist'], $b['album'], (int) $b['track'], $b['title']]);

json_response(['ok' => true, 'tracks' => $tracks, 'errors' => $errors]);
