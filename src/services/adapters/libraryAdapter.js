/**
 * Biblioteca de audio sobre un acceso a archivos sencillo. La usan los adaptadores de PHP
 * y de Android: las etiquetas se leen y escriben aquí (native/formats.js) y el backend solo
 * lista, lee trozos, escribe en un temporal, renombra y manda a la papelera.
 */
import { imageMime } from '../../native/id3.js';
import { extensionOf, formatFor, stripExtension, EXTENSIONS } from '../../native/formats.js';

const TEXT_LIMITS = { title: 500, artist: 500, album: 500, year: 4, genre: 100, track: 9, lyrics: 100_000 };
const MAX_COVER = 5 * 1024 * 1024;
const CHUNK = 1024 * 1024; // lo máximo que se envía de una vez
const HEAD = 96 * 1024; // casi todas las cabeceras caben aquí: una sola lectura

const toId = (path) => btoa(String.fromCharCode(...new TextEncoder().encode(path)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromId = (id) => new TextDecoder().decode(
  Uint8Array.from(atob(id.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
const version = (info) => `${info.mtime}-${info.size}`;
const lrcPath = (path) => `${stripExtension(path)}.lrc`;

/* ---------- Caché del índice (IndexedDB) ---------- */

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function openCache() {
  try {
    const request = indexedDB.open('acuanic', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('tracks');
    const db = await done(request);
    const store = (mode) => db.transaction('tracks', mode).objectStore('tracks');
    return {
      get: (key) => done(store('readonly').get(key)),
      set: (key, value) => done(store('readwrite').put(value, key)),
    };
  } catch {
    return { get: async () => null, set: async () => {} };
  }
}

async function thumbnail(cover, size = 256) {
  if (!cover) return null;
  try {
    const bitmap = await createImageBitmap(new Blob([cover.data], { type: cover.mime }));
    const side = Math.min(bitmap.width, bitmap.height);
    const out = Math.min(size, side);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = out;
    canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, out, out);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    return null;
  }
}

/**
 * @param {object} files  list, stat, read, begin, append, copy, commit, abort, rename, trash
 * @param {(base: string, path: string, version: string) => string} mediaUrl
 */
export function createLibraryAdapter(files, mediaUrl) {
  let base = '';
  const thumbs = new Map(); // id -> data URL de la miniatura
  const versions = new Map();
  let fullCover = null; // URL blob de la última portada grande

  function reader(path, size) {
    let head = null;
    return {
      size,
      async read(offset, length) {
        length = Math.max(0, Math.min(length, size - offset));
        if (!length) return new Uint8Array(0);
        if (offset + length <= HEAD) {
          head ??= await files.read({ path, offset: 0, length: Math.min(HEAD, size) });
          return head.subarray(offset, offset + length);
        }
        return files.read({ path, offset, length });
      },
    };
  }
  const readFile = (path, info) => formatFor(path).read(reader(path, info.size));

  function summarize(path, info, tags, thumb) {
    return {
      id: toId(path), path,
      title: tags.title || stripExtension(path.split('/').pop()), artist: tags.artist, album: tags.album,
      year: tags.year, genre: tags.genre, track: tags.track,
      hasCover: !!tags.cover, hasLyrics: !!tags.lyrics.trim() || info.lrc, thumb,
    };
  }
  async function summary(path, info, tags) {
    return summarize(path, info, tags, await thumbnail(tags.cover));
  }
  const remember = (track) => thumbs.set(track.id, track.thumb);

  /** Escribe el plan en un temporal y solo entonces sustituye el original. */
  async function apply(path, info, plan) {
    const { token } = await files.begin({ path });
    try {
      for (const part of plan) {
        if (part.copy) {
          const [offset, length] = part.copy;
          if (length) await files.copy({ path, token, offset, length });
        } else {
          for (let at = 0; at < part.length; at += CHUNK) {
            await files.append({ path, token, bytes: part.subarray(at, at + CHUNK) });
          }
        }
      }
      await files.commit({ path, token, size: info.size, mtime: info.mtime });
    } catch (e) {
      await files.abort({ path, token }).catch(() => {});
      throw e;
    }
  }

  return {
    async scanLibrary() {
      const listed = await files.list();
      base = listed.base;
      const cache = await openCache();
      const tracks = [];
      const errors = [];
      for (const info of listed.files) {
        const key = `2|${base}/${info.path}`;
        const stamp = `${version(info)}${info.lrc ? '-lrc' : ''}`;
        try {
          const cached = await cache.get(key);
          let track = cached?.stamp === stamp ? cached.track : null;
          if (!track) {
            track = await summary(info.path, info, await readFile(info.path, info));
            await cache.set(key, { stamp, track });
          }
          versions.set(track.id, version(info));
          remember(track);
          tracks.push(track);
        } catch (e) {
          errors.push({ path: info.path, error: e.message });
        }
      }
      tracks.sort((a, b) => a.artist.localeCompare(b.artist) || a.album.localeCompare(b.album)
        || (parseInt(a.track, 10) || 0) - (parseInt(b.track, 10) || 0) || a.title.localeCompare(b.title));
      return { tracks, errors };
    },

    async readTags(id) {
      const path = fromId(id);
      const info = await files.stat({ path });
      const tags = await readFile(path, info);
      const track = await summary(path, info, tags);
      remember(track);
      versions.set(id, version(info));
      let lrc = '';
      if (info.lrc) {
        lrc = new TextDecoder().decode(await files.read({ path: lrcPath(path), offset: 0, length: 512 * 1024 }));
      }
      const { cover, ...fields } = tags;
      return { ...track, ...fields, lrc, version: version(info) };
    },

    async saveTags(id, { cover, removeCover, version: expected, ...input }) {
      const path = fromId(id);
      const data = {};
      for (const [field, max] of Object.entries(TEXT_LIMITS)) {
        if (input[field] === undefined) continue;
        const value = String(input[field]).replace(/\0/g, '').replace(/\r\n?/g, '\n');
        if (value.length > max) throw new Error(`Campo '${field}' demasiado largo`);
        data[field] = field === 'lyrics' ? value.trimEnd() : value.trim();
      }
      if (data.year && !/^\d{4}$/.test(data.year)) throw new Error('El año debe tener 4 dígitos');
      if (data.track && !/^\d{1,4}(\/\d{1,4})?$/.test(data.track)) throw new Error('Número de pista inválido (ej. 3 o 3/12)');
      let image = null;
      if (cover) {
        const bytes = new Uint8Array(await cover.arrayBuffer());
        const mime = imageMime(bytes);
        if (bytes.length > MAX_COVER || !['image/jpeg', 'image/png'].includes(mime)) {
          throw new Error('La portada debe ser un JPG o PNG de hasta 5 MB');
        }
        image = { mime, data: bytes };
      }

      const info = await files.stat({ path });
      if (expected && expected !== version(info)) throw new Error('El archivo cambió fuera de Acuanic. Vuelve a abrirlo.');
      const plan = await formatFor(path).write(reader(path, info.size), data, image, !!removeCover);
      await apply(path, info, plan);

      const after = await files.stat({ path });
      const track = await summary(path, after, await readFile(path, after));
      remember(track);
      versions.set(id, version(after));
      return { track, version: version(after) };
    },

    async getCoverUrl(id, { full = false } = {}) {
      const thumb = thumbs.get(id);
      if (!thumb || !full) return thumb ?? null;
      const path = fromId(id);
      const { cover } = await readFile(path, await files.stat({ path }));
      if (!cover) return null;
      // Se conservan dos usos a la vez (editor y reproductor) antes de liberar.
      if (fullCover) { const old = fullCover; setTimeout(() => URL.revokeObjectURL(old), 60_000); }
      fullCover = URL.createObjectURL(new Blob([cover.data], { type: cover.mime }));
      return fullCover;
    },

    async getAudioUrl(id) {
      return mediaUrl(base, fromId(id), versions.get(id) ?? '');
    },

    async deleteTracks(ids) {
      const deleted = [];
      const errors = [];
      for (const id of ids) {
        try {
          await files.trash({ path: fromId(id) });
          thumbs.delete(id);
          deleted.push(id);
        } catch (e) {
          errors.push({ id, error: e.message });
        }
      }
      return { deleted, errors };
    },

    async renameTracks(items) {
      const renamed = [];
      const errors = [];
      for (const { id, name } of items) {
        try {
          const path = fromId(id);
          // El formato no cambia al renombrar.
          if (name.length > 180 || !/^[^<>:"/\\|?*\x00-\x1F]+\.[a-z0-9]+$/i.test(name) || name.startsWith('.')
            || !EXTENSIONS.includes(extensionOf(name)) || extensionOf(name) !== extensionOf(path)) {
            throw new Error('Nombre no válido');
          }
          const next = path.slice(0, path.lastIndexOf('/') + 1) + name;
          if (next === path) continue;
          await files.rename({ path, name });
          thumbs.delete(id);
          renamed.push({ from: id, to: toId(next) });
        } catch (e) {
          errors.push({ id, error: e.message });
        }
      }
      return { renamed, errors };
    },
  };
}
