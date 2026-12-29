<?php
/** GET api/cover.php?thumb=<nombre>  (miniatura cacheada)  |  ?id=<id> (tamaño original) */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

header('X-Content-Type-Options: nosniff');

if (isset($_GET['thumb'])) {
    $name = is_string($_GET['thumb']) ? $_GET['thumb'] : '';
    $file = $CONFIG['storage_dir'] . '/thumbs/' . $name;
    if (!preg_match('/^[a-f0-9]{40}-[a-f0-9]{12}\.jpg$/D', $name) || !is_file($file)) {
        throw new ApiError('No encontrada', 404);
    }
    header('Content-Type: ' . (getimagesize($file)['mime'] ?? 'image/jpeg'));
    header('Cache-Control: public, max-age=31536000, immutable'); // el nombre lleva el hash
    discard_output();
    readfile($file);
    exit;
}

[$path] = resolve_id($CONFIG, $_GET['id'] ?? null);
$cover = Id3::read($path)['cover'];
if (!$cover) {
    throw new ApiError('Sin portada', 404);
}
header('Content-Type: ' . $cover['mime']);
header('Cache-Control: no-cache');
discard_output();
echo $cover['data'];
