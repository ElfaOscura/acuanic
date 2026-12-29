<?php
/**
 * POST api/delete.php   cuerpo JSON {ids: [...]}, cabecera X-Acuanic: 1
 * No borra: mueve el MP3 (y su .lrc) a la papelera, conservando la ruta relativa.
 */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
guard_write();

$body = json_decode((string) file_get_contents('php://input', false, null, 0, 4_000_000), true);
$ids = $body['ids'] ?? null;
if (!is_array($ids) || !$ids || count($ids) > 2000) {
    throw new ApiError('Datos inválidos');
}
$trash = ($CONFIG['trash_dir'] ?? $CONFIG['storage_dir'] . '/trash') . '/' . date('Ymd-His') . '-' . bin2hex(random_bytes(3));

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

$index = read_index($CONFIG);
$deleted = [];
$errors = [];
foreach ($ids as $id) {
    try {
        [$path, $relative] = resolve_id($CONFIG, $id);
        if (!move_file($path, "$trash/$relative")) {
            throw new ApiError('No se pudo mover (¿archivo en uso o de solo lectura?)');
        }
        $lrc = preg_replace('/\.mp3$/i', '.lrc', $path);
        if (is_file($lrc)) {
            move_file($lrc, "$trash/" . preg_replace('/\.mp3$/i', '.lrc', $relative));
        }
        sync_thumb($CONFIG, $relative, null);
        unset($index[$relative]);
        $deleted[] = $id;
    } catch (ApiError $e) {
        $errors[] = ['id' => $id, 'error' => $e->getMessage()];
    }
}
write_index($CONFIG, $index);
json_response(['ok' => true, 'deleted' => $deleted, 'errors' => $errors]);
