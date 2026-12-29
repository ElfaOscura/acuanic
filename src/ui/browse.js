import { $, $$, DEFAULT_COVER, renderIcons } from './dom.js';

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const fold = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const songs = (n) => `${n} ${n === 1 ? 'canción' : 'canciones'}`;
const SECTIONS = {
  artists: { field: 'artist', one: 'artista', many: 'artistas', unknown: 'Artista desconocido' },
  albums: { field: 'album', one: 'álbum', many: 'álbumes', unknown: 'Sin álbum' },
  playlists: { one: 'playlist', many: 'playlists' },
};

/** Misma canción y artista, ignorando mayúsculas, acentos y signos. */
export function duplicateIds(tracks) {
  const groups = new Map();
  for (const t of tracks) {
    const key = [t.title, t.artist].map((s) => fold(s).replace(/[^\p{L}\p{N}]+/gu, '')).join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t.id);
  }
  return [...groups.values()].filter((g) => g.length > 1).flat();
}

/** Navegación: toda la biblioteca, o cuadrícula de grupos → canciones del grupo. */
export function createBrowse({ adapter, library, playlists, onPlay, onGroupMenu }) {
  const grid = $('#grid');
  const menu = $('#menu');
  const template = $('#grid-card');
  let route = { section: 'all', key: null }; // key null = cuadrícula
  let openTimer = 0;
  let pointer = 'mouse';

  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      adapter.getCoverUrl(target.dataset.cover).then((url) => { if (url) $('img', target).src = url; });
    }
  }, { root: $('#list-scroll'), rootMargin: '200px' });

  /** Ids de un artista o álbum; el álbum se ordena por número de pista. */
  function idsOf(section, key) {
    const { field } = SECTIONS[section];
    const tracks = library.all().filter((t) => t[field] === key);
    if (section === 'albums') tracks.sort((a, b) => (parseInt(a.track, 10) || 0) - (parseInt(b.track, 10) || 0));
    return tracks.map((t) => t.id);
  }

  function groups(section) {
    if (section === 'playlists') {
      return playlists.all().map((p) => {
        const tracks = p.trackIds.map(library.get).filter(Boolean);
        return { key: p.id, name: p.name, info: songs(tracks.length), tracks };
      });
    }
    const { field, unknown } = SECTIONS[section];
    const byKey = new Map();
    for (const track of library.all()) {
      if (!byKey.has(track[field])) byKey.set(track[field], []);
      byKey.get(track[field]).push(track);
    }
    return [...byKey].map(([key, tracks]) => {
      const artists = new Set(tracks.map((t) => t.artist).filter(Boolean));
      const who = artists.size > 1 ? 'Varios artistas' : [...artists][0];
      const info = section === 'albums' && who ? `${who} · ${songs(tracks.length)}` : songs(tracks.length);
      return { key, name: key || unknown, info, tracks };
    }).sort((a, b) => (!a.key) - (!b.key) || collator.compare(a.name, b.name));
  }

  function card(group) {
    const li = template.content.firstElementChild.cloneNode(true);
    $('[data-name]', li).textContent = group.name;
    $('[data-info]', li).textContent = group.info;
    const withCover = group.tracks.find((t) => t.hasCover);
    if (withCover) {
      li.dataset.cover = withCover.id;
      observer.observe(li);
    }
    // Ratón: un clic abre (tras esperar un posible segundo clic) y doble clic reproduce.
    const button = $('button', li);
    const section = route.section;
    const open = () => go({ section, key: group.key });
    const play = () => {
      const ids = group.tracks.map((t) => t.id);
      if (section === 'albums') ids.splice(0, ids.length, ...idsOf(section, group.key));
      if (ids.length) onPlay(ids);
    };
    const showMenu = (x, y) => onGroupMenu(x, y, { section, key: group.key, ids: group.tracks.map((t) => t.id), open, play });
    // Pulsación larga táctil, con temporizador propio (no todos los navegadores emiten "contextmenu").
    let hold = 0;
    let held = false;
    let start = null;
    const longPress = () => {
      clearTimeout(hold);
      if (held) return;
      held = true;
      navigator.vibrate?.(30);
      showMenu(start.x, start.y);
    };
    button.addEventListener('pointerdown', (e) => {
      pointer = e.pointerType || 'mouse';
      held = false;
      start = { x: e.clientX, y: e.clientY };
      clearTimeout(hold);
      if (pointer !== 'mouse') hold = setTimeout(longPress, 450);
    });
    button.addEventListener('pointermove', (e) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) clearTimeout(hold);
    });
    for (const type of ['pointerup', 'pointercancel']) button.addEventListener(type, () => clearTimeout(hold));
    button.addEventListener('click', (e) => {
      clearTimeout(openTimer);
      if (held) { held = false; return; } // el toque que cierra la pulsación larga no abre
      if (pointer !== 'mouse' || e.detail === 0) open(); // táctil o teclado
      else if (e.detail === 1) openTimer = setTimeout(open, 250);
    });
    button.addEventListener('dblclick', () => {
      if (pointer !== 'mouse') return;
      clearTimeout(openTimer);
      play();
    });
    // Clic derecho; en Android también llega al mantener pulsado.
    button.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      clearTimeout(openTimer);
      if (pointer !== 'mouse') return longPress();
      showMenu(e.clientX, e.clientY);
    });
    return li;
  }

  function render() {
    const { section, key } = route;
    // Una playlist borrada ya no se puede mostrar.
    if (section === 'playlists' && key !== null && !playlists.get(key)) route = { section, key: null };
    const duplicates = section === 'duplicates';
    const isGrid = section !== 'all' && !duplicates && route.key === null;
    const inGroup = section !== 'all' && route.key !== null;

    for (const item of $$('[data-section]', menu)) {
      if (item.dataset.section === section) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    grid.hidden = !isGrid;
    $('#track-list').hidden = isGrid;
    $('#list-head').hidden = isGrid;
    $('#filters').hidden = isGrid;
    $('#collection').hidden = section === 'all';
    $('#btn-back').hidden = !inGroup;
    $('#btn-collection-play').hidden = !inGroup;
    $('#btn-playlist-rename').hidden = $('#btn-playlist-delete').hidden = !(inGroup && section === 'playlists');
    $('#btn-new-playlist').hidden = !(isGrid && section === 'playlists');

    observer.disconnect();
    if (isGrid) library.setSelection([]);
    if (section === 'all') return library.show({ ids: null });
    if (duplicates) {
      $('#collection-title').textContent = 'Posibles duplicados';
      $('#collection-subtitle').textContent = 'Mismo título y artista. Revisa la ruta antes de eliminar.';
      return library.show({ ids: () => duplicateIds(library.all()), showPath: true, emptyText: 'No se encontraron duplicados.' });
    }

    const meta = SECTIONS[section];
    if (isGrid) {
      const query = fold($('#search').value.trim());
      const items = groups(section).filter((g) => fold(g.name).includes(query));
      grid.replaceChildren(...items.map(card));
      $('#collection-title').textContent = meta.many[0].toUpperCase() + meta.many.slice(1);
      $('#collection-subtitle').textContent = '';
      $('#empty-state').hidden = items.length > 0;
      $('#empty-state').textContent = section === 'playlists' && !query
        ? 'Todavía no hay playlists. Crea una con “Nueva playlist”.'
        : `No hay ${meta.many} que mostrar.`;
      $('#count').textContent = `${items.length} ${items.length === 1 ? meta.one : meta.many}`;
      return renderIcons();
    }

    const playlist = section === 'playlists' ? playlists.get(route.key) : null;
    $('#collection-title').textContent = playlist?.name ?? (route.key || meta.unknown);
    $('#collection-subtitle').textContent = meta.one[0].toUpperCase() + meta.one.slice(1);
    const current = route.key;
    library.show(playlist
      ? { ids: () => playlists.get(current)?.trackIds ?? [], playlist: true, emptyText: 'Esta playlist está vacía. Añade canciones desde la biblioteca.' }
      : { ids: () => idsOf(section, current) });
  }

  function openMenu(open) {
    menu.classList.toggle('is-open', open);
    $('#menu-backdrop').hidden = !open;
    $('#btn-menu').setAttribute('aria-expanded', open);
  }

  function apply(next) {
    route = next;
    clearTimeout(openTimer);
    library.setSelection([]);
    library.clearSearch();
    $('#list-scroll').scrollTop = 0;
    render();
  }

  /** Cada paso queda en el historial: "atrás" (Android) vuelve al anterior. */
  function go(next) {
    openMenu(false);
    if (next.section === route.section && next.key === route.key) return;
    history.pushState({ nav: next }, '');
    apply(next);
  }

  for (const item of $$('[data-section]', menu)) item.addEventListener('click', () => go({ section: item.dataset.section, key: null }));
  $('#btn-menu').addEventListener('click', () => openMenu(!menu.classList.contains('is-open')));
  $('#menu-backdrop').addEventListener('click', () => openMenu(false));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') openMenu(false); });
  window.addEventListener('popstate', () => {
    openMenu(false);
    if (history.state?.editor || history.state?.player) return;
    const next = history.state?.nav ?? { section: 'all', key: null };
    if (next.section !== route.section || next.key !== route.key) apply(next);
  });
  history.replaceState({ nav: route }, '');

  $('#btn-back').addEventListener('click', () => go({ section: route.section, key: null }));
  $('#btn-collection-play').addEventListener('click', () => {
    const ids = library.visibleIds();
    if (ids.length) onPlay(ids);
  });
  $('#btn-new-playlist').addEventListener('click', async () => {
    const id = await playlists.create();
    if (id) go({ section: 'playlists', key: id });
  });
  $('#btn-playlist-rename').addEventListener('click', () => playlists.rename(route.key));
  $('#btn-playlist-delete').addEventListener('click', async () => {
    if (await playlists.remove(route.key)) go({ section: 'playlists', key: null });
  });
  $('#search').addEventListener('input', () => { if (!['all', 'duplicates'].includes(route.section) && route.key === null) render(); });

  return {
    render,
    playlistId: () => (route.section === 'playlists' ? route.key : null),
    isGrid: () => !['all', 'duplicates'].includes(route.section) && route.key === null,
    go,
  };
}
