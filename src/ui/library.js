import { $, $$, DEFAULT_COVER, renderIcons } from './dom.js';

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const fold = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Orden alfabético o numérico; las canciones sin el dato van siempre al final. */
function compareBy({ key, dir }) {
  return (a, b) => {
    const x = a[key] || '';
    const y = b[key] || '';
    if (!x || !y) return !x - !y;
    return dir * collator.compare(x, y); // collator numérico: sirve también para el año
  };
}

const readSort = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('acuanic.sort'));
    return ['title', 'artist', 'year'].includes(saved?.key) ? saved : null;
  } catch {
    return null;
  }
};

export function createLibrary({ adapter, onSelect, onPlay, onRowAction, onTracksChanged, onMenu, onSelectionChange }) {
  const list = $('#track-list');
  const template = $('#track-row');
  const state = { tracks: [], visible: [], selected: null, playing: null };
  const filters = { query: '', noCover: false, noLyrics: false };
  // Qué canciones se listan. browse.js la cambia al abrir un álbum, artista o playlist.
  let view = { ids: null, playlist: false, emptyText: '' };
  const rows = new Map(); // id -> <li>
  const checked = new Set(); // selección múltiple
  let pointer = 'mouse'; // tipo del último puntero: decide el comportamiento
  let press = null; // pulsación larga en curso
  let swallowClick = false;
  let sort = readSort(); // null = orden original

  // Las miniaturas se piden solo cuando la fila se acerca a la pantalla.
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      loadThumb(target);
    }
  }, { root: $('#list-scroll'), rootMargin: '200px' });

  async function loadThumb(row) {
    const img = $('img', row);
    img.src = (await adapter.getCoverUrl(row.dataset.id)) || DEFAULT_COVER;
  }

  function buildRow(track) {
    const row = template.content.firstElementChild.cloneNode(true);
    row.dataset.id = track.id;
    $('[data-title]', row).textContent = track.title;
    $('[data-artist]', row).textContent = track.artist || '—';
    $('[data-subtitle]', row).textContent = [track.artist || 'Artista desconocido', track.year].filter(Boolean).join(' · ');
    $('[data-year]', row).textContent = track.year || '—';
    $('[data-path]', row).textContent = track.path;
    $('[data-no-cover]', row).hidden = track.hasCover;
    $('[data-no-lyrics]', row).hidden = track.hasLyrics;
    $('img', row).onerror = (e) => { e.target.onerror = null; e.target.src = DEFAULT_COVER; };
    return row;
  }

  function markRows() {
    for (const [id, row] of rows) {
      row.classList.toggle('is-selected', id === state.selected);
      row.classList.toggle('is-playing', id === state.playing);
      row.classList.toggle('is-checked', checked.has(id));
      row.setAttribute('aria-selected', checked.has(id));
    }
  }

  function apply() {
    const q = fold(filters.query.trim());
    // En una playlist manda su orden; en la biblioteca, el del escaneo.
    const byId = new Map(state.tracks.map((t) => [t.id, t]));
    const source = view.ids ? view.ids().map((id) => byId.get(id)).filter(Boolean) : [...state.tracks];
    if (sort) source.sort(compareBy(sort));
    for (const button of $$('[data-sort]')) {
      const dir = sort?.key === button.dataset.sort ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none';
      button.dataset.dir = dir;
      button.setAttribute('aria-pressed', dir !== 'none');
      button.title = dir === 'ascending' ? 'Orden ascendente' : dir === 'descending' ? 'Orden descendente' : 'Ordenar';
    }
    // Con la lista ordenada no tiene sentido subir o bajar canciones de una playlist.
    $('#library').classList.toggle('is-sorted', !!sort);
    state.visible = source.filter((t) =>
      (!q || fold(`${t.title} ${t.artist} ${t.album} ${t.genre} ${t.path}`).includes(q))
      && (!filters.noCover || !t.hasCover)
      && (!filters.noLyrics || !t.hasLyrics));

    const visible = new Set(state.visible.map((t) => t.id));
    for (const t of source) list.append(rows.get(t.id));
    $('#library').classList.toggle('show-path', !!view.showPath);
    for (const [id, row] of rows) row.hidden = !visible.has(id);
    // Lo que deja de verse sale de la selección: nunca se actúa sobre canciones ocultas.
    for (const id of checked) if (!visible.has(id)) checked.delete(id);
    $('#library').classList.toggle('in-playlist', view.playlist);
    $('#empty-state').hidden = visible.size > 0;
    $('#empty-state').textContent = view.emptyText && !source.length
      ? view.emptyText
      : 'No hay canciones que mostrar.';
    $('#count').textContent = `${visible.size} de ${source.length} canciones`;
    markRows();
    onSelectionChange([...checked]);
  }

  function render() {
    observer.disconnect();
    rows.clear();
    list.replaceChildren(...state.tracks.map((t) => {
      const row = buildRow(t);
      rows.set(t.id, row);
      observer.observe(row);
      return row;
    }));
    apply();
    markRows();
    renderIcons();
    onTracksChanged();
  }

  $('#search').addEventListener('input', (e) => { filters.query = e.target.value; apply(); });
  for (const button of $$('[data-sort]')) {
    // Ascendente → descendente → orden original.
    button.addEventListener('click', () => {
      const key = button.dataset.sort;
      sort = sort?.key !== key ? { key, dir: 1 } : sort.dir > 0 ? { key, dir: -1 } : null;
      try { localStorage.setItem('acuanic.sort', JSON.stringify(sort)); } catch { /* sin almacenamiento */ }
      apply();
    });
  }
  for (const [selector, key] of [['#filter-nocover', 'noCover'], ['#filter-nolyrics', 'noLyrics']]) {
    $(selector).addEventListener('click', (e) => {
      filters[key] = !filters[key];
      e.currentTarget.setAttribute('aria-pressed', filters[key]);
      apply();
    });
  }
  function setChecked(ids) {
    checked.clear();
    ids.forEach((id) => checked.add(id));
    markRows();
    onSelectionChange([...checked]);
  }
  const toggle = (id) => setChecked(checked.has(id) ? [...checked].filter((x) => x !== id) : [...checked, id]);

  const rowOf = (e) => e.target.closest('li[data-id]');
  const onControl = (e) => e.target.closest('[data-action], [data-play]');
  const cancelPress = () => { clearTimeout(press?.timer); press = null; };

  function longPress() {
    if (!press || press.done) return;
    press.done = true;
    clearTimeout(press.timer);
    swallowClick = true; // el clic que llega al soltar no cuenta
    if (!checked.has(press.id)) toggle(press.id);
    navigator.vibrate?.(30);
  }

  list.addEventListener('pointerdown', (e) => {
    pointer = e.pointerType || 'mouse';
    swallowClick = false;
    cancelPress();
    const row = rowOf(e);
    if (!row || pointer === 'mouse' || onControl(e)) return;
    press = { id: row.dataset.id, x: e.clientX, y: e.clientY, done: false, timer: setTimeout(longPress, 450) };
  });
  list.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress();
  });
  for (const type of ['pointerup', 'pointercancel']) list.addEventListener(type, () => clearTimeout(press?.timer));

  list.addEventListener('click', (e) => {
    const row = rowOf(e);
    if (!row) return;
    if (swallowClick) { swallowClick = false; return; }
    const id = row.dataset.id;
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action) onRowAction(action, id);
    else if (e.target.closest('[data-play]')) onPlay(id);
    else if (pointer !== 'mouse' && !checked.size) onSelect(id); // toque simple: editar
    else toggle(id); // ratón, o modo selección
  });
  // Los dos clics previos marcan y desmarcan: la selección queda como estaba.
  list.addEventListener('dblclick', (e) => {
    const row = rowOf(e);
    if (row && pointer === 'mouse' && !onControl(e)) onPlay(row.dataset.id);
  });
  list.addEventListener('contextmenu', (e) => {
    const row = rowOf(e);
    if (!row) return;
    e.preventDefault();
    // En táctil, "contextmenu" es la pulsación larga de Android.
    if (pointer !== 'mouse') return longPress();
    const id = row.dataset.id;
    if (!checked.has(id) && checked.size) setChecked([]);
    onMenu(e.clientX, e.clientY, checked.size > 1 ? [...checked] : [id]);
  });

  return {
    setTracks(tracks) { state.tracks = tracks; render(); },
    /** Actualiza una sola fila tras guardar, sin recargar la biblioteca. */
    update(track) {
      state.tracks = state.tracks.map((t) => (t.id === track.id ? track : t));
      const old = rows.get(track.id);
      if (!old) return;
      const row = buildRow(track);
      observer.unobserve(old);
      old.replaceWith(row);
      rows.set(track.id, row);
      observer.observe(row);
      apply();
      markRows();
      renderIcons();
      onTracksChanged();
    },
    get: (id) => state.tracks.find((t) => t.id === id),
    all: () => state.tracks,
    /** ids: null (todo) o función que devuelve los ids a listar. */
    show(next) { view = { playlist: false, emptyText: '', ...next }; apply(); markRows(); },
    refresh() { apply(); markRows(); },
    clearSearch() { filters.query = $('#search').value = ''; },
    selection: () => [...checked],
    setSelection: setChecked,
    selectAll: () => setChecked(state.visible.map((t) => t.id)),
    remove(ids) {
      const gone = new Set(ids);
      state.tracks = state.tracks.filter((t) => !gone.has(t.id));
      for (const id of gone) {
        rows.get(id)?.remove();
        rows.delete(id);
        checked.delete(id);
      }
      apply();
      onTracksChanged();
    },
    visibleIds: () => state.visible.map((t) => t.id),
    setSelected(id) { state.selected = id; markRows(); },
    setPlaying(id) { state.playing = id; markRows(); },
  };
}
