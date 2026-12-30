<?php
/**
 * GET api/stream.php?path=<ruta relativa> con soporte de Range (necesario para adelantar).
 * Responde en bloques de 1 MB para no dejar el archivo abierto (en Windows impediría guardar).
 */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

$path = resolve_path($CONFIG, $_GET['path'] ?? null);
$size = filesize($path);
$start = 0;
$end = $size - 1;

header('Content-Type: ' . AUDIO_TYPES[extension_of($path)]);
header('Accept-Ranges: bytes');
header('Cache-Control: no-store');

if (preg_match('/^bytes=(\d*)-(\d*)$/', $_SERVER['HTTP_RANGE'] ?? '', $m) && ($m[1] !== '' || $m[2] !== '')) {
    if ($m[1] === '') {
        $start = max(0, $size - (int) $m[2]);
    } else {
        $start = (int) $m[1];
        $end = $m[2] !== '' ? min((int) $m[2], $end) : $end;
    }
    if ($start > $end) {
        http_response_code(416);
        header("Content-Range: bytes */$size");
        exit;
    }
    $end = min($end, $start + 1024 * 1024 - 1);
    http_response_code(206);
    header("Content-Range: bytes $start-$end/$size");
}

header('Content-Length: ' . ($end - $start + 1));
discard_output();
$fh = fopen($path, 'rb');
fseek($fh, $start);
for ($left = $end - $start + 1; $left > 0 && !feof($fh); $left -= strlen($chunk)) {
    $chunk = (string) fread($fh, min(65536, $left));
    echo $chunk;
}
fclose($fh);
