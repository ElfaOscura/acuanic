import { $, $$, DEFAULT_COVER, renderIcons, toast } from './dom.js';
import { EQ_BANDS } from './player.js';
import { extensionOf, stripExtension } from '../native/formats.js';
import { searchLyrics, searchReleases, fetchCover, itunesEnabled } from '../services/onlineMetadata.js';
import { parseLrc } from '../utils/lrc.js';

/** Herramientas en diálogos: completar, lote, renombrar, cola, ecualizador y sincronizar. */
export function createTools({ adapter, library, playlists, player, editor, rescan }) {
  const el = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text; // nunca HTML: los datos vienen de tags o de internet
    return node;
  };
  for (const dialog of $$('dialog.sheet')) {
    $$('[data-close]', dialog).forEach((b) => b.addEventListener('click', () => dialog.close()));
  }

  /* ---------- Completar información ---------- */

  const complete = $('#complete-dialog');
  const form = $('#complete-form');
  let target = null; // id de la pista
  let results = { lyrics: [], releases: [] };
  let search = 0;
  let kind = 'release'; // qué se busca: 'release' (datos y portada) o 'lyrics'

  function option(name, index, title, info, image) {
    const label = el('label', 'choice');
    const radio = el('input', 'accent-violet-500');
    Object.assign(radio, { type: 'radio', name, value: index, checked: index === 0 });
    const text = el('span', 'min-w-0 flex-1');
    text.append(el('span', 'block truncate text-sm', title), el('span', 'block truncate text-xs text-muted', info));
    label.append(radio);
    if (image) {
      const img = el('img', 'size-12 shrink-0 rounded object-cover');
      img.src = image;
      img.alt = '';
      img.onerror = () => { img.onerror = null; img.src = DEFAULT_COVER; };
      label.append(img);
    }
    label.append(text);
    return label;
  }

  function fillGroup(box, name, items, describe, empty) {
    if (typeof items === 'string') return box.replaceChildren(el('p', 'text-xs text-red-300', items));
    if (!items.length) return box.replaceChildren(el('p', 'text-xs text-muted', empty));
    box.replaceChildren(...items.map((item, i) => option(name, i, ...describe(item))), option(name, -1, 'No usar', ''));
    box.querySelector('input').checked = true;
  }

  const duration = async (id) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.src = await adapter.getAudioUrl(id);
    return new Promise((resolve) => {
      const done = () => resolve(Number.isFinite(audio.duration) ? audio.duration : 0);
      audio.onloadedmetadata = done;
      audio.onerror = done;
      setTimeout(done, 4000);
    });
  };

  async function runSearch() {
    const mine = ++search;
    const query = { title: form.elements.title.value.trim(), artist: form.elements.artist.value.trim() };
    if (!query.title) return;
    const wantsLyrics = kind === 'lyrics';
    const box = $(wantsLyrics ? '#complete-lyrics' : '#complete-releases');
    box.replaceChildren(el('p', 'text-xs text-muted', 'Buscando…'));
    results = { lyrics: [], releases: [] };
    $('#complete-apply').disabled = true;
    const failed = (e) => `No se pudo buscar: ${e.message}`;
    const found = await (wantsLyrics
      ? duration(target).then((length) => searchLyrics({ ...query, duration: length }))
      : searchReleases(query)).catch(failed);
    if (mine !== search) return;
    if (wantsLyrics) {
      results.lyrics = found;
      fillGroup(box, 'lyrics', found, (r) => [
        `${r.title} — ${r.artist}`,
        [r.synced ? 'Sincronizada' : 'Texto', r.album, r.difference === null ? '' : `duración ±${r.difference} s`].filter(Boolean).join(' · '),
      ], 'No se encontró la letra.');
    } else {
      results.releases = found;
      fillGroup(box, 'release', found, (r) => [r.album, [r.artist, r.year, r.source].filter(Boolean).join(' · '), r.thumb], 'No se encontró el disco.');
    }
    $('#complete-apply').disabled = false;
  }

  async function completeSong(id, what = 'release') {
    await editor.open(id);
    const data = editor.snapshot();
    if (data?.id !== id) return;
    target = id;
    kind = what;
    const wantsLyrics = kind === 'lyrics';
    $('#complete-heading').textContent = wantsLyrics ? 'Buscar letra' : 'Buscar datos y portada';
    $('#complete-privacy').textContent = `El título y el artista se envían a ${wantsLyrics ? 'LRCLIB' : itunesEnabled() ? 'MusicBrainz e iTunes (Apple)' : 'MusicBrainz'}.`;
    $('#complete-release-section').hidden = wantsLyrics;
    $('#complete-lyrics-section').hidden = !wantsLyrics;
    // Sin etiquetas se intenta con el nombre del archivo: "Artista - Título".
    const name = stripExtension(data.path.split('/').pop());
    const [fromArtist, ...rest] = name.split(' - ');
    form.elements.title.value = data.title || (rest.length ? rest.join(' - ') : name);
    form.elements.artist.value = data.artist || (rest.length ? fromArtist : '');
    complete.showModal();
    runSearch();
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
  complete.addEventListener('close', () => { search++; });
  $('#btn-complete').addEventListener('click', () => completeSong(editor.snapshot().id));
  $('#btn-find-lyrics').addEventListener('click', () => completeSong(editor.snapshot().id, 'lyrics'));
  $('#complete-apply').addEventListener('click', async () => {
    const chosen = (name) => Number(complete.querySelector(`input[name="${name}"]:checked`)?.value ?? -1);
    const lyric = results.lyrics[chosen('lyrics')];
    const release = results.releases[chosen('release')];
    const values = {
      title: release?.title, artist: release?.artist,
      album: release?.album, year: release?.year, track: release?.track, genre: release?.genre,
      lyrics: lyric?.lyrics,
    };
    $('#complete-apply').disabled = true;
    let cover = null;
    if (release) {
      try {
        cover = await fetchCover(release.cover);
      } catch (e) {
        toast(e.message, 'error');
      }
    }
    const filled = await editor.fill(target, values, cover);
    complete.close();
    toast(filled ? 'Revisa los datos y pulsa Guardar.' : 'No se cambió nada.');
  });

  /* ---------- Edición en lote ---------- */

  const batch = $('#batch-dialog');
  const batchForm = $('#batch-form');
  let batchIds = [];

  function batchEdit(ids) {
    if (editor.isDirty()) return toast('Guarda o descarta primero los cambios del editor.', 'error');
    batchIds = [...ids];
    batchForm.reset();
    $('#batch-title').textContent = `Editar ${ids.length} canciones`;
    batch.showModal();
  }

  batchForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const changes = {};
    for (const name of ['artist', 'album', 'year', 'genre']) {
      const value = batchForm.elements[name].value.trim();
      if (value) changes[name] = value;
    }
    const cover = batchForm.elements.cover.files[0];
    if (cover && (!['image/jpeg', 'image/png'].includes(cover.type) || cover.size > 5 * 1024 * 1024)) {
      return toast('La portada debe ser JPG o PNG de hasta 5 MB.', 'error');
    }
    if (!cover && !Object.keys(changes).length) return toast('Rellena al menos un campo.');
    batchForm.inert = true;
    editor.discard(batchIds);
    let done = 0;
    let failure = '';
    for (const id of batchIds) {
      $('#batch-title').textContent = `Guardando ${done + 1} de ${batchIds.length}…`;
      const resume = player.current() === id ? player.release(id) : null;
      try {
        const { version } = await adapter.readTags(id);
        const { track } = await adapter.saveTags(id, { ...changes, cover, version });
        library.update(track);
        done++;
      } catch (error) {
        failure = error.message;
      }
      await resume?.();
    }
    batchForm.inert = false;
    batch.close();
    if (failure) toast(`${done} guardadas, ${batchIds.length - done} con error: ${failure}`, 'error');
    else toast(`${done} canciones actualizadas`);
  });
  batch.addEventListener('cancel', (e) => { if (batchForm.inert) e.preventDefault(); });

  /* ---------- Renombrar archivos ---------- */

  const renameDialog = $('#rename-dialog');
  let renames = [];
  const clean = (s) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');

  function renameFiles(ids) {
    if (editor.isDirty()) return toast('Guarda o descarta primero los cambios del editor.', 'error');
    const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1).toLowerCase();
    const taken = new Set(library.all().map((t) => t.path.toLowerCase()));
    renames = [];
    for (const id of ids) {
      const t = library.get(id);
      const base = clean([t.artist, t.title].filter(Boolean).join(' - ')).slice(0, 150);
      if (!base) continue;
      const folder = folderOf(t.path);
      taken.delete(t.path.toLowerCase());
      const ext = extensionOf(track.path);
      let name = `${base}.${ext}`;
      for (let n = 2; taken.has(folder + name.toLowerCase()); n++) name = `${base} (${n}).${ext}`;
      taken.add(folder + name.toLowerCase());
      if (name !== t.path.split('/').pop()) renames.push({ id, name, old: t.path.split('/').pop() });
    }
    if (!renames.length) return toast('Los nombres ya coinciden con “Artista - Título”.');
    $('#rename-list').replaceChildren(...renames.map((r) => {
      const li = el('li', 'py-1');
      li.append(el('span', 'block truncate text-muted line-through', r.old), el('span', 'block truncate', r.name));
      return li;
    }));
    renameDialog.showModal();
  }

  $('#rename-apply').addEventListener('click', async () => {
    renameDialog.close();
    const playing = renames.some((r) => r.id === player.current()) ? player.current() : null;
    const at = player.time();
    const wasPlaying = player.isPlaying();
    const resume = playing ? player.release(playing) : null;
    try {
      const { renamed, errors } = await adapter.renameTracks(renames.map(({ id, name }) => ({ id, name })));
      const map = new Map(renamed.map((r) => [r.from, r.to]));
      editor.discard([...map.keys()]);
      library.setSelection([]);
      playlists.rename_ids(map);
      player.rename(map);
      await rescan();
      if (playing && !map.has(playing)) await resume();
      else if (playing) await player.reload(at, wasPlaying);
      if (errors.length) toast(`${errors.length} sin renombrar: ${errors[0].error}`, 'error');
      else toast('Archivos renombrados');
    } catch (e) {
      await resume?.();
      toast(e.message, 'error');
    }
  });

  /* ---------- Cola ---------- */

  const queueDialog = $('#queue-dialog');

  function paintQueue() {
    const { manual, next } = player.upcoming();
    const row = (id, index) => {
      const t = library.get(id);
      if (!t) return null;
      const li = el('li', 'flex items-center gap-2');
      const play = el('button', 'choice min-w-0 flex-1 text-left');
      play.type = 'button';
      play.append(el('span', 'block min-w-0 flex-1 truncate', [t.title, t.artist].filter(Boolean).join(' — ')));
      play.addEventListener('click', async () => {
        await (index === null ? player.play(id) : player.playQueued(index));
        paintQueue();
      });
      li.append(play);
      if (index !== null) {
        const remove = el('button', 'icon-btn size-8', '✕');
        remove.type = 'button';
        remove.ariaLabel = 'Quitar de la cola';
        remove.addEventListener('click', () => { player.dequeue(index); paintQueue(); });
        li.append(remove);
      }
      return li;
    };
    const items = [];
    if (manual.length) items.push(el('li', 'label', 'En cola'), ...manual.map(row));
    if (next.length) items.push(el('li', 'label pt-2', 'Después, de la lista'), ...next.map((id) => row(id, null)));
    $('#queue-list').replaceChildren(...items.filter(Boolean));
    $('#queue-empty').hidden = items.length > 0;
  }

  /* ---------- Ecualizador ---------- */

  const eqDialog = $('#equalizer-dialog');
  const PRESETS = { Plano: [0, 0, 0, 0, 0], Graves: [7, 4, 0, 0, 0], Voz: [-3, -1, 4, 3, -1], Brillo: [0, 0, 0, 4, 6] };
  const sliders = EQ_BANDS.map((hz, i) => {
    const label = el('label', 'flex flex-col items-center gap-2 text-xs text-muted');
    const input = el('input', 'eq-slider');
    Object.assign(input, { type: 'range', min: -12, max: 12, step: 1, value: player.equalizer()[i] });
    input.addEventListener('input', () => player.setEqualizer(sliders.map((s) => Number(s.value))));
    label.append(input, hz < 1000 ? `${hz}` : `${hz / 1000}k`);
    $('#eq-bands').append(label);
    return input;
  });
  $('#eq-presets').replaceChildren(...Object.entries(PRESETS).map(([name, gains]) => {
    const button = el('button', 'chip', name);
    button.type = 'button';
    button.addEventListener('click', () => {
      gains.forEach((g, i) => { sliders[i].value = g; });
      player.setEqualizer(gains);
    });
    return button;
  }));
  const fadeSelect = $('#fade-select');
  fadeSelect.value = String(player.fade());
  fadeSelect.addEventListener('change', () => player.setFade(Number(fadeSelect.value)));

  // Cola y ecualizador se cierran al pulsar fuera. Se exige que el clic empiece y acabe fuera
  // para que arrastrar un control y soltarlo fuera no cierre la ventana.
  for (const dialog of [queueDialog, eqDialog]) {
    const outside = (e) => {
      const box = dialog.getBoundingClientRect();
      return e.target === dialog && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom);
    };
    let startedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { startedOutside = outside(e); });
    dialog.addEventListener('click', (e) => {
      if (startedOutside && outside(e)) dialog.close();
      startedOutside = false;
    });
  }

  $$('[data-open]').forEach((button) => button.addEventListener('click', () => {
    if (button.dataset.open === 'queue') {
      paintQueue();
      queueDialog.showModal();
    } else eqDialog.showModal();
  }));

  /* ---------- Sincronizar letra a mano ---------- */

  const sync = $('#sync-dialog');
  let lines = [];
  let stamps = [];
  let songId = null;

  const stamp = (s) => `[${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}]`;

  function paintSync() {
    $('#sync-list').replaceChildren(...lines.map((line, i) => {
      const li = el('li', `flex gap-3 py-1 ${i === stamps.length ? 'font-semibold text-white' : 'text-muted'}`);
      li.append(el('span', 'w-20 shrink-0 text-xs text-blue-300 tabular-nums', i < stamps.length ? stamp(stamps[i]) : ''), el('span', '', line || '♪'));
      return li;
    }));
    $('#sync-list').children[stamps.length]?.scrollIntoView({ block: 'center' });
    $('#sync-mark').disabled = stamps.length >= lines.length;
    $('#sync-undo').disabled = !stamps.length;
    $('#sync-done').disabled = !stamps.length;
  }

  $('#btn-sync').addEventListener('click', async () => {
    const data = editor.snapshot();
    const source = data.lyrics.trim();
    // Si ya tiene marcas, se vuelve a empezar desde el texto limpio.
    lines = parseLrc(source).length ? parseLrc(source).map((l) => l.text) : source.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return toast('Primero pega o importa la letra.');
    stamps = [];
    songId = data.id;
    sync.showModal();
    paintSync();
    try {
      await player.play(songId, library.visibleIds());
      player.seekTo(0);
    } catch {
      toast('No se pudo reproducir la canción.', 'error');
    }
  });
  const mark = () => {
    if (player.current() !== songId) return toast('Cambió la canción: cierra y vuelve a empezar.', 'error');
    if (stamps.length >= lines.length) return;
    stamps.push(player.time());
    paintSync();
  };
  $('#sync-mark').addEventListener('click', mark);
  sync.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    e.preventDefault();
    if (!e.repeat) mark();
  });
  sync.addEventListener('keyup', (e) => { if (e.code === 'Space') e.preventDefault(); });
  $('#sync-undo').addEventListener('click', () => {
    const removed = stamps.pop();
    player.seekTo(Math.max(0, (stamps.at(-1) ?? removed - 3)));
    paintSync();
  });
  $('#sync-done').addEventListener('click', () => {
    // Las líneas sin marcar se conservan como texto al final.
    editor.setLyrics(lines.map((line, i) => (i < stamps.length ? stamp(stamps[i]) : '') + line).join('\n'));
    sync.close();
    player.pause();
    toast('Letra sincronizada. Pulsa Guardar.');
  });

  renderIcons();
  return { completeSong, batchEdit, renameFiles };
}
