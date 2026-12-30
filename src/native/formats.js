/**
 * Etiquetas de MP3 (ID3), M4A/AAC, FLAC y OGG (Vorbis y Opus).
 *
 * Cada formato lee a través de un `reader` {size, read(offset, length)} y, al guardar,
 * devuelve un plan: trozos nuevos (Uint8Array) y trozos del original ({copy:[inicio, largo]}).
 * El audio nunca se recodifica.
 */
import * as id3 from './id3.js';

export const EXTENSIONS = ['mp3', 'm4a', 'flac', 'ogg', 'oga', 'opus'];
export const extensionOf = (path) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();
export const stripExtension = (name) => name.replace(/\.(mp3|m4a|flac|ogg|oga|opus)$/i, '');

const TEXT_FIELDS = ['title', 'artist', 'album', 'year', 'genre', 'track', 'lyrics'];
const empty = () => ({ title: '', artist: '', album: '', year: '', genre: '', track: '', lyrics: '', cover: null });
const MAX_HEADER = 40 * 1024 * 1024;

/* ---------- Bytes ---------- */

function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const latin1 = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return s; };
const utf8 = (s) => new TextEncoder().encode(s);
const text = (b) => new TextDecoder().decode(b);
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const be32 = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const le32 = (n) => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
const changed = (changes, current, key) => changes[key] !== undefined && changes[key] !== current[key];
const unsupported = (what) => new Error(`Formato no compatible: ${what}`);
const picture = (data) => {
  const mime = id3.imageMime(data);
  return mime ? { mime, data } : null;
};

/* ---------- MP3 ---------- */

async function mp3Load(reader) {
  const head = await reader.read(0, 10);
  const header = id3.parseHeader(head);
  const data = header.size ? await reader.read(10, header.size) : new Uint8Array(0);
  const tail = reader.size >= header.audioStart + 128 ? await reader.read(reader.size - 128, 128) : new Uint8Array(0);
  return id3.parse(head, data, tail);
}

const mp3 = {
  read: async (reader) => id3.readFields(await mp3Load(reader)),
  async write(reader, changes, cover, removeCover) {
    const tag = await mp3Load(reader);
    const head = id3.buildTag(tag, changes, cover, removeCover);
    return [head, { copy: [tag.audioStart, reader.size - tag.audioStart - (tag.v1 ? 128 : 0)] }];
  },
};

/* ---------- Comentarios Vorbis (FLAC y OGG) ---------- */

const VORBIS = { title: 'TITLE', artist: 'ARTIST', album: 'ALBUM', year: 'DATE', genre: 'GENRE', track: 'TRACKNUMBER', lyrics: 'LYRICS' };

function parseComments(b) {
  const v = view(b);
  let at = 0;
  const next = () => {
    if (at + 4 > b.length) throw new Error('Etiquetas dañadas');
    const n = v.getUint32(at, true);
    at += 4;
    if (at + n > b.length) throw new Error('Etiquetas dañadas');
    at += n;
    return b.subarray(at - n, at);
  };
  const vendor = next();
  if (at + 4 > b.length) throw new Error('Etiquetas dañadas');
  const count = v.getUint32(at, true);
  at += 4;
  const items = [];
  for (let i = 0; i < count; i++) {
    const raw = next();
    const eq = raw.indexOf(61);
    items.push({ key: latin1(raw.subarray(0, Math.max(eq, 0))).toUpperCase(), raw });
  }
  return { vendor, items, end: at };
}

const buildComments = ({ vendor, items }) => join(
  le32(vendor.length), vendor, le32(items.length), ...items.flatMap((c) => [le32(c.raw.length), c.raw]),
);
const comment = (key, value) => ({ key, raw: utf8(`${key}=${value}`) });
const valueOf = (c) => text(c.raw.subarray(c.key.length + 1));

function commentFields(items) {
  const get = (...keys) => {
    for (const key of keys) {
      const found = items.find((c) => c.key === key);
      if (found) return valueOf(found);
    }
    return '';
  };
  const out = empty();
  out.title = get('TITLE');
  out.artist = get('ARTIST');
  out.album = get('ALBUM');
  out.year = get('DATE', 'YEAR').slice(0, 4);
  out.genre = get('GENRE');
  out.track = get('TRACKNUMBER');
  const total = get('TRACKTOTAL', 'TOTALTRACKS');
  if (out.track && total && !out.track.includes('/')) out.track += `/${total}`;
  out.lyrics = get('LYRICS', 'UNSYNCEDLYRICS').replace(/\r\n?/g, '\n');
  return out;
}

/** Cambia solo las claves editadas; el resto de comentarios se conserva tal cual. */
function editComments(items, changes) {
  const current = commentFields(items);
  for (const field of TEXT_FIELDS) {
    if (!changed(changes, current, field)) continue;
    const replaced = [VORBIS[field]];
    if (field === 'year') replaced.push('YEAR');
    if (field === 'lyrics') replaced.push('UNSYNCEDLYRICS');
    if (field === 'track') replaced.push('TRACKTOTAL', 'TOTALTRACKS');
    items = items.filter((c) => !replaced.includes(c.key));
    const value = changes[field];
    if (value === '') continue;
    if (field === 'track') {
      const [number, total] = value.split('/');
      items.push(comment('TRACKNUMBER', number));
      if (total) items.push(comment('TRACKTOTAL', total));
    } else {
      items.push(comment(VORBIS[field], value));
    }
  }
  return items;
}

/* Bloque PICTURE: igual en FLAC y, en base64, dentro de los comentarios OGG. */

function parsePicture(b) {
  try {
    const v = view(b);
    const type = v.getUint32(0);
    let at = 8 + v.getUint32(4);
    at += 4 + v.getUint32(at) + 16;
    const size = v.getUint32(at);
    return { type, cover: picture(b.subarray(at + 4, at + 4 + size)) };
  } catch {
    return { type: -1, cover: null };
  }
}

const buildPicture = ({ mime, data }) => join(
  be32(3), be32(mime.length), ascii(mime), be32(0), new Uint8Array(16), be32(data.length), data,
);

/** La portada frontal (tipo 3) o, si no hay, la primera imagen. */
function shownPicture(list) {
  const valid = list.filter((p) => p.cover);
  return valid.find((p) => p.type === 3) ?? valid[0] ?? null;
}

/* ---------- FLAC ---------- */

async function flacLoad(reader) {
  let at = 0;
  const first = await reader.read(0, 10);
  if (latin1(first.subarray(0, 3)) === 'ID3') at = id3.parseHeader(first).audioStart;
  if (latin1(await reader.read(at, 4)) !== 'fLaC') throw unsupported('no es un FLAC válido');
  const start = at;
  at += 4;
  const blocks = [];
  for (let last = false; !last;) {
    const h = await reader.read(at, 4);
    if (h.length < 4) throw new Error('FLAC dañado');
    last = !!(h[0] & 0x80);
    const type = h[0] & 0x7f;
    const size = (h[1] << 16) | (h[2] << 8) | h[3];
    if (type === 127 || at + 4 + size > reader.size || at + size > MAX_HEADER) throw new Error('FLAC dañado');
    blocks.push({ type, data: type === 1 ? new Uint8Array(0) : await reader.read(at + 4, size) });
    at += 4 + size;
  }
  return { start, audio: at, blocks };
}

const flac = {
  async read(reader) {
    const { blocks } = await flacLoad(reader);
    const comments = blocks.find((b) => b.type === 4);
    const out = commentFields(comments ? parseComments(comments.data).items : []);
    out.cover = shownPicture(blocks.filter((b) => b.type === 6).map((b) => parsePicture(b.data)))?.cover ?? null;
    return out;
  },
  async write(reader, changes, cover, removeCover) {
    const { start, audio, blocks } = await flacLoad(reader);
    const old = blocks.find((b) => b.type === 4);
    const comments = old ? parseComments(old.data) : { vendor: utf8('Acuanic'), items: [] };
    comments.items = editComments(comments.items, changes);
    let next = blocks.filter((b) => b.type !== 1 && b.type !== 4);
    if (removeCover) next = next.filter((b) => b.type !== 6);
    else if (cover) {
      const shown = shownPicture(next.filter((b) => b.type === 6).map((b) => ({ ...parsePicture(b.data), block: b })));
      next = next.filter((b) => !(b.type === 6 && (b === shown?.block || parsePicture(b.data).type === 3)));
      next.push({ type: 6, data: buildPicture(cover) });
    }
    next.splice(1, 0, { type: 4, data: buildComments(comments) });
    next.push({ type: 1, data: new Uint8Array(4096) });
    const parts = [ascii('fLaC')];
    next.forEach((b, i) => {
      const n = b.data.length;
      if (n > 0xffffff) throw new Error('La portada o la letra son demasiado grandes para FLAC');
      parts.push(Uint8Array.of(b.type | (i === next.length - 1 ? 0x80 : 0), n >> 16, (n >> 8) & 255, n & 255), b.data);
    });
    const plan = [join(...parts), { copy: [audio, reader.size - audio] }];
    if (start) plan.unshift({ copy: [0, start] });
    return plan;
  },
};

/* ---------- OGG (Vorbis y Opus) ---------- */

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i << 24;
  for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  return c >>> 0;
});

function seal(page) {
  page.fill(0, 22, 26);
  let crc = 0;
  for (const x of page) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ x) & 255]) >>> 0;
  view(page).setUint32(22, crc, true);
  return page;
}

/** Lee las cabeceras: el paquete de identificación, el de comentarios y (Vorbis) el de configuración. */
async function oggLoad(reader) {
  const packets = [];
  let pending = [];
  let at = 0;
  let serial = null;
  let needed = 2;
  let codec = null;
  let firstPage = 0;
  let pages = 0; // páginas de cabecera después de la primera
  while (packets.length < needed) {
    const h = await reader.read(at, 27);
    if (h.length < 27 || latin1(h.subarray(0, 4)) !== 'OggS') throw new Error('OGG dañado');
    const lacing = await reader.read(at + 27, h[26]);
    const size = lacing.reduce((a, b) => a + b, 0);
    const id = view(h).getUint32(14, true);
    if (serial !== null && id !== serial) throw unsupported('OGG con varias pistas');
    serial = id;
    const body = await reader.read(at + 27 + h[26], size);
    let from = 0;
    let length = 0;
    for (let i = 0; i < lacing.length; i++) {
      length += lacing[i];
      if (lacing[i] === 255) continue;
      pending.push(body.subarray(from, from + length));
      packets.push(join(...pending));
      pending = [];
      from += length;
      length = 0;
      if (packets.length === 1) {
        const magic = latin1(packets[0].subarray(0, 8));
        if (magic === 'OpusHead') codec = 'opus';
        else if (magic.slice(0, 7) === '\x01vorbis') { codec = 'vorbis'; needed = 3; }
        else throw unsupported('OGG que no es Vorbis ni Opus');
      }
      if (packets.length === needed && i !== lacing.length - 1) throw unsupported('cabeceras OGG no estándar');
    }
    if (length) pending.push(body.subarray(from, from + length));
    at += 27 + h[26] + size;
    if (!firstPage) {
      if (packets.length !== 1) throw unsupported('cabeceras OGG no estándar');
      firstPage = at;
    } else pages++;
    if (at > MAX_HEADER) throw new Error('Cabecera OGG demasiado grande');
  }
  const prefix = codec === 'opus' ? 8 : 7;
  const comments = parseComments(packets[1].subarray(prefix));
  return { codec, serial, firstPage, audio: at, pages, comments, magic: packets[1].subarray(0, prefix), extra: packets[1].subarray(prefix + comments.end), setup: packets[2] };
}

/** Reparte paquetes en páginas numeradas desde `sequence`. */
function paginate(packets, serial, sequence) {
  const segments = [];
  for (const packet of packets) {
    for (let at = 0; ; at += 255) {
      const chunk = packet.subarray(at, at + 255);
      segments.push({ chunk, ends: chunk.length < 255 });
      if (chunk.length < 255) break;
    }
  }
  const pages = [];
  for (let i = 0; i < segments.length; i += 255) {
    const group = segments.slice(i, i + 255);
    const h = new Uint8Array(27);
    h.set(ascii('OggS'));
    h[5] = i > 0 && !segments[i - 1].ends ? 1 : 0; // continúa el paquete anterior
    const granule = group.some((s) => s.ends) ? 0 : 0xff;
    h.fill(granule, 6, 14);
    view(h).setUint32(14, serial, true);
    view(h).setUint32(18, sequence + pages.length, true);
    h[26] = group.length;
    pages.push(seal(join(h, Uint8Array.from(group, (s) => s.chunk.length), ...group.map((s) => s.chunk))));
  }
  return pages;
}

/** Si cambia el número de páginas de cabecera hay que renumerar las de audio. */
function renumber(data, serial, shift) {
  const out = data.slice();
  for (let at = 0; at + 27 <= out.length;) {
    if (latin1(out.subarray(at, at + 4)) !== 'OggS') throw new Error('OGG dañado; no se modifica');
    const n = out[at + 26];
    let size = 27 + n;
    for (let i = 0; i < n; i++) size += out[at + 27 + i];
    if (at + size > out.length) throw new Error('OGG cortado; no se modifica');
    const page = out.subarray(at, at + size);
    if (view(page).getUint32(14, true) !== serial || page[5] & 2) throw unsupported('OGG encadenado o con varias pistas');
    view(page).setUint32(18, (view(page).getUint32(18, true) + shift) >>> 0, true);
    seal(page);
    at += size;
  }
  return out;
}

const PICTURE_KEY = 'METADATA_BLOCK_PICTURE';
function fromBase64(s) {
  try { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); } catch { return new Uint8Array(0); }
}
function toBase64(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const oggPicture = (c) => ({ ...parsePicture(fromBase64(valueOf(c))), item: c });

const ogg = {
  async read(reader) {
    const { comments } = await oggLoad(reader);
    const out = commentFields(comments.items);
    out.cover = shownPicture(comments.items.filter((c) => c.key === PICTURE_KEY).map(oggPicture))?.cover ?? null;
    return out;
  },
  async write(reader, changes, cover, removeCover) {
    const o = await oggLoad(reader);
    let items = editComments(o.comments.items, changes);
    if (removeCover) items = items.filter((c) => c.key !== PICTURE_KEY && c.key !== 'COVERART');
    else if (cover) {
      const pictures = items.filter((c) => c.key === PICTURE_KEY).map(oggPicture);
      const shown = shownPicture(pictures);
      items = items.filter((c) => c.key !== 'COVERART'
        && !(c.key === PICTURE_KEY && (c === shown?.item || oggPicture(c).type === 3)));
      items.push(comment(PICTURE_KEY, toBase64(buildPicture(cover))));
    }
    const tags = join(o.magic, buildComments({ vendor: o.comments.vendor, items }),
      o.codec === 'vorbis' ? Uint8Array.of(1) : o.extra);
    const pages = paginate(o.codec === 'vorbis' ? [tags, o.setup] : [tags], o.serial, 1);
    const first = await reader.read(0, o.firstPage);
    const length = reader.size - o.audio;
    const shift = pages.length - o.pages;
    const audio = shift ? renumber(await reader.read(o.audio, length), o.serial, shift) : { copy: [o.audio, length] };
    return [join(first, ...pages), audio];
  },
};

/* ---------- M4A (AAC) ---------- */

function atoms(b) {
  const list = [];
  for (let at = 0; at + 8 <= b.length;) {
    let size = view(b).getUint32(at);
    let head = 8;
    if (size === 1) { size = Number(view(b).getBigUint64(at + 8)); head = 16; }
    else if (size === 0) size = b.length - at;
    if (size < head || at + size > b.length) throw new Error('M4A dañado');
    list.push({ type: latin1(b.subarray(at + 4, at + 8)), head, start: at, body: b.subarray(at + head, at + size), raw: b.subarray(at, at + size) });
    at += size;
  }
  return list;
}
const atom = (type, ...parts) => {
  const body = join(...parts);
  return join(be32(body.length + 8), ascii(type), body);
};
const child = (b, type) => atoms(b).find((a) => a.type === type);
const path = (b, ...types) => types.reduce((body, type) => (body ? child(body, type)?.body : undefined), b);

async function m4aLoad(reader) {
  let at = 0;
  let moov = null;
  while (at + 8 <= reader.size) {
    const h = await reader.read(at, 16);
    let size = view(h).getUint32(0);
    if (size === 1) size = Number(view(h).getBigUint64(8));
    else if (size === 0) size = reader.size - at;
    const type = latin1(h.subarray(4, 8));
    if (at === 0 && type !== 'ftyp') throw unsupported('no es un M4A válido');
    if (size < 8 || at + size > reader.size) throw new Error('M4A dañado');
    if (type === 'moof') throw unsupported('M4A fragmentado');
    if (type === 'moov') {
      if (size > MAX_HEADER) throw new Error('Cabecera M4A demasiado grande');
      moov = { start: at, size, raw: await reader.read(at, size) };
    }
    at += size;
  }
  if (!moov) throw new Error('M4A dañado: falta moov');
  const [root] = atoms(moov.raw);
  const codecs = atoms(root.body).filter((a) => a.type === 'trak').map((trak) => {
    const handler = path(trak.body, 'mdia', 'hdlr');
    const stsd = path(trak.body, 'mdia', 'minf', 'stbl', 'stsd');
    return { kind: handler ? latin1(handler.subarray(8, 12)) : '', codec: stsd ? latin1(stsd.subarray(12, 16)) : '' };
  });
  if (codecs.some((c) => c.kind === 'vide')) throw unsupported('contiene vídeo');
  const sound = codecs.find((c) => c.kind === 'soun');
  if (sound?.codec !== 'mp4a') throw unsupported(sound?.codec === 'alac' ? 'M4A sin pérdida (ALAC)' : 'M4A que no es AAC');
  const udta = child(root.body, 'udta')?.body;
  const meta = udta ? child(udta, 'meta')?.body : undefined;
  // En MP4 "meta" lleva 4 bytes de versión; en QuickTime no.
  const flags = meta && latin1(meta.subarray(4, 8)) !== 'hdlr' ? 4 : 0;
  const ilst = meta ? child(meta.subarray(flags), 'ilst')?.body : undefined;
  return { moov, body: root.body, udta, meta, flags, items: ilst ? atoms(ilst) : [] };
}

const data = (item) => {
  const found = item && child(item.body, 'data');
  return found ? { type: view(found.body).getUint32(0), value: found.body.subarray(8) } : null;
};
const item = (key, type, ...values) => atom(key, ...values.map((v) => atom('data', be32(type), be32(0), v)));
const KEYS = { title: '\xa9nam', artist: '\xa9ART', album: '\xa9alb', year: '\xa9day', genre: '\xa9gen', track: 'trkn', lyrics: '\xa9lyr' };

function m4aFields(items) {
  const find = (key) => data(items.find((a) => a.type === key));
  const str = (key) => { const d = find(key); return d ? text(d.value) : ''; };
  const out = empty();
  for (const field of ['title', 'artist', 'album', 'genre']) out[field] = str(KEYS[field]);
  out.year = str(KEYS.year).slice(0, 4);
  out.lyrics = str(KEYS.lyrics).replace(/\r\n?/g, '\n');
  const trkn = find('trkn')?.value;
  if (trkn?.length >= 4) {
    const number = view(trkn).getUint16(2);
    const total = trkn.length >= 6 ? view(trkn).getUint16(4) : 0;
    if (number) out.track = total ? `${number}/${total}` : String(number);
  }
  if (!out.genre) {
    // gnre: número del género ID3v1 más uno.
    const gnre = find('gnre')?.value;
    if (gnre?.length >= 2) out.genre = id3.genreName(String(view(gnre).getUint16(0) - 1));
  }
  const covr = find('covr');
  if (covr) out.cover = picture(covr.value);
  return out;
}

/** Ajusta las posiciones del audio cuando "moov" cambia de tamaño y está delante de él. */
function shiftOffsets(body, from, delta) {
  for (const a of atoms(body)) {
    if (['trak', 'mdia', 'minf', 'stbl'].includes(a.type)) shiftOffsets(a.body, from, delta);
    if (a.type !== 'stco' && a.type !== 'co64') continue;
    const v = view(a.body);
    const count = v.getUint32(4);
    for (let i = 0; i < count; i++) {
      if (a.type === 'stco') {
        const at = 8 + i * 4;
        if (v.getUint32(at) >= from) v.setUint32(at, v.getUint32(at) + delta);
      } else {
        const at = 8 + i * 8;
        if (v.getBigUint64(at) >= BigInt(from)) v.setBigUint64(at, v.getBigUint64(at) + BigInt(delta));
      }
    }
  }
}

const m4a = {
  read: async (reader) => m4aFields((await m4aLoad(reader)).items),
  async write(reader, changes, cover, removeCover) {
    const m = await m4aLoad(reader);
    const current = m4aFields(m.items);
    let items = m.items.map((a) => ({ type: a.type, raw: a.raw }));
    const replace = (types, raw, type) => {
      items = items.filter((a) => !types.includes(a.type));
      if (raw) items.push({ type, raw });
    };
    for (const field of TEXT_FIELDS) {
      if (!changed(changes, current, field)) continue;
      const value = changes[field];
      const key = KEYS[field];
      let raw = null;
      if (value !== '' && field === 'track') {
        const [number, total = 0] = value.split('/').map(Number);
        raw = item('trkn', 0, Uint8Array.of(0, 0, number >> 8, number & 255, total >> 8, total & 255, 0, 0));
      } else if (value !== '') raw = item(key, 1, utf8(value));
      replace(field === 'genre' ? [key, 'gnre'] : [key], raw, key);
    }
    if (removeCover) replace(['covr']);
    else if (cover) {
      // La primera imagen es la que se muestra; las demás se conservan.
      const old = m.items.find((a) => a.type === 'covr');
      const rest = old ? atoms(old.body).slice(1).map((a) => a.raw) : [];
      replace(['covr'], atom('covr', atom('data', be32(cover.mime === 'image/png' ? 14 : 13), be32(0), cover.data), ...rest), 'covr');
    }

    const ilst = atom('ilst', ...items.map((a) => a.raw));
    const others = (b) => (b ? atoms(b) : []);
    const hdlr = atom('hdlr', new Uint8Array(8), ascii('mdirappl'), new Uint8Array(9));
    const metaRest = others(m.meta?.subarray(m.flags)).filter((a) => a.type !== 'ilst' && a.type !== 'free').map((a) => a.raw);
    const meta = atom('meta', new Uint8Array(m.meta ? m.flags : 4), ...(m.meta ? metaRest : [hdlr]), ilst);
    const udtaRest = others(m.udta).filter((a) => a.type !== 'meta').map((a) => a.raw);
    const udta = atom('udta', meta, ...udtaRest);
    const moov = atom('moov', ...others(m.body).filter((a) => a.type !== 'udta').map((a) => a.raw), udta);

    const end = m.moov.start + m.moov.size;
    const delta = moov.length - m.moov.size;
    if (delta) shiftOffsets(moov.subarray(8), end, delta);
    return [{ copy: [0, m.moov.start] }, moov, { copy: [end, reader.size - end] }];
  },
};

/* ---------- Entrada ---------- */

const BY_EXTENSION = { mp3, m4a, flac, ogg, oga: ogg, opus: ogg };

export function formatFor(name) {
  const format = BY_EXTENSION[extensionOf(name)];
  if (!format) throw unsupported(extensionOf(name));
  return format;
}
