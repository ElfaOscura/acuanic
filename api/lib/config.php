<?php
declare(strict_types=1);

/**
 * Configuración de la API local.
 * Para cambiar valores crea api/lib/config.local.php (ignorado por git), p. ej.:
 *   <?php return ['music_root' => 'D:/Musica'];
 */
$config = [
    'music_root'      => getenv('ACUANIC_MUSIC_ROOT') ?: dirname(__DIR__, 2) . '/music',
    'storage_dir'     => dirname(__DIR__, 2) . '/storage',
    'thumb_size'      => 320,
    'max_cover_bytes' => 5 * 1024 * 1024,
    // Nombres de host aceptados (protege contra DNS rebinding).
    'allowed_hosts'   => ['localhost', '127.0.0.1', '[::1]', 'acuanic.test'],
];

if (is_file(__DIR__ . '/config.local.php')) {
    $config = array_merge($config, require __DIR__ . '/config.local.php');
}

return $config;
