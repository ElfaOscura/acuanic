import { $, renderIcons, toast } from './dom.js';

/** Acciones sobre canciones: barra inferior, menú contextual y eliminación. */
export function createActions({ adapter, library, browse, playlists, player, editor, tools, onPlayError }) {
  const menu = $('#context-menu');
  const dialog = $('#remove-dialog');
  let busy = false;

  const playList = (ids) => { if (ids.length) player.playAll(ids).catch(onPlayError); };
  /** Una canción: sigue con la lista visible. Varias: solo las elegidas. */
  const play = (ids) => {
    if (ids.length === 1) player.play(ids[0], library.visibleIds()).catch(onPlayError);
    else playList(ids);
  };

  /* ---------- Barra inferior ---------- */

  function paint(ids) {
    const n = ids.length;
    $('#selection-bar').hidden = n === 0;
    $('#browse-bar').hidden = n > 0;
    $('#sel-count').textContent = `${n} seleccionada${n === 1 ? '' : 's'}`;
    $('#sel-edit').hidden = n !== 1;
    // En táctil, "atrás" sale del modo selección.
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (n && touch && !history.state?.selecting) history.pushState({ ...history.state, selecting: true }, '');
  }

  function clear() {
    library.setSelection([]);
    if (history.state?.selecting) history.back();
  }

  /* ---------- Eliminar ---------- */

  async function remove(ids) {
    if (busy || !ids.length) return;
    $('#remove-title').textContent = ids.length === 1 ? '¿Eliminar esta canción?' : `¿Eliminar ${ids.length} canciones?`;
    $('#remove-list').replaceChildren(...ids.map((id) => {
      const li = document.createElement('li');
      li.className = 'truncate';
      li.textContent = library.get(id).path;
      return li;
    }));
    dialog.returnValue = '';
    dialog.showModal();
    await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
    if (dialog.returnValue !== 'ok') return;

    busy = true;
    // Se suelta el archivo si está sonando (Windows no deja moverlo en uso).
    const playing = ids.includes(player.current()) ? player.current() : null;
    const resume = playing ? player.release(playing) : null;
    try {
      const { deleted, errors } = await adapter.deleteTracks(ids);
      if (deleted.length) {
        editor.discard(deleted);
        player.forget(deleted);
        playlists.forget(deleted);
        library.remove(deleted);
      }
      if (resume && !deleted.includes(playing)) await resume();
      if (errors.length) toast(`${errors.length} no se pudieron eliminar: ${errors[0].error}`, 'error');
      else toast(deleted.length === 1 ? 'Canción eliminada' : `${deleted.length} canciones eliminadas`);
      if (history.state?.selecting && !library.selection().length) history.back();
    } catch (e) {
      await resume?.();
      toast(e.message, 'error');
    } finally {
      busy = false;
    }
  }

  /* ---------- Menú contextual ---------- */

  const closeMenu = () => { menu.hidden = true; };

  function openMenu(x, y, items) {
    menu.replaceChildren(...items.filter(Boolean).map(({ label, icon, run, danger }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.role = 'menuitem';
      button.className = danger ? 'is-danger' : '';
      const i = document.createElement('i');
      i.dataset.lucide = icon;
      i.className = 'size-4';
      button.append(i, label);
      button.addEventListener('click', () => { closeMenu(); run(); });
      return button;
    }));
    menu.hidden = false;
    renderIcons();
    // Siempre dentro de la ventana.
    menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
    menu.firstElementChild?.focus({ preventScroll: true });
  }

  window.addEventListener('pointerdown', (e) => { if (!menu.contains(e.target)) closeMenu(); }, true);
  for (const type of ['resize', 'blur', 'popstate']) window.addEventListener(type, closeMenu);
  $('#list-scroll').addEventListener('scroll', closeMenu, { passive: true });
  menu.addEventListener('contextmenu', (e) => e.preventDefault());

  $('#btn-play-all').addEventListener('click', () => {
    playList(browse.isGrid() ? library.all().map((t) => t.id) : library.visibleIds());
  });
  $('#sel-clear').addEventListener('click', clear);
  $('#sel-play').addEventListener('click', () => play(library.selection()));
  $('#sel-add').addEventListener('click', () => playlists.addTracks(library.selection()));
  $('#sel-edit').addEventListener('click', () => editor.open(library.selection()[0]));
  $('#sel-more').addEventListener('click', (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    api.songMenu(box.right, box.top - 8, library.selection());
  });
  $('#sel-all').addEventListener('click', () => library.selectAll());
  $('#sel-delete').addEventListener('click', () => remove(library.selection()));

  window.addEventListener('popstate', () => {
    if (!history.state?.selecting && !history.state?.editor && window.matchMedia('(pointer: coarse)').matches) {
      library.setSelection([]);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) return closeMenu();
    // No interferir al escribir ni con un diálogo abierto.
    if (e.target.closest?.('input, textarea, select') || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') clear();
    else if (e.key === 'Delete') remove(library.selection());
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !browse.isGrid()) {
      e.preventDefault();
      library.selectAll();
    }
  });

  const api = {
    paint,
    songMenu(x, y, ids) {
      const playlistId = browse.playlistId();
      const one = ids.length === 1;
      openMenu(x, y, [
        { label: one ? 'Reproducir' : `Reproducir ${ids.length}`, icon: 'play', run: () => play(ids) },
        { label: 'Reproducir a continuación', icon: 'list-start', run: () => player.enqueue(ids, true) },
        { label: 'Añadir a la cola', icon: 'list-end', run: () => player.enqueue(ids, false) },
        one && { label: 'Editar información', icon: 'pencil', run: () => editor.open(ids[0]) },
        one && { label: 'Buscar datos y portada', icon: 'sparkles', run: () => tools.completeSong(ids[0]) },
        one && { label: 'Buscar letra', icon: 'search', run: () => tools.completeSong(ids[0], 'lyrics') },
        !one && { label: `Editar ${ids.length} a la vez`, icon: 'tags', run: () => tools.batchEdit(ids) },
        { label: one ? 'Renombrar archivo' : 'Renombrar archivos', icon: 'text-cursor-input', run: () => tools.renameFiles(ids) },
        { label: 'Añadir a playlist', icon: 'list-plus', run: () => playlists.addTracks(ids) },
        playlistId && { label: 'Quitar de esta playlist', icon: 'list-x', run: () => playlists.removeTracks(playlistId, ids) },
        { label: 'Eliminar de la carpeta', icon: 'trash-2', danger: true, run: () => remove(ids) },
      ]);
    },
    groupMenu(x, y, { section, key, ids, open, play: playGroup }) {
      const isPlaylist = section === 'playlists';
      openMenu(x, y, [
        { label: 'Reproducir', icon: 'play', run: playGroup },
        { label: 'Abrir', icon: 'folder-open', run: open },
        !isPlaylist && { label: 'Añadir a playlist', icon: 'list-plus', run: () => playlists.addTracks(ids) },
        isPlaylist && { label: 'Renombrar', icon: 'pencil', run: () => playlists.rename(key) },
        isPlaylist && { label: 'Eliminar playlist', icon: 'trash-2', danger: true, run: () => playlists.remove(key) },
      ]);
    },
  };
  return api;
}
