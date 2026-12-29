<?php
/**
 * GET  api/playlists.php   -> {playlists: [{id, name, trackIds}]}
 * POST api/playlists.php   cuerpo JSON {playlists: [...]}, cabecera X-Acuanic: 1
 * Se guardan en storage/playlists.json. Los MP3 no se modifican.
 */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

$file = $CONFIG['storage_dir'] . '/playlists.json';

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
    $saved = is_file($file) ? json_decode((string) file_get_contents($file), true) : [];
    if (!is_array($saved)) {
        throw new ApiError('storage/playlists.json está dañado', 500);
    }
    json_response(['ok' => true, 'playlists' => $saved]);
}

guard_write();
$body = json_decode((string) file_get_contents('php://input', false, null, 0, 4_000_000), true);
$list = $body['playlists'] ?? null;
if (!is_array($list) || count($list) > 500) {
    throw new ApiError('Datos inválidos');
}

$clean = [];
foreach ($list as $item) {
    $id = $item['id'] ?? null;
    $name = is_string($item['name'] ?? null) ? trim($item['name']) : '';
    $trackIds = $item['trackIds'] ?? null;
    if (!is_string($id) || !preg_match('/^[A-Za-z0-9-]{1,64}$/', $id)
        || $name === '' || mb_strlen($name) > 80 || !is_array($trackIds) || count($trackIds) > 20000) {
        throw new ApiError('Playlist inválida');
    }
    $trackIds = array_filter($trackIds, fn($t) => is_string($t) && preg_match('/^[A-Za-z0-9_-]{1,1400}$/', $t));
    $clean[] = ['id' => $id, 'name' => $name, 'trackIds' => array_values(array_unique($trackIds))];
}

if (!is_dir($CONFIG['storage_dir'])) {
    mkdir($CONFIG['storage_dir'], 0775, true);
}
if (file_put_contents($file, json_encode($clean, JSON_UNESCAPED_UNICODE), LOCK_EX) === false) {
    throw new ApiError('No se pudieron guardar las playlists', 500);
}
json_response(['ok' => true]);
