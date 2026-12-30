/** Adaptador de Android: los archivos los maneja el plugin nativo AcuanicFiles. */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { createLibraryAdapter } from './libraryAdapter.js';

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const stored = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

/** @returns {import('../fileAdapter.js').FileAdapter} */
export function createAdapter(plugin = registerPlugin('AcuanicFiles'), convert = Capacitor.convertFileSrc) {
  let folder = stored('acuanic.folder', 'Music');

  // Con un oyente de @capacitor/app, el botón "atrás" se gestiona aquí.
  if (plugin && Capacitor.isNativePlatform?.()) {
    App.addListener('backButton', ({ canGoBack }) => (canGoBack ? history.back() : App.minimizeApp()));
  }

  const call = async (method, options = {}) => {
    try {
      return await plugin[method]({ root: folder, ...options });
    } catch (e) {
      throw new Error(e?.message || 'No se pudo acceder al archivo.');
    }
  };

  const files = {
    list: () => call('list'),
    stat: (o) => call('stat', o),
    read: async (o) => fromBase64((await call('read', o)).data),
    begin: (o) => call('begin', o),
    append: ({ bytes, ...o }) => call('append', { ...o, data: toBase64(bytes) }),
    copy: (o) => call('copy', o),
    commit: (o) => call('commit', o),
    abort: (o) => call('abort', o),
    rename: (o) => call('rename', o),
    trash: (o) => call('trash', o),
  };
  const library = createLibraryAdapter(files, (base, path, version) => `${convert(`${encodePath(base)}/${encodePath(path)}`)}?v=${version}`);

  return {
    ...library,
    name: 'capacitor',

    /** Ajustes que solo existen en el teléfono. */
    device: {
      getFolder: () => folder,
      setFolder(value) {
        folder = value.trim().replace(/^\/+|\/+$/g, '') || 'Music';
        localStorage.setItem('acuanic.folder', JSON.stringify(folder));
      },
      hasAccess: async () => (await plugin.hasAccess()).granted,
      requestAccess: () => plugin.requestAccess(),
    },

    async scanLibrary() {
      if (!(await plugin.hasAccess()).granted) {
        const error = new Error('Da permiso de acceso a los archivos para ver tu música.');
        error.code = 'NO_ACCESS';
        throw error;
      }
      return library.scanLibrary();
    },

    async getPlaylists() {
      return stored('acuanic.playlists', []);
    },

    async savePlaylists(playlists) {
      localStorage.setItem('acuanic.playlists', JSON.stringify(playlists));
    },
  };
}
