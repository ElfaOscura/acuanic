<?php
declare(strict_types=1);

/**
 * Lector/escritor ID3 mínimo, sin dependencias.
 * Lee ID3v2.2, 2.3, 2.4 (y v1 como respaldo). Escribe siempre ID3v2.3, el más compatible.
 * Los frames que Acuanic no edita se conservan. Si alguno no se puede convertir
 * sin perderlo, se aborta y el archivo no se toca.
 *
 * ¿Por qué no ffmpeg? Guarda la letra como frame TXXX, no como USLT.
 */
final class Id3
{
    private const TEXT = ['title' => 'TIT2', 'artist' => 'TPE1', 'album' => 'TALB', 'genre' => 'TCON', 'track' => 'TRCK'];

    private const V22 = [
        'TT1' => 'TIT1', 'TT2' => 'TIT2', 'TT3' => 'TIT3', 'TP1' => 'TPE1', 'TP2' => 'TPE2', 'TP3' => 'TPE3',
        'TP4' => 'TPE4', 'TAL' => 'TALB', 'TYE' => 'TYER', 'TCO' => 'TCON', 'TRK' => 'TRCK', 'TPA' => 'TPOS',
        'TCM' => 'TCOM', 'TEN' => 'TENC', 'TSS' => 'TSSE', 'TBP' => 'TBPM', 'TCR' => 'TCOP', 'TPB' => 'TPUB',
        'TXX' => 'TXXX', 'COM' => 'COMM', 'ULT' => 'USLT', 'PIC' => 'APIC', 'CNT' => 'PCNT', 'POP' => 'POPM',
        'UFI' => 'UFID', 'WXX' => 'WXXX',
    ];

    /* ================= Lectura ================= */

    public static function read(string $path): array
    {
        $tag = self::parse($path);
        $out = ['title' => '', 'artist' => '', 'album' => '', 'year' => '', 'genre' => '', 'track' => '', 'lyrics' => '', 'cover' => null];

        foreach (self::TEXT as $field => $id) {
            $out[$field] = self::textValue($tag['frames'], $id);
        }
        $year = self::textValue($tag['frames'], 'TYER') ?: self::textValue($tag['frames'], 'TDRC');
        $out['year'] = substr($year, 0, 4);
        $out['genre'] = self::genreName($out['genre']);

        foreach ($tag['frames'] as $f) {
            if ($f['id'] === 'USLT' && !$f['opaque'] && strlen($f['body']) > 4) {
                $enc = ord($f['body'][0]);
                [, $text] = self::splitTerminated(substr($f['body'], 4), $enc);
                $out['lyrics'] = str_replace(["\r\n", "\r"], "\n", rtrim(self::decode($text, $enc), "\0"));
                break;
            }
        }
        $i = self::coverIndex($tag['frames']);
        if ($i !== null) {
            $out['cover'] = self::parseApic($tag['frames'][$i]['body']);
        }

        if (!$tag['hasV2'] && $tag['v1'] !== null) {
            foreach ($tag['v1'] as $k => $v) {
                $out[$k] = $v;
            }
        }
        return $out;
    }

    /* ================= Escritura ================= */

    /**
     * @param array      $data  title, artist, album, year, genre, track, lyrics (solo los presentes)
     * @param array|null $cover ['mime'=>..., 'data'=>...] para reemplazar la portada
     */
    public static function write(string $path, array $data, ?array $cover = null, bool $removeCover = false): void
    {
        $tag = self::parse($path);
        $current = self::read($path);
        if ($tag['damaged']) {
            throw new ApiError('Etiqueta ID3 dañada o no estándar: no se modifica para no perder datos', 422);
        }
        $frames = $tag['frames'];

        // Si solo había ID3v1, sus valores pasan a v2 para no perderlos.
        if (!$tag['hasV2'] && $tag['v1'] !== null) {
            $data += $tag['v1'];
            $current = array_fill_keys(array_keys($current), '');
        }

        foreach (self::TEXT as $field => $id) {
            if (isset($data[$field]) && $data[$field] !== $current[$field]) {
                $frames = self::replace($frames, [$id], $data[$field] === '' ? null : [$id, "\x01" . self::utf16($data[$field])]);
            }
        }
        if (isset($data['year']) && $data['year'] !== $current['year']) {
            $frames = self::replace($frames, ['TYER', 'TDRC', 'TDAT'], $data['year'] === '' ? null : ['TYER', "\x00" . $data['year']]);
        }
        if (isset($data['lyrics']) && $data['lyrics'] !== $current['lyrics']) {
            // Se reemplaza la primera letra (la que muestra la app); otros idiomas se conservan.
            $lang = 'spa';
            $at = null;
            foreach ($frames as $i => $f) {
                if ($f['id'] === 'USLT') {
                    $lang = substr($f['body'], 1, 3);
                    $at = $i;
                    break;
                }
            }
            if ($at !== null) {
                array_splice($frames, $at, 1);
            }
            if (trim($data['lyrics']) !== '') {
                $frames[] = self::frame('USLT', "\x01" . $lang . "\xFF\xFE\x00\x00" . self::utf16($data['lyrics']));
            }
        }

        if ($removeCover) {
            $frames = array_values(array_filter($frames, fn($f) => $f['id'] !== 'APIC'));
        } elseif ($cover !== null) {
            $shown = self::coverIndex($frames);
            if ($shown !== null) {
                array_splice($frames, $shown, 1);
            }
            $frames = array_values(array_filter($frames, fn($f) => !($f['id'] === 'APIC' && self::apicType($f['body']) === 3)));
            $frames[] = self::frame('APIC', "\x00" . $cover['mime'] . "\x00\x03\x00" . $cover['data']);
        }

        self::rewrite($path, $frames, $tag['audioStart'], $tag['v1'] !== null);
    }

    private static function rewrite(string $path, array $frames, int $audioStart, bool $hasV1): void
    {
        $body = '';
        foreach ($frames as $f) {
            $body .= $f['id'] . pack('N', strlen($f['body'])) . $f['flags'] . $f['body'];
        }
        $body .= str_repeat("\0", 2048); // margen para otras herramientas
        $n = strlen($body);
        $header = "ID3\x03\x00\x00" . chr(($n >> 21) & 127) . chr(($n >> 14) & 127) . chr(($n >> 7) & 127) . chr($n & 127);

        // Se escribe en un temporal y se renombra: un fallo no corrompe el original.
        $tmp = $path . '.acuanic-' . bin2hex(random_bytes(4)) . '.tmp';
        $in = fopen($path, 'rb');
        $out = fopen($tmp, 'xb');
        if (!$in || !$out) {
            throw new ApiError('No se pudo abrir el archivo para escribir', 500);
        }
        try {
            $length = filesize($path) - $audioStart - ($hasV1 ? 128 : 0);
            $ok = fwrite($out, $header . $body) === strlen($header) + $n
                && stream_copy_to_stream($in, $out, $length, $audioStart) === $length;
        } finally {
            fclose($in);
            fclose($out);
        }
        if ($ok) {
            // En Windows el rename falla mientras otro proceso tenga abierto el MP3.
            for ($try = 0; $try < 10; $try++) {
                if (@rename($tmp, $path)) {
                    clearstatcache(true, $path);
                    return;
                }
                usleep(200_000);
            }
        }
        @unlink($tmp);
        throw new ApiError('No se pudo guardar (¿archivo en uso o de solo lectura?)', 423);
    }

    /* ================= Parser ================= */

    private static function parse(string $path): array
    {
        $fh = fopen($path, 'rb');
        if (!$fh) {
            throw new ApiError('No se pudo leer el archivo', 500);
        }
        $result = ['damaged' => false, 'frames' => [], 'audioStart' => 0, 'hasV2' => false, 'v1' => null];

        $head = (string) fread($fh, 10);
        if (strlen($head) === 10 && str_starts_with($head, 'ID3')) {
            $version = ord($head[3]);
            $flags = ord($head[5]);
            $size = self::syncsafe(substr($head, 6, 4));
            if ($version < 2 || $version > 4 || $size > 64 * 1024 * 1024) {
                fclose($fh);
                throw new ApiError("Etiqueta ID3v2.$version no soportada", 422);
            }
            $data = $size > 0 ? (string) stream_get_contents($fh, $size) : '';
            $result['hasV2'] = true;
            $result['audioStart'] = 10 + $size + (($version === 4 && ($flags & 0x10)) ? 10 : 0);
            if ($version < 4 && ($flags & 0x80)) {
                $data = str_replace("\xFF\x00", "\xFF", $data);
            }
            if ($version > 2 && ($flags & 0x40)) { // cabecera extendida
                $ext = $version === 4 ? self::syncsafe(substr($data, 0, 4)) : unpack('N', substr($data, 0, 4))[1] + 4;
                $data = substr($data, $ext);
            }
            $result['frames'] = self::parseFrames($data, $version, $result['damaged']);
        }

        if (filesize($path) >= $result['audioStart'] + 128) {
            fseek($fh, -128, SEEK_END);
            $v1 = (string) fread($fh, 128);
            if (str_starts_with($v1, 'TAG')) {
                $t = fn(int $from, int $len) => trim(self::decode(explode("\0", substr($v1, $from, $len))[0], 0));
                $result['v1'] = [
                    'title' => $t(3, 30), 'artist' => $t(33, 30), 'album' => $t(63, 30), 'year' => $t(93, 4),
                    'track' => ($v1[125] === "\0" && ord($v1[126]) > 0) ? (string) ord($v1[126]) : '',
                    'genre' => self::genreName(ord($v1[127]) < 80 ? (string) ord($v1[127]) : ''),
                ];
            }
        }
        fclose($fh);
        return $result;
    }

    private static function parseFrames(string $data, int $version, bool &$damaged): array
    {
        $frames = [];
        $pos = 0;
        $headerLen = $version === 2 ? 6 : 10;
        $idLen = $version === 2 ? 3 : 4;

        while ($pos + $headerLen <= strlen($data)) {
            $id = substr($data, $pos, $idLen);
            if (!preg_match('/^[A-Z0-9]+$/', $id)) {
                $damaged = trim(substr($data, $pos), "\0") !== ''; // si no es relleno, algo se leyó mal
                break;
            }
            $raw = substr($data, $pos + $idLen, $version === 2 ? 3 : 4);
            $size = match ($version) {
                2 => unpack('N', "\0" . $raw)[1],
                3 => unpack('N', $raw)[1],
                4 => self::v24Size($data, $pos, $raw),
            };
            $flags = $version === 2 ? "\0\0" : substr($data, $pos + 8, 2);
            $body = substr($data, $pos + $headerLen, $size);
            if (strlen($body) !== $size) {
                throw new ApiError('Etiqueta ID3 dañada; no se modifica el archivo', 422);
            }
            $pos += $headerLen + $size;
            if ($size === 0) {
                continue;
            }

            $f2 = ord($flags[1]);
            $opaque = false; // comprimido o cifrado
            if ($version === 3) {
                $opaque = (bool) ($f2 & 0xC0);
            } elseif ($version === 4) {
                if ($f2 & 0x0C) {
                    throw new ApiError("Frame $id comprimido/cifrado: no se puede conservar", 422);
                }
                if ($f2 & 0x01) {
                    $body = substr($body, 4);
                }
                if ($f2 & 0x02) {
                    $body = str_replace("\xFF\x00", "\xFF", $body);
                }
                $flags = "\0\0";
            } elseif ($version === 2) {
                if (!isset(self::V22[$id])) {
                    throw new ApiError("Frame ID3v2.2 '$id' desconocido: no se puede conservar", 422);
                }
                $id = self::V22[$id];
                if ($id === 'APIC') {
                    $mime = substr($body, 1, 3) === 'PNG' ? 'image/png' : 'image/jpeg';
                    $body = $body[0] . $mime . "\0" . substr($body, 4);
                }
            }
            // Fechas de v2.4 (algunas herramientas las ponen también en v2.3) -> frames v2.3.
            if ($version >= 3 && !$opaque && ($id === 'TDRC' || $id === 'TDOR')) {
                $date = rtrim(self::decode(substr($body, 1), ord($body[0])), "\0");
                if (preg_match('/^(\d{4})(?:-(\d{2})-(\d{2}))?/', $date, $m)) {
                    if ($id === 'TDRC' && isset($m[3])) {
                        $frames[] = self::frame('TDAT', "\x00" . $m[3] . $m[2]);
                    }
                    $id = $id === 'TDRC' ? 'TYER' : 'TORY';
                    $body = "\x00" . $m[1];
                }
            }
            if (!$opaque) {
                $body = self::toV23Encoding($id, $body);
            }
            $frames[] = ['id' => $id, 'body' => $body, 'flags' => $version === 3 ? $flags : "\0\0", 'opaque' => $opaque];
        }
        return $frames;
    }

    /**
     * ID3v2.4 exige tamaños "syncsafe", pero algunos programas los escriben como en v2.3.
     * Se elige la lectura tras la cual empieza otro frame, el relleno o el final.
     */
    private static function v24Size(string $data, int $pos, string $raw): int
    {
        $safe = self::syncsafe($raw);
        $plain = unpack('N', $raw)[1];
        $fits = function (int $size) use ($data, $pos): bool {
            $next = $pos + 10 + $size;
            if ($next >= strlen($data)) {
                return $next === strlen($data);
            }
            return $data[$next] === "\0" || preg_match('/^[A-Z0-9]{4}/', substr($data, $next, 4)) === 1;
        };
        if ($safe === $plain) {
            return $safe;
        }
        return (max(array_map('ord', str_split($raw))) < 128 && $fits($safe)) || !$fits($plain) ? $safe : $plain;
    }

    /** v2.3 no admite UTF-16BE (2) ni UTF-8 (3): se convierten a UTF-16 con BOM. */
    private static function toV23Encoding(string $id, string $body): string
    {
        $hasText = $id[0] === 'T' || in_array($id, ['COMM', 'USLT', 'APIC', 'WXXX'], true);
        if (!$hasText || $body === '' || ord($body[0]) < 2) {
            return $body;
        }
        $enc = ord($body[0]);
        $rest = substr($body, 1);
        $z = "\x00\x00";

        if ($id === 'APIC') {
            [$mime, $after] = self::splitTerminated($rest, 0);
            [$desc, $image] = self::splitTerminated(substr($after, 1), $enc);
            return "\x01" . $mime . "\0" . $after[0] . self::utf16(self::decode($desc, $enc)) . $z . $image;
        }
        if ($id === 'COMM' || $id === 'USLT') {
            [$desc, $text] = self::splitTerminated(substr($rest, 3), $enc);
            return "\x01" . substr($rest, 0, 3) . self::utf16(self::decode($desc, $enc)) . $z . self::utf16(self::decode(rtrim($text, "\0"), $enc));
        }
        if ($id === 'WXXX') {
            [$desc, $url] = self::splitTerminated($rest, $enc);
            return "\x01" . self::utf16(self::decode($desc, $enc)) . $z . $url;
        }
        $text = rtrim(self::decode($rest, $enc), "\0");
        if ($id === 'TXXX') {
            [$desc, $value] = array_pad(explode("\0", $text, 2), 2, '');
            return "\x01" . self::utf16($desc) . $z . self::utf16($value);
        }
        return "\x01" . self::utf16(str_replace("\0", '/', $text));
    }

    /* ================= Utilidades ================= */

    private static function frame(string $id, string $body): array
    {
        return ['id' => $id, 'body' => $body, 'flags' => "\0\0", 'opaque' => false];
    }

    private static function replace(array $frames, array $ids, ?array $new): array
    {
        $frames = array_values(array_filter($frames, fn($f) => !in_array($f['id'], $ids, true)));
        if ($new !== null) {
            $frames[] = self::frame($new[0], $new[1]);
        }
        return $frames;
    }

    private static function textValue(array $frames, string $id): string
    {
        foreach ($frames as $f) {
            if ($f['id'] === $id && !$f['opaque']) {
                return trim(explode("\0", self::decode(substr($f['body'], 1), ord($f['body'][0])))[0]);
            }
        }
        return '';
    }

    /** Portada frontal (tipo 3) o, si no hay, la primera imagen. */
    private static function coverIndex(array $frames): ?int
    {
        $first = null;
        foreach ($frames as $i => $f) {
            if ($f['id'] !== 'APIC' || $f['opaque']) {
                continue;
            }
            if (self::apicType($f['body']) === 3) {
                return $i;
            }
            $first ??= $i;
        }
        return $first;
    }

    private static function apicType(string $body): int
    {
        $end = strpos($body, "\0", 1);
        return ($end === false || !isset($body[$end + 1])) ? -1 : ord($body[$end + 1]);
    }

    private static function parseApic(string $body): ?array
    {
        [$mime, $after] = self::splitTerminated(substr($body, 1), 0);
        [, $image] = self::splitTerminated(substr($after, 1), ord($body[0]));
        if ($image === '') {
            return null;
        }
        // El MIME declarado no es fiable: solo se sirven imágenes reconocidas.
        $real = @getimagesizefromstring($image)['mime'] ?? null;
        return $real ? ['mime' => $real, 'data' => $image] : null;
    }

    /** Divide "cadena\0resto" respetando el terminador de 2 bytes de UTF-16. */
    private static function splitTerminated(string $s, int $enc): array
    {
        if ($enc === 1 || $enc === 2) {
            for ($i = 0; $i + 1 < strlen($s); $i += 2) {
                if ($s[$i] === "\0" && $s[$i + 1] === "\0") {
                    return [substr($s, 0, $i), substr($s, $i + 2)];
                }
            }
        } elseif (($i = strpos($s, "\0")) !== false) {
            return [substr($s, 0, $i), substr($s, $i + 1)];
        }
        return [$s, ''];
    }

    private static function decode(string $s, int $enc): string
    {
        if ($enc === 3) {
            return $s;
        }
        if ($enc === 0) {
            return mb_convert_encoding($s, 'UTF-8', 'ISO-8859-1');
        }
        $from = $enc === 2 ? 'UTF-16BE' : 'UTF-16LE';
        if (str_starts_with($s, "\xFF\xFE")) {
            $from = 'UTF-16LE';
            $s = substr($s, 2);
        } elseif (str_starts_with($s, "\xFE\xFF")) {
            $from = 'UTF-16BE';
            $s = substr($s, 2);
        }
        return str_replace("\u{FEFF}", '', mb_convert_encoding($s, 'UTF-8', $from));
    }

    private static function utf16(string $utf8): string
    {
        return "\xFF\xFE" . mb_convert_encoding($utf8, 'UTF-16LE', 'UTF-8');
    }

    private static function syncsafe(string $b): int
    {
        return (ord($b[0]) << 21) | (ord($b[1]) << 14) | (ord($b[2]) << 7) | ord($b[3]);
    }

    private static function genreName(string $genre): string
    {
        if (preg_match('/^\((\d+)\)(.+)$/', $genre, $m)) {
            return $m[2];
        }
        if (!preg_match('/^\(?(\d+)\)?$/', $genre, $m)) {
            return $genre;
        }
        $list = explode(',', 'Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,Alternative Rock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,Native American,Cabaret,New Wave,Psychedelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock');
        return $list[(int) $m[1]] ?? $genre;
    }
}
