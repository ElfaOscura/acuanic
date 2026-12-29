<?php
/**
 * POST api/rename.php   cuerpo JSON {items: [{id, name}]}, cabecera X-Acuanic: 1
 * Renombra el MP3 (y su .lrc) dentro de la misma carpeta. Nunca sobrescribe.
 */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
guard_write();

$body = json_decode((string) file_get_contents('php://input', false, null, 0, 4_000_000), true);
$items = $body['items'] ?? null;
if (!is_array($items) || !$items || count($items) > 2000) {
    throw new ApiError('Datos inválidos');
}

$index = read_index($CONFIG);
$renamed = [];
$errors = [];
foreach ($items as $item) {
    $id = $item['id'] ?? null;
    try {
        [$path, $relative] = resolve_id($CONFIG, $id);
        $name = $item['name'] ?? null;
        // Solo un nombre de archivo válido en Windows: sin rutas ni caracteres reservados.
        if (!is_string($name) || mb_strlen($name) > 180
            || !preg_match('/^[^<>:"\/\\\\|?*\x00-\x1F]+\.mp3$/iu', $name) || str_starts_with($name, '.')
            || preg_match('/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i', $name)) {
            throw new ApiError('Nombre no válido');
        }
        $target = dirname($path) . DIRECTORY_SEPARATOR . $name;
        $sameFile = strcasecmp($target, $path) === 0;
        if ($target === $path) {
            continue;
        }
        if (!$sameFile && file_exists($target)) {
            throw new ApiError('Ya existe un archivo con ese nombre');
        }
        $lrc = preg_replace('/\.mp3$/i', '.lrc', $path);
        $newLrc = preg_replace('/\.mp3$/i', '.lrc', $target);
        if (!@rename($path, $target)) {
            throw new ApiError('No se pudo renombrar (¿archivo en uso?)');
        }
        if (is_file($lrc) && ($sameFile || !file_exists($newLrc))) {
            @rename($lrc, $newLrc);
        }
        sync_thumb($CONFIG, $relative, null);
        unset($index[$relative]);
        $folder = str_contains($relative, '/') ? substr($relative, 0, strrpos($relative, '/') + 1) : '';
        $renamed[] = ['from' => $id, 'to' => encode_id($folder . $name)];
    } catch (ApiError $e) {
        $errors[] = ['id' => $id, 'error' => $e->getMessage()];
    }
}
write_index($CONFIG, $index);
json_response(['ok' => true, 'renamed' => $renamed, 'errors' => $errors]);
