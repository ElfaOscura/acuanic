<?php
/**
 * Diagnóstico de portadas (solo terminal, no modifica nada):
 *   php api/diagnose.php
 *   php api/diagnose.php "D:/OtraCarpeta"
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/lib/Id3.php';
require __DIR__ . '/lib/library.php';

final class ApiError extends RuntimeException
{
    public function __construct(string $message, public int $status = 400)
    {
        parent::__construct($message);
    }
}

$config = require __DIR__ . '/lib/config.php';
$root = realpath($argv[1] ?? $config['music_root']);
if ($root === false) {
    exit("La carpeta no existe.\n");
}
echo "Carpeta: $root\nGD: " . (function_exists('imagecreatefromstring') ? 'sí' : 'no') . "\n\n";

$files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
foreach ($files as $file) {
    if (!$file->isFile() || strtolower($file->getExtension()) !== 'mp3') {
        continue;
    }
    try {
        $cover = Id3::read($file->getPathname())['cover'];
        if ($cover) {
            $result = 'portada incrustada ' . $cover['mime'] . ', ' . round(strlen($cover['data']) / 1024) . ' KB';
        } else {
            $images = glob(addcslashes($file->getPath(), '*?[') . '/*.{jpg,jpeg,png,JPG,JPEG,PNG}', GLOB_BRACE) ?: [];
            $result = 'SIN portada incrustada'
                . ($images ? ' (hay imagen suelta en la carpeta: ' . basename($images[0]) . ')' : '');
        }
    } catch (Throwable $e) {
        $result = 'ERROR: ' . $e->getMessage();
    }
    echo substr($file->getPathname(), strlen($root) + 1) . "\n    $result\n";
}
