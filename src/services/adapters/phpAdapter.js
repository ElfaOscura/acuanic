/** Adaptador de desarrollo: API PHP en Laragon (vía proxy de Vite en /api). */
import { createLibraryAdapter } from './libraryAdapter.js';

const BASE = import.meta.env.VITE_API_BASE || 'api';

async function send(url, options) {
  let response;
  try {
    response = await fetch(`${BASE}/${url}`, options);
  } catch {
    throw new Error('No hay conexión con la API local.');
  }
  const binary = response.ok && response.headers.get('Content-Type') === 'application/octet-stream';
  if (binary) return new Uint8Array(await response.arrayBuffer());
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    throw new Error(body?.error || `La API no respondió (HTTP ${response.status}). ¿Está Laragon encendido? Revisa API_TARGET.`);
  }
  return body;
}

const post = (action, params, body) => send(`files.php?${new URLSearchParams({ action, ...params })}`, {
  method: 'POST',
  headers: { 'X-Acuanic': '1', 'Content-Type': 'application/octet-stream' },
  body,
});

const files = {
  list: () => send('files.php?action=list'),
  stat: ({ path }) => send(`files.php?${new URLSearchParams({ action: 'stat', path })}`),
  read: ({ path, offset, length }) => send(`files.php?${new URLSearchParams({ action: 'read', path, offset, length })}`),
  begin: (o) => post('begin', o),
  append: ({ bytes, ...o }) => post('append', o, bytes),
  copy: (o) => post('copy', o),
  commit: (o) => post('commit', o),
  abort: (o) => post('abort', o),
  rename: (o) => post('rename', o),
  trash: (o) => post('trash', o),
};

/** @returns {import('../fileAdapter.js').FileAdapter} */
export function createAdapter() {
  const library = createLibraryAdapter(files, (base, path, version) => `${BASE}/stream.php?${new URLSearchParams({ path, v: version })}`);

  return {
    ...library,
    name: 'php',

    async getPlaylists() {
      return (await send('playlists.php')).playlists;
    },

    async savePlaylists(playlists) {
      await send('playlists.php', {
        method: 'POST',
        headers: { 'X-Acuanic': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlists }),
      });
    },
  };
}
