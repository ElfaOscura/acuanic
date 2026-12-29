/**
 * Adaptador de Android. Los archivos los maneja el plugin nativo AcuanicFiles
 * y las etiquetas ID3 se leen y escriben en native/id3.js.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import * as id3 from '../../native/id3.js';

const TEXT_LIMITS = { title: 500, artist: 500, album: 500, year: 4, genre: 100, track: 9, lyrics: 100_000 };
const MAX_COVER = 5 * 1024 * 1024;

const toId = (path) => btoa(String.fromCharCode(...new TextEncoder().encode(path)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromId = (id) => new TextDecoder().decode(
  Uint8Array.from(atob(id.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const stored = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};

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

/** @returns {import('../fileAdapter.js').FileAdapter} */
export function createAdapter(files = registerPlugin('AcuanicFiles'), convert = Capacitor.convertFileSrc) {
  let folder = stored('acuanic.folder', 'Music');
  let base = '';
  const thumbs = new Map(); // id -> data URL de la miniatura
  const versions = new Map();
  let fullCover = null; // URL blob de la última portada grande

  // Con un oyente de @capacitor/app, el botón "atrás" se gestiona aquí.
  if (files && Capacitor.isNativePlatform?.()) {
    App.addListener('backButton', ({ canGoBack }) => (canGoBack ? history.back() : App.minimizeApp()));
  }

  const call = async (method, options = {}) => {
    try {
      return await files[method]({ root: folder, ...options });
    } catch (e) {
      throw new Error(e?.message || 'No se pudo acceder al archivo.');
    }
  };
  const read = async (path, offset, length) => fromBase64((await call('read', { path, offset, length })).data);
  const version = (info) => `${info.mtime}-${info.size}`;

  async function loadTag(path, info) {
    const head = await read(path, 0, 10);
    const header = id3.parseHeader(head);
    const data = header.size ? await read(path, 10, header.size) : new Uint8Array(0);
    const tail = info.size >= header.audioStart + 128 ? await read(path, -128, 128) : new Uint8Array(0);
    return id3.parse(head, data, tail);
  }

  async function summarize(path, info) {
    const tags = id3.readFields(await loadTag(path, info));
    const name = path.split('/').pop().replace(/\.mp3$/i, '');
    const thumb = await thumbnail(tags.cover);
    return {
      id: toId(path), path,
      title: tags.title || name, artist: tags.artist, album: tags.album,
      year: tags.year, genre: tags.genre, track: tags.track,
      hasCover: !!tags.cover, hasLyrics: !!tags.lyrics.trim() || info.lrc, thumb,
    };
  }

  const remember = (track) => thumbs.set(track.id, track.thumb);

  return {
    name: 'capacitor',

    /** Ajustes que solo existen en el teléfono. */
    device: {
      getFolder: () => folder,
      setFolder(value) {
        folder = value.trim().replace(/^\/+|\/+$/g, '') || 'Music';
        localStorage.setItem('acuanic.folder', JSON.stringify(folder));
      },
      hasAccess: async () => (await files.hasAccess()).granted,
      requestAccess: () => files.requestAccess(),
    },

    async scanLibrary() {
      if (!(await files.hasAccess()).granted) {
        const error = new Error('Da permiso de acceso a los archivos para ver tu música.');
        error.code = 'NO_ACCESS';
        throw error;
      }
      const listed = await call('list');
      base = listed.base;
      const cache = await openCache();
      const tracks = [];
      const errors = [];
      for (const info of listed.files) {
        const key = `1|${base}/${info.path}`;
        const stamp = `${version(info)}${info.lrc ? '-lrc' : ''}`;
        try {
          const cached = await cache.get(key);
          const track = cached?.stamp === stamp ? cached.track : await summarize(info.path, info);
          if (cached?.stamp !== stamp) await cache.set(key, { stamp, track });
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
      const info = await call('stat', { path });
      const { cover, ...tags } = id3.readFields(await loadTag(path, info));
      const summary = await summarize(path, info);
      remember(summary);
      versions.set(id, version(info));
      let lrc = '';
      if (info.lrc) lrc = new TextDecoder().decode(await read(path.replace(/\.mp3$/i, '.lrc'), 0, 512 * 1024));
      return { ...summary, ...tags, lrc, version: version(info) };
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
        const mime = id3.imageMime(bytes);
        if (bytes.length > MAX_COVER || !['image/jpeg', 'image/png'].includes(mime)) {
          throw new Error('La portada debe ser un JPG o PNG de hasta 5 MB');
        }
        image = { mime, data: bytes };
      }

      const info = await call('stat', { path });
      if (expected && expected !== version(info)) throw new Error('El archivo cambió fuera de Acuanic. Vuelve a abrirlo.');
      const tag = await loadTag(path, info);
      const head = id3.buildTag(tag, data, image, !!removeCover);
      await call('replaceTag', { path, head: toBase64(head), audioStart: tag.audioStart, trimEnd: tag.v1 ? 128 : 0 });

      const after = await call('stat', { path });
      const track = await summarize(path, after);
      remember(track);
      versions.set(id, version(after));
      return { track, version: version(after) };
    },

    async getCoverUrl(id, { full = false } = {}) {
      const thumb = thumbs.get(id);
      if (!thumb || !full) return thumb ?? null;
      const path = fromId(id);
      const { cover } = id3.readFields(await loadTag(path, await call('stat', { path })));
      if (!cover) return null;
      // Se conservan dos usos a la vez (editor y reproductor) antes de liberar.
      if (fullCover) { const old = fullCover; setTimeout(() => URL.revokeObjectURL(old), 60_000); }
      fullCover = URL.createObjectURL(new Blob([cover.data], { type: cover.mime }));
      return fullCover;
    },

    async getAudioUrl(id) {
      const path = fromId(id).split('/').map(encodeURIComponent).join('/');
      const root = base.split('/').map(encodeURIComponent).join('/');
      return `${convert(`${root}/${path}`)}?v=${versions.get(id) ?? ''}`;
    },

    async deleteTracks(ids) {
      const deleted = [];
      const errors = [];
      for (const id of ids) {
        try {
          await call('trash', { path: fromId(id) });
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
          if (name.length > 180 || !/^[^<>:"/\\|?*\x00-\x1F]+\.mp3$/i.test(name) || name.startsWith('.')) {
            throw new Error('Nombre no válido');
          }
          const path = fromId(id);
          const next = path.slice(0, path.lastIndexOf('/') + 1) + name;
          if (next === path) continue;
          await call('rename', { path, name });
          thumbs.delete(id);
          renamed.push({ from: id, to: toId(next) });
        } catch (e) {
          errors.push({ id, error: e.message });
        }
      }
      return { renamed, errors };
    },

    async getPlaylists() {
      return stored('acuanic.playlists', []);
    },

    async savePlaylists(playlists) {
      localStorage.setItem('acuanic.playlists', JSON.stringify(playlists));
    },
  };
}
