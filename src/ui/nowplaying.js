import { $, DEFAULT_COVER, renderIcons, toast } from './dom.js';
import { parseLrc } from '../utils/lrc.js';
import { createVisualizer } from './visualizer.js';

// La preferencia del sistema decide el valor inicial; el botón la puede cambiar.
const readMotion = () => {
  try {
    const saved = localStorage.getItem('acuanic.motion');
    if (saved) return saved === 'on';
  } catch { /* sin almacenamiento */ }
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};

/** Vista de reproducción a pantalla completa, con modo de lectura de la letra. */
export function createNowPlaying({ adapter, player, library }) {
  const view = $('#now-playing');
  const content = $('#np-lyrics-content');
  const scroller = $('#np-lyrics-scroll');
  let reading = false;
  let lines = [];
  let activeLine = -1;
  let seconds = 0;
  let request = 0;
  let motion = readMotion();
  const visualizer = createVisualizer({ canvas: $('#np-waves'), host: view, getAnalyser: player.getAnalyser });

  function paintMotion() {
    view.classList.toggle('is-still', !motion);
    $('#np-motion').setAttribute('aria-pressed', motion);
    $('#np-motion-label').textContent = motion ? 'Animación: sí' : 'Animación: no';
    if (view.open && motion && !reading) visualizer.start();
    else visualizer.stop();
  }

  function paintMode() {
    $('#np-art').hidden = reading;
    $('#np-lyrics').hidden = !reading;
    $('#np-mode').innerHTML = reading
      ? '<i data-lucide="image" class="size-4"></i>Portada'
      : '<i data-lucide="file-text" class="size-4"></i>Letra';
    renderIcons();
    paintMotion();
    if (reading) { activeLine = -1; highlight(); }
  }

  function highlight() {
    let index = -1;
    while (index + 1 < lines.length && lines[index + 1].time <= seconds) index++;
    if (index === activeLine) return;
    content.children[activeLine]?.classList.remove('is-active');
    const line = content.children[index];
    activeLine = index;
    if (!line) return;
    line.classList.add('is-active');
    line.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function paintLyrics(text) {
    lines = parseLrc(text);
    activeLine = -1;
    scroller.scrollTop = 0;
    if (lines.length) {
      content.replaceChildren(...lines.map((line) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'np-line';
        button.textContent = line.text || '♪';
        button.addEventListener('click', () => player.seekTo(line.time));
        return button;
      }));
      highlight();
    } else {
      const p = document.createElement('p');
      p.className = 'np-plain';
      p.textContent = text.trim() || 'Esta canción todavía no tiene letra.';
      content.replaceChildren(p);
    }
  }

  async function refresh() {
    const id = player.current();
    if (!view.open || !id) return;
    const mine = ++request;
    const track = library.get(id);
    $('#np-title').textContent = track.title;
    $('#np-artist').textContent = track.artist || 'Artista desconocido';
    $('#np-lyrics-heading').textContent = [track.title, track.artist].filter(Boolean).join(' — ');
    content.replaceChildren();
    lines = [];
    try {
      const cover = (await adapter.getCoverUrl(id, { full: true })) || DEFAULT_COVER;
      if (mine !== request) return;
      $('#np-cover').src = cover;
      $('#np-backdrop img').src = cover;
      $('#np-backdrop').hidden = !track.hasCover; // sin portada queda el fondo animado
      const detail = await adapter.readTags(id);
      if (mine !== request) return;
      // Si el .lrc de la carpeta está sincronizado y la etiqueta no, se prefiere el .lrc.
      paintLyrics(parseLrc(detail.lyrics).length || !detail.lrc ? detail.lyrics : detail.lrc);
    } catch (e) {
      if (mine === request) toast(e.message, 'error');
    }
  }

  function open() {
    if (!player.current()) return toast('Primero reproduce una canción.');
    reading = false;
    paintMode();
    view.showModal();
    paintMotion();
    history.pushState({ ...history.state, player: true }, '');
    refresh();
  }

  const leave = () => (history.state?.player ? history.back() : view.close());
  const toggleMode = () => { reading = !reading; paintMode(); };

  $('#btn-expand').addEventListener('click', open);
  $('#np-close').addEventListener('click', leave);
  $('#np-mode').addEventListener('click', toggleMode);
  $('#np-motion').addEventListener('click', () => {
    motion = !motion;
    try { localStorage.setItem('acuanic.motion', motion ? 'on' : 'off'); } catch { /* sin almacenamiento */ }
    paintMotion();
  });
  view.addEventListener('close', () => visualizer.stop());
  $('#np-cover-button').addEventListener('click', toggleMode);
  view.addEventListener('cancel', (e) => { e.preventDefault(); leave(); }); // tecla Esc
  window.addEventListener('popstate', () => { if (view.open && !history.state?.player) view.close(); });

  return {
    refresh,
    syncTime(value) {
      seconds = value;
      if (view.open && reading) highlight();
    },
  };
}
