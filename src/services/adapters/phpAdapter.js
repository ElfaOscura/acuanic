/** Adaptador de desarrollo: API PHP en Laragon (vía proxy de Vite en /api). */

const BASE = import.meta.env.VITE_API_BASE || 'api';

async function request(url, options) {
  let response;
  try {
    response = await fetch(`${BASE}/${url}`, options);
  } catch {
    throw new Error('No hay conexión con la API local.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    throw new Error(body?.error || `La API no respondió (HTTP ${response.status}). ¿Está Laragon encendido? Revisa API_TARGET.`);
  }
  return body;
}

/** @returns {import('../fileAdapter.js').FileAdapter} */
export function createAdapter() {
  const thumbs = new Map(); // id -> nombre de miniatura
  const versions = new Map(); // id -> versión, para recargar el audio tras guardar
  const remember = (track) => thumbs.set(track.id, track.thumb);

  return {
    name: 'php',

    async scanLibrary() {
      const { tracks, errors } = await request('scan.php');
      thumbs.clear();
      tracks.forEach(remember);
      return { tracks, errors };
    },

    async readTags(id) {
      const { track } = await request(`scan.php?id=${encodeURIComponent(id)}`);
      remember(track);
      versions.set(id, track.version);
      return track;
    },

    async saveTags(id, { cover, removeCover, version, ...tags }) {
      const form = new FormData();
      form.set('id', id);
      form.set('data', JSON.stringify(tags));
      if (version) form.set('version', version);
      if (cover) form.set('cover', cover);
      if (removeCover) form.set('removeCover', '1');

      const result = await request('save-tags.php', { method: 'POST', headers: { 'X-Acuanic': '1' }, body: form });
      remember(result.track);
      versions.set(id, result.version);
      return result;
    },

    async getCoverUrl(id, { full = false } = {}) {
      const thumb = thumbs.get(id);
      if (!thumb) return null;
      return full
        ? `${BASE}/cover.php?id=${encodeURIComponent(id)}&v=${encodeURIComponent(thumb)}`
        : `${BASE}/cover.php?thumb=${encodeURIComponent(thumb)}`;
    },

    async deleteTracks(ids) {
      const { deleted, errors } = await request('delete.php', {
        method: 'POST',
        headers: { 'X-Acuanic': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      deleted.forEach((id) => thumbs.delete(id));
      return { deleted, errors };
    },

    async renameTracks(items) {
      const { renamed, errors } = await request('rename.php', {
        method: 'POST',
        headers: { 'X-Acuanic': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      return { renamed, errors };
    },

    async getPlaylists() {
      return (await request('playlists.php')).playlists;
    },

    async savePlaylists(playlists) {
      await request('playlists.php', {
        method: 'POST',
        headers: { 'X-Acuanic': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlists }),
      });
    },

    async getAudioUrl(id) {
      return `${BASE}/stream.php?id=${encodeURIComponent(id)}&v=${versions.get(id) ?? ''}`;
    },
  };
}
