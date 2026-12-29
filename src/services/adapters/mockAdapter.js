/** Datos simulados en memoria: permite trabajar la UI sin PHP. Nada se escribe en disco. */

const SEED = [
  ['Marea Baja', 'Coral Norte', 'Océano Interior', '2021', 'Ambient', '1', 220, 'Primera línea de ejemplo\nSegunda línea de ejemplo'],
  ['Faro', 'Coral Norte', 'Océano Interior', '2021', 'Ambient', '2', 260, ''],
  ['Neón y sal', 'Los Satélites', 'Órbita', '2019', 'Synthpop', '4', null, '[00:00.50]Línea sincronizada uno\n[00:03.00]Línea sincronizada dos\n[00:06.00]Línea sincronizada tres'],
  ['Cometa', 'Los Satélites', 'Órbita', '2019', 'Synthpop', '5', null, ''],
  ['pista_07', '', '', '', '', '', null, ''],
];

function fakeCover(hue) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><rect width="320" height="320" fill="hsl(${hue} 45% 22%)"/><circle cx="160" cy="160" r="96" fill="hsl(${hue} 70% 62%)"/><circle cx="160" cy="160" r="34" fill="hsl(${hue} 45% 22%)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** WAV de 10 s con un tono suave, para probar el reproductor. */
function toneUrl(frequency) {
  const rate = 8000, samples = rate * 10;
  const view = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, Math.sin((2 * Math.PI * frequency * i) / rate) * 3000, true);
  return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }));
}

/** @returns {import('../fileAdapter.js').FileAdapter} */
export function createAdapter() {
  const db = new Map(SEED.map(([title, artist, album, year, genre, track, hue, lyrics], i) => {
    const id = `demo-${i + 1}`;
    return [id, {
      id, path: `demo/${title}.mp3`, title, artist, album, year, genre, track, lyrics, lrc: '',
      cover: hue === null ? null : fakeCover(hue), rev: 1,
    }];
  }));
  const audio = new Map();
  let playlists = [];

  const get = (id) => {
    const item = db.get(id);
    if (!item) throw new Error('Pista no encontrada');
    return item;
  };
  const summary = ({ cover, lyrics, lrc, rev, ...rest }) => ({
    ...rest, hasCover: !!cover, hasLyrics: !!lyrics.trim(), thumb: cover ? `${rest.id}-${rev}` : null,
  });

  return {
    name: 'mock',
    async scanLibrary() {
      return { tracks: [...db.values()].map(summary), errors: [] };
    },
    async readTags(id) {
      const item = get(id);
      return { ...summary(item), lyrics: item.lyrics, lrc: item.lrc, version: String(item.rev) };
    },
    async saveTags(id, { cover, removeCover, version, ...tags }) {
      const item = get(id);
      Object.assign(item, tags);
      if (removeCover) item.cover = null;
      else if (cover) {
        if (item.cover?.startsWith('blob:')) URL.revokeObjectURL(item.cover);
        item.cover = URL.createObjectURL(cover);
      }
      item.rev++;
      return { track: summary(item), version: String(item.rev) };
    },
    async getCoverUrl(id) {
      return get(id).cover;
    },
    async deleteTracks(ids) {
      ids.forEach((id) => db.delete(id));
      return { deleted: ids, errors: [] };
    },
    async renameTracks(items) {
      for (const { id, name } of items) db.get(id).path = `demo/${name}`;
      return { renamed: [], errors: [] };
    },
    async getPlaylists() {
      return structuredClone(playlists);
    },
    async savePlaylists(next) {
      playlists = structuredClone(next);
    },
    async getAudioUrl(id) {
      if (!audio.has(id)) audio.set(id, toneUrl(220 + 55 * audio.size));
      return audio.get(id);
    },
  };
}
