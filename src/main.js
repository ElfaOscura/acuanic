import './styles.css';
import { createFileAdapter } from './services/fileAdapter.js';
import { $, renderIcons, toast } from './ui/dom.js';
import { createLibrary } from './ui/library.js';
import { createPlayer } from './ui/player.js';
import { createEditor } from './ui/editor.js';
import { createPlaylists } from './ui/playlists.js';
import { createBrowse } from './ui/browse.js';
import { createActions } from './ui/actions.js';
import { createNowPlaying } from './ui/nowplaying.js';
import { createTools } from './ui/tools.js';
import { createSettings } from './ui/settings.js';

async function init() {
  renderIcons();
  const adapter = await createFileAdapter();
  $('#mode-badge').hidden = adapter.name !== 'mock';

  // Las tres piezas no se conocen entre sí: se conectan aquí.
  let editor;
  let playlists;
  let nowPlaying;
  let browse;
  let actions;
  const library = createLibrary({
    adapter,
    onSelect: (id) => editor.open(id),
    onRowAction: (action, id) => playlists.rowAction(action, id, browse.playlistId()),
    onTracksChanged: () => browse.render(),
    onMenu: (x, y, ids) => actions.songMenu(x, y, ids),
    onSelectionChange: (ids) => actions?.paint(ids),
    onPlay: (id) => player.play(id, library.visibleIds()).catch(playError),
  });
  const player = createPlayer({
    adapter,
    getTrack: library.get,
    onChange: (id) => { library.setPlaying(id); nowPlaying.refresh(); },
    onTime: (id, seconds) => { editor.syncTime(id, seconds); nowPlaying.syncTime(seconds); },
  });
  editor = createEditor({ adapter, player, library });
  nowPlaying = createNowPlaying({ adapter, player, library });
  playlists = createPlaylists({ adapter, library, onChange: () => browse.render() });
  browse = createBrowse({
    adapter,
    library,
    playlists,
    onPlay: (ids) => player.playAll(ids).catch(playError),
    onGroupMenu: (x, y, group) => actions.groupMenu(x, y, group),
  });
  const tools = createTools({ adapter, library, playlists, player, editor, rescan: () => scan() });
  actions = createActions({ adapter, library, browse, playlists, player, editor, tools, onPlayError: playError });

  $('#btn-play-editing').addEventListener('click', () => {
    const id = $('#track-list .is-selected')?.dataset.id;
    if (id) player.play(id, library.visibleIds()).catch(playError);
  });

  const rescan = $('#btn-scan');
  const settings = createSettings({ adapter, rescan: () => scan() });
  let waitingAccess = false;
  // Al volver de los ajustes de Android con el permiso dado, se escanea solo.
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !waitingAccess || !(await adapter.device.hasAccess())) return;
    waitingAccess = false;
    settings.close();
    scan();
  });
  async function scan() {
    rescan.disabled = true;
    $('#count').textContent = 'Escaneando…';
    try {
      const { tracks, errors } = await adapter.scanLibrary();
      library.setTracks(tracks);
      await playlists.load();
      await player.restore();
      player.setQueue(library.visibleIds());
      if (errors.length) {
        console.warn('Archivos omitidos', errors);
        toast(`${errors.length} archivo(s) no se pudieron leer (ver consola).`, 'error');
      }
    } catch (e) {
      const noAccess = e.code === 'NO_ACCESS';
      $('#count').textContent = noAccess ? 'Sin permiso' : 'Sin conexión';
      toast(e.message, 'error');
      if (noAccess) { waitingAccess = true; settings.open(); }
    } finally {
      rescan.disabled = false;
    }
  }
  rescan.addEventListener('click', async () => {
    // Si hay cambios sin guardar, primero se pregunta.
    if (editor.isDirty() && !(await editor.close())) return;
    scan();
  });
  await scan();
}

function playError() {
  toast('No se pudo reproducir esta pista.', 'error');
}

init().catch((e) => toast(e.message, 'error'));
