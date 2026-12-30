/**
 * Lector/escritor ID3 para Android: traducción de api/lib/Id3.php.
 * Lee ID3v2.2, 2.3, 2.4 (y v1 como respaldo). Escribe siempre ID3v2.3.
 * Trabaja solo con la etiqueta; el audio lo copia el código nativo sin cargarlo en memoria.
 */
const TEXT = { title: 'TIT2', artist: 'TPE1', album: 'TALB', genre: 'TCON', track: 'TRCK' };
const V22 = {
  TT1: 'TIT1', TT2: 'TIT2', TT3: 'TIT3', TP1: 'TPE1', TP2: 'TPE2', TP3: 'TPE3', TP4: 'TPE4', TAL: 'TALB',
  TYE: 'TYER', TCO: 'TCON', TRK: 'TRCK', TPA: 'TPOS', TCM: 'TCOM', TEN: 'TENC', TSS: 'TSSE', TBP: 'TBPM',
  TCR: 'TCOP', TPB: 'TPUB', TXX: 'TXXX', COM: 'COMM', ULT: 'USLT', PIC: 'APIC', CNT: 'PCNT', POP: 'POPM',
  UFI: 'UFID', WXX: 'WXXX',
};
const GENRES = 'Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,Alternative Rock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,Native American,Cabaret,New Wave,Psychedelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock'.split(',');

/* ---------- Bytes ---------- */

const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const latin1 = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return s; };
const syncsafe = (b) => (((b[0] ?? 0) << 21) | ((b[1] ?? 0) << 14) | ((b[2] ?? 0) << 7) | (b[3] ?? 0)) >>> 0;
const uint32 = (b) => (b[0] ?? 0) * 2 ** 24 + (((b[1] ?? 0) << 16) | ((b[2] ?? 0) << 8) | (b[3] ?? 0));
const rtrimNul = (s) => s.replace(/\0+$/, '');
const trim = (s) => s.replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '');

function unsync(b) {
  const out = [];
  for (let i = 0; i < b.length; i++) {
    out.push(b[i]);
    if (b[i] === 0xff && b[i + 1] === 0) i++;
  }
  return Uint8Array.from(out);
}

function decode(b, enc) {
  if (enc === 3) return new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
  if (enc === 0 || enc === undefined) return latin1(b);
  let big = enc === 2;
  if (b[0] === 0xff && b[1] === 0xfe) { big = false; b = b.subarray(2); }
  else if (b[0] === 0xfe && b[1] === 0xff) { big = true; b = b.subarray(2); }
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) {
    s += String.fromCharCode(big ? (b[i] << 8) | b[i + 1] : (b[i + 1] << 8) | b[i]);
  }
  return s.replace(/\uFEFF/g, '');
}

function utf16(s) {
  const out = new Uint8Array(2 + s.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 + i * 2] = c & 255;
    out[3 + i * 2] = c >> 8;
  }
  return out;
}

/** Divide "cadena\0resto" respetando el terminador de 2 bytes de UTF-16. */
function split(b, enc) {
  if (enc === 1 || enc === 2) {
    for (let i = 0; i + 1 < b.length; i += 2) {
      if (b[i] === 0 && b[i + 1] === 0) return [b.subarray(0, i), b.subarray(i + 2)];
    }
  } else {
    const i = b.indexOf(0);
    if (i >= 0) return [b.subarray(0, i), b.subarray(i + 1)];
  }
  return [b, new Uint8Array(0)];
}

/* ---------- Lectura ---------- */

/** Cabecera de 10 bytes. size = bytes de la etiqueta que hay que leer a continuación. */
export function parseHeader(head) {
  if (head.length < 10 || latin1(head.subarray(0, 3)) !== 'ID3') return { hasV2: false, size: 0, audioStart: 0 };
  const version = head[3];
  const flags = head[5];
  const size = syncsafe(head.subarray(6, 10));
  if (version < 2 || version > 4 || size > 64 * 1024 * 1024) throw new Error(`Etiqueta ID3v2.${version} no soportada`);
  return { hasV2: true, version, flags, size, audioStart: 10 + size + (version === 4 && flags & 0x10 ? 10 : 0) };
}

function v24Size(data, pos, raw) {
  const safe = syncsafe(raw);
  const plain = uint32(raw);
  if (safe === plain) return safe;
  const fits = (size) => {
    const next = pos + 10 + size;
    if (next >= data.length) return next === data.length;
    return data[next] === 0 || /^[A-Z0-9]{4}/.test(latin1(data.subarray(next, next + 4)));
  };
  return (Math.max(...raw) < 128 && fits(safe)) || !fits(plain) ? safe : plain;
}

const frame = (id, body) => ({ id, body, flags: new Uint8Array(2), opaque: false });

function toV23Encoding(id, body) {
  const hasText = id[0] === 'T' || ['COMM', 'USLT', 'APIC', 'WXXX'].includes(id);
  if (!hasText || !body.length || body[0] < 2) return body;
  const enc = body[0];
  const rest = body.subarray(1);
  const one = Uint8Array.of(1);
  const z = new Uint8Array(2);
  if (id === 'APIC') {
    const [mime, after] = split(rest, 0);
    const [desc, image] = split(after.subarray(1), enc);
    return join(one, mime, Uint8Array.of(0, after[0]), utf16(decode(desc, enc)), z, image);
  }
  if (id === 'COMM' || id === 'USLT') {
    const [desc, text] = split(rest.subarray(3), enc);
    return join(one, rest.subarray(0, 3), utf16(decode(desc, enc)), z, utf16(rtrimNul(decode(text, enc))));
  }
  if (id === 'WXXX') {
    const [desc, url] = split(rest, enc);
    return join(one, utf16(decode(desc, enc)), z, url);
  }
  const text = rtrimNul(decode(rest, enc));
  if (id === 'TXXX') {
    const at = text.indexOf('\0');
    return join(one, utf16(at < 0 ? text : text.slice(0, at)), z, utf16(at < 0 ? '' : text.slice(at + 1)));
  }
  return join(one, utf16(text.replace(/\0/g, '/')));
}

function parseFrames(data, version) {
  const frames = [];
  let damaged = false;
  let pos = 0;
  const headerLen = version === 2 ? 6 : 10;
  const idLen = version === 2 ? 3 : 4;

  while (pos + headerLen <= data.length) {
    let id = latin1(data.subarray(pos, pos + idLen));
    if (!/^[A-Z0-9]+$/.test(id)) {
      damaged = data.subarray(pos).some((x) => ![0, 9, 10, 11, 13, 32].includes(x));
      break;
    }
    const raw = data.subarray(pos + idLen, pos + idLen + (version === 2 ? 3 : 4));
    const size = version === 2 ? (raw[0] << 16) | (raw[1] << 8) | raw[2]
      : version === 3 ? uint32(raw) : v24Size(data, pos, raw);
    let flags = version === 2 ? new Uint8Array(2) : data.slice(pos + 8, pos + 10);
    let body = data.subarray(pos + headerLen, pos + headerLen + size);
    if (body.length !== size) throw new Error('Etiqueta ID3 dañada; no se modifica el archivo');
    pos += headerLen + size;
    if (size === 0) continue;

    const f2 = flags[1];
    let opaque = false; // comprimido o cifrado
    if (version === 3) {
      opaque = !!(f2 & 0xc0);
    } else if (version === 4) {
      if (f2 & 0x0c) throw new Error(`Frame ${id} comprimido/cifrado: no se puede conservar`);
      if (f2 & 0x01) body = body.subarray(4);
      if (f2 & 0x02) body = unsync(body);
      flags = new Uint8Array(2);
    } else {
      if (!Object.hasOwn(V22, id)) throw new Error(`Frame ID3v2.2 '${id}' desconocido: no se puede conservar`);
      id = V22[id];
      if (id === 'APIC') {
        const mime = latin1(body.subarray(1, 4)) === 'PNG' ? 'image/png' : 'image/jpeg';
        body = join(body.subarray(0, 1), ascii(`${mime}\0`), body.subarray(4));
      }
    }
    if (version >= 3 && !opaque && (id === 'TDRC' || id === 'TDOR')) {
      const m = /^(\d{4})(?:-(\d{2})-(\d{2}))?/.exec(rtrimNul(decode(body.subarray(1), body[0])));
      if (m) {
        if (id === 'TDRC' && m[3]) frames.push(frame('TDAT', ascii(`\0${m[3]}${m[2]}`)));
        id = id === 'TDRC' ? 'TYER' : 'TORY';
        body = ascii(`\0${m[1]}`);
      }
    }
    if (!opaque) body = toV23Encoding(id, body);
    frames.push({ id, body, flags: version === 3 ? flags : new Uint8Array(2), opaque });
  }
  return { frames, damaged };
}

export function genreName(genre) {
  const named = /^\((\d+)\)(.+)$/.exec(genre);
  if (named) return named[2];
  const number = /^\(?(\d+)\)?$/.exec(genre);
  return number ? GENRES[Number(number[1])] ?? genre : genre;
}

function parseV1(tail) {
  if (tail.length < 128 || latin1(tail.subarray(0, 3)) !== 'TAG') return null;
  const t = (from, len) => trim(latin1(tail.subarray(from, from + len)).split('\0')[0]);
  return {
    title: t(3, 30), artist: t(33, 30), album: t(63, 30), year: t(93, 4),
    track: tail[125] === 0 && tail[126] > 0 ? String(tail[126]) : '',
    genre: genreName(tail[127] < 80 ? String(tail[127]) : ''),
  };
}

/**
 * @param head   primeros 10 bytes
 * @param data   los header.size bytes siguientes
 * @param tail   últimos 128 bytes (solo si el archivo mide >= audioStart + 128)
 */
export function parse(head, data, tail) {
  const header = parseHeader(head);
  let frames = [];
  let damaged = false;
  if (header.hasV2) {
    const { version, flags } = header;
    let body = data;
    if (version < 4 && flags & 0x80) body = unsync(body);
    if (version > 2 && flags & 0x40) body = body.subarray(version === 4 ? syncsafe(body) : uint32(body) + 4);
    ({ frames, damaged } = parseFrames(body, version));
  }
  return { hasV2: header.hasV2, audioStart: header.audioStart, frames, damaged, v1: parseV1(tail) };
}

function textValue(frames, id) {
  const f = frames.find((x) => x.id === id && !x.opaque);
  return f ? trim(decode(f.body.subarray(1), f.body[0]).split('\0')[0]) : '';
}

function apicType(body) {
  const end = body.indexOf(0, 1);
  return end < 0 || end + 1 >= body.length ? -1 : body[end + 1];
}

function coverIndex(frames) {
  let first = null;
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].id !== 'APIC' || frames[i].opaque) continue;
    if (apicType(frames[i].body) === 3) return i;
    first ??= i;
  }
  return first;
}

/** El MIME declarado no es fiable: se mira el contenido. */
export function imageMime(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && latin1(b.subarray(1, 4)) === 'PNG') return 'image/png';
  if (latin1(b.subarray(0, 4)) === 'GIF8') return 'image/gif';
  if (latin1(b.subarray(0, 4)) === 'RIFF' && latin1(b.subarray(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

export function readFields(tag) {
  const out = { title: '', artist: '', album: '', year: '', genre: '', track: '', lyrics: '', cover: null };
  for (const [field, id] of Object.entries(TEXT)) out[field] = textValue(tag.frames, id);
  out.year = (textValue(tag.frames, 'TYER') || textValue(tag.frames, 'TDRC')).slice(0, 4);
  out.genre = genreName(out.genre);
  const uslt = tag.frames.find((f) => f.id === 'USLT' && !f.opaque && f.body.length > 4);
  if (uslt) {
    const enc = uslt.body[0];
    const [, text] = split(uslt.body.subarray(4), enc);
    out.lyrics = rtrimNul(decode(text, enc).replace(/\r\n?/g, '\n'));
  }
  const i = coverIndex(tag.frames);
  if (i !== null) {
    const { body } = tag.frames[i];
    const [, after] = split(body.subarray(1), 0);
    const [, image] = split(after.subarray(1), body[0]);
    const mime = imageMime(image);
    if (mime) out.cover = { mime, data: image };
  }
  if (!tag.hasV2 && tag.v1) Object.assign(out, tag.v1);
  return out;
}

/* ---------- Escritura ---------- */

/** Devuelve la nueva etiqueta completa (cabecera incluida) que sustituye a la anterior. */
export function buildTag(tag, changes, cover = null, removeCover = false) {
  if (tag.damaged) throw new Error('Etiqueta ID3 dañada o no estándar: no se modifica para no perder datos');
  let data = { ...changes };
  let current = readFields(tag);
  let frames = tag.frames;
  if (!tag.hasV2 && tag.v1) {
    data = { ...tag.v1, ...data };
    current = {};
    for (const key of Object.keys(readFields(tag))) current[key] = '';
  }
  const replace = (ids, next) => {
    frames = frames.filter((f) => !ids.includes(f.id));
    if (next) frames.push(next);
  };
  const changed = (key) => data[key] !== undefined && data[key] !== current[key];

  for (const [field, id] of Object.entries(TEXT)) {
    if (changed(field)) replace([id], data[field] === '' ? null : frame(id, join(Uint8Array.of(1), utf16(data[field]))));
  }
  if (changed('year')) replace(['TYER', 'TDRC', 'TDAT'], data.year === '' ? null : frame('TYER', ascii(`\0${data.year}`)));
  if (changed('lyrics')) {
    const at = frames.findIndex((f) => f.id === 'USLT');
    const lang = at >= 0 ? frames[at].body.subarray(1, 4) : ascii('spa');
    if (at >= 0) frames = frames.filter((_, i) => i !== at);
    if (trim(data.lyrics) !== '') {
      frames = [...frames, frame('USLT', join(Uint8Array.of(1), lang, Uint8Array.of(0xff, 0xfe, 0, 0), utf16(data.lyrics)))];
    }
  }
  if (removeCover) {
    frames = frames.filter((f) => f.id !== 'APIC');
  } else if (cover) {
    const shown = coverIndex(frames);
    if (shown !== null) frames = frames.filter((_, i) => i !== shown);
    frames = frames.filter((f) => !(f.id === 'APIC' && apicType(f.body) === 3));
    frames.push(frame('APIC', join(ascii(`\0${cover.mime}\0\x03\0`), cover.data)));
  }

  const parts = [];
  for (const f of frames) {
    const n = f.body.length;
    parts.push(ascii(f.id), Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255), f.flags, f.body);
  }
  parts.push(new Uint8Array(2048)); // margen para otras herramientas
  const body = join(...parts);
  const n = body.length;
  return join(ascii('ID3\x03\0\0'), Uint8Array.of((n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127), body);
}
