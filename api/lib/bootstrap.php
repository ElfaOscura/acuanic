<?php
declare(strict_types=1);

require_once __DIR__ . '/Id3.php';
require_once __DIR__ . '/library.php';

ini_set('display_errors', '0'); // los warnings romperían el JSON / el audio
// Retiene cualquier salida accidental (p. ej. el BOM que añaden algunos editores
// de Windows a config.local.php), que corrompería las imágenes y el audio.
ob_start();

$CONFIG = require __DIR__ . '/config.php';

final class ApiError extends RuntimeException
{
    public function __construct(string $message, public int $status = 400)
    {
        parent::__construct($message);
    }
}

set_exception_handler(function (Throwable $e): void {
    $status = $e instanceof ApiError ? $e->status : 500;
    error_log('[acuanic] ' . $e);
    json_response(['ok' => false, 'error' => $status === 500 ? 'Error interno: ' . $e->getMessage() : $e->getMessage()], $status);
});

function json_response(array $data, int $status = 200): never
{
    discard_output();
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

/** Descarta lo retenido antes de enviar datos. */
function discard_output(): void
{
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
}

/** Solo atiende peticiones dirigidas a esta máquina. No se envían cabeceras CORS. */
function guard_local(array $config): void
{
    // Aunque Apache escuche en la red local, la API solo responde a este equipo.
    if (!in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)) {
        throw new ApiError('Solo acceso local', 403);
    }
    $host = preg_replace('/:\d+$/', '', $_SERVER['HTTP_HOST'] ?? '');
    if (!in_array(strtolower($host), $config['allowed_hosts'], true)) {
        throw new ApiError('Host no permitido', 403);
    }
}

/**
 * Para peticiones que escriben: exige una cabecera propia. Otra web no puede
 * enviarla sin un preflight CORS, y el preflight falla porque no hay CORS.
 */
function guard_write(): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        throw new ApiError('Método no permitido', 405);
    }
    if (($_SERVER['HTTP_X_ACUANIC'] ?? '') !== '1') {
        throw new ApiError('Petición rechazada', 403);
    }
}

guard_local($CONFIG);
