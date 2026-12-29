/**
 * Búsqueda de letras (LRCLIB) y discos/portadas (iTunes Search y
 * MusicBrainz + Cover Art Archive).
 * Solo se envían título y artista, y solo cuando el usuario pulsa "Buscar".
 */
const LRCLIB = 'https://lrclib.net/api';
const MUSICBRAINZ = 'https://musicbrainz.org/ws/2';
const COVERS = 'https://coverartarchive.org';

const ITUNES = 'https://itunes.apple.com/search';
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Lo ya consultado no se vuelve a pedir mientras la app siga abierta.
const cache = new Map();
// Apple admite unas 20 consultas por minuto: se espera antes de pasarse.
const itunesCalls = [];
async function itunesTurn() {
  for (;;) {
    while (itunesCalls.length && Date.now() - itunesCalls[0] > 60_000) itunesCalls.shift();
    if (itunesCalls.length < 20) break;
    await pause(60_000 - (Date.now() - itunesCalls[0]) + 100);
  }
  itunesCalls.push(Date.now());
}

export const itunesEnabled = () => {
  try { return localStorage.getItem('acuanic.itunes') !== '0'; } catch { return true; }
};

/** GET con reintentos cuando el servicio está saturado (503) o limita las peticiones (429). */
async function getJson(url, service) {
  if (cache.has(url)) return cache.get(url);
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    } catch {
      throw new Error(`${service} no responde (sin conexión o bloqueado por el navegador)`);
    }
    if (response.ok) {
      const body = await response.json();
      if (cache.size >= 200) cache.delete(cache.keys().next().value);
      cache.set(url, body);
      return body;
    }
    if (![429, 503].includes(response.status) || attempt === 2) {
      throw new Error(`${service} respondió ${response.status}`);
    }
    await pause(1500 * (attempt + 1));
  }
}

export async function searchLyrics({ title, artist, duration }) {
  const query = new URLSearchParams({ track_name: title });
  if (artist) query.set('artist_name', artist);
  const results = await getJson(`${LRCLIB}/search?${query}`, 'LRCLIB');
  const distance = (r) => (duration ? Math.abs(r.duration - duration) : 0);
  return results
    .filter((r) => r.syncedLyrics || r.plainLyrics)
    .sort((a, b) => distance(a) - distance(b) || !!b.syncedLyrics - !!a.syncedLyrics)
    .slice(0, 6)
    .map((r) => ({
      title: r.trackName, artist: r.artistName, album: r.albumName || '',
      synced: !!r.syncedLyrics, lyrics: r.syncedLyrics || r.plainLyrics,
      difference: duration ? Math.round(distance(r)) : null,
    }));
}

// MusicBrainz admite una petición por segundo.
let last = 0;
async function musicbrainz(path) {
  const wait = Math.max(0, last + 1100 - Date.now());
  last = Date.now() + wait;
  await new Promise((resolve) => setTimeout(resolve, wait));
  return getJson(`${MUSICBRAINZ}/${path}`, 'MusicBrainz');
}

const quote = (s) => `"${s.replace(/["\\]/g, ' ')}"`;

async function searchMusicBrainz({ title, artist }) {
  const query = `recording:${quote(title)}${artist ? ` AND artist:${quote(artist)}` : ''}`;
  const { recordings = [] } = await musicbrainz(`recording?fmt=json&limit=15&query=${encodeURIComponent(query)}`);
  const groups = new Map();
  for (const recording of recordings) {
    for (const release of recording.releases ?? []) {
      const group = release['release-group'];
      if (!group) continue;
      // Primero álbumes originales; después recopilatorios y sencillos.
      const rank = (release.status === 'Official' ? 0 : 4)
        + (group['primary-type'] === 'Album' ? 0 : 2) + (group['secondary-types']?.length ? 1 : 0);
      const date = release.date || '';
      const found = groups.get(group.id);
      if (found && (found.rank < rank || (found.rank === rank && (found.date || '9') <= (date || '9')))) continue;
      groups.set(group.id, {
        rank, date, source: 'MusicBrainz',
        album: release.title,
        artist: recording['artist-credit']?.map((c) => c.name + (c.joinphrase || '')).join('') ?? '',
        title: recording.title,
        year: date.slice(0, 4),
        track: /^\d+$/.test(release.media?.[0]?.track?.[0]?.number ?? '') ? release.media[0].track[0].number : '',
        thumb: `${COVERS}/release-group/${group.id}/front-250`,
        cover: `${COVERS}/release-group/${group.id}/front-500`,
      });
    }
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank || (a.date || '9').localeCompare(b.date || '9')).slice(0, 6);
}

async function searchItunes({ title, artist }) {
  const query = new URLSearchParams({ term: `${artist} ${title}`.trim(), media: 'music', entity: 'song', limit: '10' });
  const url = `${ITUNES}?${query}`;
  if (!cache.has(url)) await itunesTurn();
  const { results = [] } = await getJson(url, 'iTunes');
  return results.filter((r) => r.collectionName).map((r) => {
    const art = (size) => (r.artworkUrl100 ?? '').replace('100x100', `${size}x${size}`);
    return {
      source: 'iTunes',
      album: r.collectionName,
      artist: r.artistName ?? '',
      title: r.trackName ?? '',
      year: (r.releaseDate ?? '').slice(0, 4),
      track: r.trackNumber ? String(r.trackNumber) : '',
      genre: r.primaryGenreName ?? '',
      thumb: art(250),
      cover: art(600),
    };
  });
}

/**
 * Discos de ambos catálogos. Si uno falla se usan los del otro; solo hay error si no queda nada.
 */
export async function searchReleases(query) {
  const answers = await Promise.allSettled([itunesEnabled() ? searchItunes(query) : [], searchMusicBrainz(query)]);
  const seen = new Set();
  const releases = answers.flatMap((a) => (a.status === 'fulfilled' ? a.value : [])
    .filter((r) => {
      const key = `${r.source}|${r.album}|${r.artist}`.toLowerCase();
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, 4));
  const errors = answers.filter((a) => a.status === 'rejected').map((a) => a.reason.message);
  if (!releases.length && errors.length) throw new Error(errors.join('; '));
  return releases;
}

export async function fetchCover(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!response?.ok) throw new Error('No se pudo descargar la portada de ese disco.');
  const blob = await response.blob();
  return new File([blob], 'portada', { type: blob.type });
}
