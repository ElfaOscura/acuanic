<?php
/**
 * POST api/save-tags.php   (multipart/form-data, cabecera X-Acuanic: 1)
 *   id           id de la pista
 *   data         JSON: {title, artist, album, year, genre, track, lyrics}
 *   version      versión leída (opcional; evita pisar cambios externos)
 *   cover        archivo JPG/PNG (opcional)
 *   removeCover  "1" para quitar las portadas
 */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
guard_write();

if (!$_POST && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
    throw new ApiError('La petición supera post_max_size de PHP', 413);
}
[$path, $relative] = resolve_id($CONFIG, $_POST['id'] ?? null);

$input = json_decode(is_string($_POST['data'] ?? null) ? $_POST['data'] : '', true);
if (!is_array($input)) {
    throw new ApiError('Datos inválidos');
}

// Lista blanca de campos y límites.
$limits = ['title' => 500, 'artist' => 500, 'album' => 500, 'year' => 4, 'genre' => 100, 'track' => 9, 'lyrics' => 100_000];
$data = [];
foreach ($limits as $field => $max) {
    if (!array_key_exists($field, $input)) {
        continue;
    }
    $value = $input[$field];
    if (!is_string($value) || mb_strlen($value) > $max) {
        throw new ApiError("Campo '$field' inválido o demasiado largo");
    }
    $value = str_replace(["\0", "\r\n", "\r"], ['', "\n", "\n"], $value);
    $data[$field] = $field === 'lyrics' ? rtrim($value) : trim($value);
}
if (($data['year'] ?? '') !== '' && !preg_match('/^\d{4}$/', $data['year'])) {
    throw new ApiError('El año debe tener 4 dígitos');
}
if (($data['track'] ?? '') !== '' && !preg_match('#^\d{1,4}(/\d{1,4})?$#', $data['track'])) {
    throw new ApiError('Número de pista inválido (ej. 3 o 3/12)');
}

// Portada: se valida el contenido real, no el nombre ni el MIME del cliente.
$cover = null;
$upload = $_FILES['cover'] ?? null;
if ($upload && $upload['error'] !== UPLOAD_ERR_NO_FILE) {
    if (in_array($upload['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
        throw new ApiError('La imagen supera upload_max_filesize de PHP', 413);
    }
    if ($upload['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($upload['tmp_name'])) {
        throw new ApiError('Falló la subida de la imagen');
    }
    if ($upload['size'] > $CONFIG['max_cover_bytes']) {
        throw new ApiError('La portada no puede superar 5 MB', 413);
    }
    $info = @getimagesize($upload['tmp_name']);
    if (!$info || !in_array($info['mime'], ['image/jpeg', 'image/png'], true)) {
        throw new ApiError('La portada debe ser un JPG o PNG válido', 415);
    }
    $cover = ['mime' => $info['mime'], 'data' => file_get_contents($upload['tmp_name'])];
}

// Un guardado a la vez.
if (!is_dir($CONFIG['storage_dir'])) {
    mkdir($CONFIG['storage_dir'], 0775, true);
}
$lock = fopen($CONFIG['storage_dir'] . '/write.lock', 'c');
flock($lock, LOCK_EX);

$version = $_POST['version'] ?? '';
if ($version !== '' && $version !== file_version($path)) {
    throw new ApiError('El archivo cambió fuera de Acuanic. Vuelve a abrirlo.', 409);
}

Id3::write($path, $data, $cover, ($_POST['removeCover'] ?? '') === '1');

$track = track_summary($CONFIG, $path, $relative);
$index = read_index($CONFIG);
$index[$relative] = ['version' => index_version($path), 'track' => $track];
write_index($CONFIG, $index);

json_response(['ok' => true, 'track' => $track, 'version' => file_version($path)]);
