import { $, renderIcons, toast } from './dom.js';

export function createPlaylists({ adapter, library, onChange }) {
  const addDialog = $('#add-dialog');
  let playlists = [];
  let ready = false; // nunca guardar sin haber cargado: se borrarían las existentes
  let adding = [];

  const get = (id) => playlists.find((p) => p.id === id);

  // Los guardados van en orden para que uno lento no pise al siguiente.
  let pending = Promise.resolve();
  function persist() {
    onChange();
    const snapshot = structuredClone(playlists);
    pending = pending
      .then(() => adapter.savePlaylists(snapshot))
      .catch((e) => toast(`No se guardó la playlist: ${e.message}`, 'error'));
  }

  function ask(dialog) {
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true }));
  }

  async function askName(label, value = '') {
    $('#name-label').textContent = label;
    $('#name-input').value = value;
    return (await ask($('#name-dialog'))) ? $('#name-input').value.trim() : '';
  }

  async function create(trackIds = []) {
    if (!ready) {
      toast('Las playlists no están disponibles.', 'error');
      return null;
    }
    const name = await askName('Nombre de la nueva playlist');
    if (!name) return null;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    playlists.push({ id, name, trackIds });
    persist();
    toast(trackIds.length ? `Añadida a “${name}”` : `Playlist “${name}” creada`);
    return id;
  }

  function paintOptions() {
    $('#add-options').replaceChildren(...playlists.map((playlist) => {
      const included = adding.every((id) => playlist.trackIds.includes(id));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn w-full justify-between';
      button.setAttribute('aria-pressed', included);
      const name = document.createElement('span');
      name.className = 'truncate';
      name.textContent = playlist.name;
      const mark = document.createElement('span');
      mark.className = 'text-violet-300';
      mark.textContent = included ? '✓' : '+';
      button.append(name, mark);
      button.addEventListener('click', () => {
        playlist.trackIds = included
          ? playlist.trackIds.filter((t) => !adding.includes(t))
          : [...new Set([...playlist.trackIds, ...adding])];
        persist();
        paintOptions();
      });
      return button;
    }));
    renderIcons();
  }

  $('#add-new').addEventListener('click', () => { addDialog.close(); create([...adding]); });

  function addTracks(ids) {
    if (!ready) return toast('Las playlists no están disponibles.', 'error');
    if (!ids.length) return toast('No hay canciones que añadir.');
    adding = [...ids];
    $('#add-track').textContent = ids.length === 1 ? library.get(ids[0]).title : `${ids.length} canciones`;
    paintOptions();
    addDialog.showModal();
  }

  return {
    addTracks,
    removeTracks(playlistId, ids) {
      const playlist = get(playlistId);
      if (!ready || !playlist) return;
      playlist.trackIds = playlist.trackIds.filter((t) => !ids.includes(t));
      persist();
    },
    /** Quita de todas las playlists las canciones eliminadas. */
    forget(ids) {
      if (!ready || !playlists.some((p) => p.trackIds.some((t) => ids.includes(t)))) return;
      for (const p of playlists) p.trackIds = p.trackIds.filter((t) => !ids.includes(t));
      persist();
    },
    rename_ids(map) {
      if (!ready || !playlists.some((p) => p.trackIds.some((t) => map.has(t)))) return;
      for (const p of playlists) p.trackIds = p.trackIds.map((t) => map.get(t) ?? t);
      persist();
    },
    all: () => playlists,
    get,
    create,
    async load() {
      try {
        await pending;
        playlists = await adapter.getPlaylists();
        ready = true;
      } catch (e) {
        toast(`Playlists no disponibles: ${e.message}`, 'error');
      }
      onChange();
    },
    async rename(id) {
      const playlist = get(id);
      const name = await askName('Nuevo nombre', playlist.name);
      if (!name) return;
      playlist.name = name;
      persist();
    },
    async remove(id) {
      const playlist = get(id);
      $('#delete-text').textContent = `¿Eliminar la playlist “${playlist.name}”? Las canciones no se borran.`;
      if (!(await ask($('#delete-dialog')))) return false;
      playlists = playlists.filter((p) => p !== playlist);
      persist();
      return true;
    },
    /** playlistId: la que se está viendo (para quitar y reordenar). */
    rowAction(action, trackId, playlistId) {
      if (!ready) return toast('Las playlists no están disponibles.', 'error');
      if (action === 'add') return addTracks([trackId]);
      const ids = get(playlistId)?.trackIds;
      if (!ids) return;
      const at = ids.indexOf(trackId);
      if (action === 'remove') ids.splice(at, 1);
      else {
        // Se intercambia con la vecina visible (puede haber filtros activos).
        const visible = library.visibleIds();
        const other = ids.indexOf(visible[visible.indexOf(trackId) + (action === 'up' ? -1 : 1)]);
        if (other < 0) return;
        [ids[at], ids[other]] = [ids[other], ids[at]];
      }
      persist();
    },
  };
}
