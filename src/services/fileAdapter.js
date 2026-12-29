/**
 * Capa de abstracción de archivos de Acuanic.
 * La UI SOLO importa este módulo: no sabe si detrás hay PHP, Tauri o Capacitor.
 *
 * @typedef {Object} Track          Resumen para la lista (sin datos pesados).
 * @property {string} id            Opaco. PHP: ruta en base64url. Tauri: ruta. Android: URI SAF.
 * @property {string} path          Ruta relativa, solo para mostrar.
 * @property {string} title
 * @property {string} artist
 * @property {string} album
 * @property {string} year
 * @property {string} genre
 * @property {string} track
 * @property {boolean} hasCover
 * @property {boolean} hasLyrics
 * @property {?string} thumb        Clave de miniatura cacheada (cambia si cambia la portada).
 *
 * @typedef {Track & {lyrics: string, lrc: string, version: string}} TrackDetail
 *
 * @typedef {Object} TagChanges
 * @property {string} [title]
 * @property {string} [artist]
 * @property {string} [album]
 * @property {string} [year]
 * @property {string} [genre]
 * @property {string} [track]
 * @property {string} [lyrics]      USLT
 * @property {?File}  [cover]       Nueva portada JPG/PNG
 * @property {boolean} [removeCover]
 * @property {string} [version]     La devuelta por readTags (detecta cambios externos)
 *
 * @typedef {{id: string, name: string, trackIds: string[]}} Playlist
 *
 * @typedef {Object} FileAdapter
 * @property {string} name
 * @property {() => Promise<{tracks: Track[], errors: {path:string, error:string}[]}>} scanLibrary
 * @property {(id: string) => Promise<TrackDetail>} readTags
 * @property {(id: string, data: TagChanges) => Promise<{track: Track, version: string}>} saveTags
 * @property {(id: string, opts?: {full?: boolean}) => Promise<?string>} getCoverUrl
 *           Miniatura cacheada (o imagen original con full). null = sin portada.
 * @property {(id: string) => Promise<string>} getAudioUrl   URL reproducible por <audio>.
 * @property {(ids: string[]) => Promise<{deleted: string[], errors: {id:string, error:string}[]}>} deleteTracks
 *           Debe ser recuperable (papelera).
 * @property {(items: {id:string, name:string}[]) => Promise<{renamed: {from:string,to:string}[], errors: {id:string, error:string}[]}>} renameTracks
 * @property {() => Promise<Playlist[]>} getPlaylists
 * @property {(playlists: Playlist[]) => Promise<void>} savePlaylists
 *
 * ---------------------------------------------------------------------------
 * QUÉ REEMPLAZAR AL EMPAQUETAR (crear adapters/tauriAdapter.js o capacitorAdapter.js)
 *
 *  Método       | Tauri (.exe)                          | Capacitor (.apk)
 *  -------------+---------------------------------------+-------------------------------------
 *  scanLibrary  | invoke('scan_library') Rust: walkdir  | plugin nativo: MediaStore o carpeta
 *               | + lofty; índice y thumbs en appData   | elegida con SAF
 *  readTags     | invoke('read_tags') (lofty)           | plugin nativo (p. ej. JAudiotagger)
 *  saveTags     | invoke('save_tags') (lofty); la       | plugin nativo; escribir sobre la
 *               | portada viaja como bytes              | URI con permiso persistente
 *  getCoverUrl  | convertFileSrc(rutaThumb)             | Capacitor.convertFileSrc(uri)
 *  getAudioUrl  | convertFileSrc(rutaMp3)               | Capacitor.convertFileSrc(uri)
 *  deleteTracks | crate `trash` (papelera del sistema)  | plugin nativo (MediaStore/SAF)
 *  *Playlists   | JSON en appData (plugin fs)           | JSON con @capacitor/filesystem
 * ---------------------------------------------------------------------------
 */

const loaders = {
  php: () => import('./adapters/phpAdapter.js'),
  mock: () => import('./adapters/mockAdapter.js'),
  // tauri: () => import('./adapters/tauriAdapter.js'),
  capacitor: () => import('./adapters/capacitorAdapter.js'),
};

function detectPlatform() {
  if (window.__TAURI_INTERNALS__ && loaders.tauri) return 'tauri';
  if (window.Capacitor?.isNativePlatform?.() && loaders.capacitor) return 'capacitor';
  return import.meta.env.VITE_ADAPTER || 'php';
}

/** @returns {Promise<FileAdapter>} */
export async function createFileAdapter(name = detectPlatform()) {
  if (!loaders[name]) throw new Error(`Adaptador desconocido: ${name}`);
  const module = await loaders[name]();
  return module.createAdapter();
}
