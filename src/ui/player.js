import { $, $$, DEFAULT_COVER, toast } from './dom.js';

const time = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');
const store = {
  get: () => { try { return localStorage.getItem('acuanic.volume'); } catch { return null; } },
  set: (v) => { try { localStorage.setItem('acuanic.volume', v); } catch { /* sin almacenamiento */ } },
};

const readJson = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin almacenamiento */ } };
export const EQ_BANDS = [60, 230, 910, 3600, 14000];

// Un solo botón recorre: repetir todo → repetir esta → aleatorio.
const MODES = { all: 'Repetir todo', one: 'Repetir esta canción', shuffle: 'Aleatorio' };
const readMode = () => {
  try {
    const saved = localStorage.getItem('acuanic.mode');
    return Object.hasOwn(MODES, saved) ? saved : 'all';
  } catch { return 'all'; }
};
const shuffled = (ids) => {
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

export function createPlayer({ adapter, getTrack, onChange, onTime }) {
  const audio = new Audio();
  // Hay dos juegos de controles (barra y vista de reproducción).
  const seeks = $$('[data-seek]');
  const all = (selector, fn) => $$(selector).forEach(fn);
  const volumes = $$('[data-volume]');
  let upNext = []; // cola manual: suena antes que la lista
  let anchor = null; // última canción que venía de la lista
  let fromQueue = false; // la actual salió de la cola manual
  let userVolume = 0.8;
  let eq = readJson('acuanic.eq', [0, 0, 0, 0, 0]);
  let fade = Number(readJson('acuanic.fade', 0)) || 0; // segundos
  let restoring = false;
  let queue = []; // orden de la lista
  let order = []; // orden de reproducción (distinto en aleatorio)
  let mode = readMode();
  let current = null;
  let seeking = false;
  let graph = null; // Web Audio: solo se crea si se pide el visualizador

  /** Debe llamarse tras un gesto del usuario. El audio pasa a sonar a través del contexto. */
  function getGraph() {
    if (!graph) {
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.6;
      const filters = EQ_BANDS.map((frequency, i) => {
        const filter = context.createBiquadFilter();
        filter.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
        filter.frequency.value = frequency;
        filter.gain.value = eq[i] || 0;
        return filter;
      });
      const source = context.createMediaElementSource(audio);
      [source, ...filters, analyser, context.destination].reduce((a, b) => a.connect(b));
      graph = { context, analyser, filters };
      audio.addEventListener('play', () => context.resume());
    }
    graph.context.resume();
    return graph;
  }
  const getAnalyser = () => getGraph().analyser;

  /** Fundido de salida al final y de entrada al empezar (no superpone canciones). */
  function applyVolume() {
    let gain = 1;
    if (fade && Number.isFinite(audio.duration)) {
      gain = Math.max(0, Math.min(1, audio.currentTime / fade, (audio.duration - audio.currentTime) / fade));
    }
    audio.volume = userVolume * gain;
  }
  setInterval(() => { if (!audio.paused) applyVolume(); }, 80);

  async function showInfo(track) {
    $('#player-title').textContent = track.title;
    $('#player-artist').textContent = track.artist || 'Artista desconocido';
    $('#player-cover').src = (await adapter.getCoverUrl(track.id)) || DEFAULT_COVER;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: track.album });
    }
  }

  async function play(id, newQueue, queued = false) {
    fromQueue = queued;
    if (newQueue) {
      queue = newQueue.includes(id) ? newQueue : [id, ...newQueue];
      reorder(id);
    }
    if (id !== current) {
      current = id;
      if (fade) audio.volume = 0;
      audio.src = await adapter.getAudioUrl(id);
      showInfo(getTrack(id));
      onChange(id);
    }
    if (!queued && order.includes(id)) anchor = id;
    if (eq.some(Boolean)) getGraph();
    await audio.play().catch((e) => { if (e.name !== 'AbortError') throw e; });
  }

  function step(delta) {
    if (delta < 0 && audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (delta > 0 && upNext.length) return play(upNext.shift(), undefined, true);
    if (!order.length) return;
    // Tras la cola manual se retoma la lista donde iba.
    let at = fromQueue ? -1 : order.indexOf(current);
    if (at < 0) at = order.indexOf(anchor) - (delta < 0 ? delta : 0);
    play(order[(at + delta + order.length * 2) % order.length]);
  }

  /** En aleatorio la canción actual va primero y cada una suena una vez por vuelta. */
  function reorder(first) {
    order = mode === 'shuffle' ? shuffled(queue) : queue;
    if (mode === 'shuffle' && queue.includes(first)) order = [first, ...order.filter((id) => id !== first)];
  }

  function paintMode() {
    all('[data-player="mode"]', (b) => {
      b.setAttribute('aria-label', `Modo: ${MODES[mode]}`);
      b.title = MODES[mode];
      for (const icon of $$('[data-mode]', b)) icon.toggleAttribute('hidden', icon.dataset.mode !== mode);
    });
  }

  function nextMode() {
    const names = Object.keys(MODES);
    const previous = mode;
    mode = names[(names.indexOf(mode) + 1) % names.length];
    try { localStorage.setItem('acuanic.mode', mode); } catch { /* sin almacenamiento */ }
    if (mode === 'shuffle' || previous === 'shuffle') reorder(current);
    paintMode();
    toast(MODES[mode]);
  }

  const toggle = () => {
    if (!current) { if (order.length) play(order[0]); return; }
    audio.paused ? audio.play() : audio.pause();
  };

  const setVolume = (v) => {
    userVolume = v;
    applyVolume();
    for (const slider of volumes) slider.value = v;
    $('#volume-off').toggleAttribute('hidden', v > 0); // son <svg>: no tienen .hidden
    $('#volume-on').toggleAttribute('hidden', v === 0);
  };

  all('[data-player="play"]', (b) => b.addEventListener('click', toggle));
  all('[data-player="prev"]', (b) => b.addEventListener('click', () => step(-1)));
  all('[data-player="next"]', (b) => b.addEventListener('click', () => step(1)));
  all('[data-player="mode"]', (b) => b.addEventListener('click', nextMode));
  paintMode();
  for (const slider of volumes) {
    slider.addEventListener('input', () => { setVolume(Number(slider.value)); store.set(slider.value); });
  }
  for (const seek of seeks) {
    seek.addEventListener('input', () => {
      seeking = true;
      all('[data-time-current]', (el) => { el.textContent = time((seek.value / 1000) * audio.duration); });
    });
    seek.addEventListener('change', () => {
      if (Number.isFinite(audio.duration)) audio.currentTime = (seek.value / 1000) * audio.duration;
      seeking = false;
    });
  }

  const paintState = () => {
    // Los iconos son <svg>: no tienen la propiedad .hidden.
    all('[data-icon="play"]', (el) => el.toggleAttribute('hidden', !audio.paused));
    all('[data-icon="pause"]', (el) => el.toggleAttribute('hidden', audio.paused));
    all('[data-player="play"]', (b) => b.setAttribute('aria-label', audio.paused ? 'Reproducir' : 'Pausar'));
  };
  audio.addEventListener('play', paintState);
  audio.addEventListener('pause', paintState);
  audio.addEventListener('emptied', paintState); // load() puede descartar el evento 'pause'
  audio.addEventListener('ended', () => {
    if (mode !== 'one') return step(1);
    audio.currentTime = 0;
    audio.play().catch(() => {});
  });
  audio.addEventListener('durationchange', () => all('[data-time-total]', (el) => { el.textContent = time(audio.duration); }));
  audio.addEventListener('timeupdate', () => {
    if (!seeking) {
      for (const seek of seeks) seek.value = audio.duration ? (audio.currentTime / audio.duration) * 1000 : 0;
      all('[data-time-current]', (el) => { el.textContent = time(audio.currentTime); });
    }
    onTime(current, audio.currentTime);
    if (Date.now() - lastSave > 3000) remember();
  });

  // Recordar dónde quedó la reproducción.
  let lastSave = 0;
  function remember() {
    lastSave = Date.now();
    if (current && !restoring) writeJson('acuanic.resume', { id: current, time: audio.currentTime, queue });
  }
  audio.addEventListener('pause', () => { if (audio.currentSrc) remember(); });
  window.addEventListener('pagehide', remember);

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
  }
  setVolume(Number(store.get() ?? 0.8));

  return {
    play,
    getAnalyser,
    current: () => current,
    /** Saca de la cola canciones eliminadas. */
    forget(ids) {
      queue = queue.filter((id) => !ids.includes(id));
      upNext = upNext.filter((id) => !ids.includes(id));
      order = order.filter((id) => !ids.includes(id));
      if (!ids.includes(current)) return;
      current = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      $('#player-title').textContent = 'Nada en reproducción';
      $('#player-artist').textContent = '';
      $('#player-cover').src = DEFAULT_COVER;
      for (const seek of seeks) seek.value = 0;
      all('[data-time-current], [data-time-total]', (el) => { el.textContent = '0:00'; });
      onChange(null);
    },
    /** Vuelve a cargar la canción actual (p. ej. tras renombrar su archivo). */
    isPlaying: () => !audio.paused,
    async reload(at, resume) {
      if (!current) return;
      audio.addEventListener('loadedmetadata', () => { audio.currentTime = at; }, { once: true });
      audio.src = await adapter.getAudioUrl(current);
      if (resume) audio.play().catch(() => {});
      showInfo(getTrack(current));
      onChange(current);
    },
    time: () => audio.currentTime,
    pause: () => audio.pause(),
    /** next: true = suena justo después de la actual. */
    enqueue(ids, next) {
      upNext = next ? [...ids, ...upNext] : [...upNext, ...ids];
      if (!current && upNext.length) play(upNext.shift(), queue.length ? undefined : ids, true);
    },
    upcoming() {
      const at = order.indexOf(!fromQueue && order.includes(current) ? current : anchor);
      return { manual: [...upNext], next: order.slice(at + 1, at + 21) };
    },
    dequeue(index) { upNext.splice(index, 1); },
    playQueued(index) { const [id] = upNext.splice(index, 1); return play(id, undefined, true); },
    /** Actualiza ids tras renombrar archivos. */
    rename(map) {
      const swap = (id) => map.get(id) ?? id;
      queue = queue.map(swap);
      order = order.map(swap);
      upNext = upNext.map(swap);
      anchor = swap(anchor);
      if (map.has(current)) {
        current = map.get(current);
        writeJson('acuanic.resume', { id: current, time: audio.currentTime, queue });
      }
    },
    /** Carga la última canción en pausa, en el minuto donde quedó. */
    async restore() {
      const saved = readJson('acuanic.resume', null);
      if (current || !saved || !getTrack(saved.id)) return;
      restoring = true;
      current = anchor = saved.id;
      queue = (saved.queue || []).filter((id) => getTrack(id));
      if (!queue.includes(current)) queue = [current, ...queue];
      reorder(current);
      audio.addEventListener('loadedmetadata', () => { audio.currentTime = saved.time || 0; restoring = false; }, { once: true });
      audio.src = await adapter.getAudioUrl(current);
      showInfo(getTrack(current));
      onChange(current);
    },
    equalizer: () => [...eq],
    setEqualizer(gains) {
      eq = [...gains];
      writeJson('acuanic.eq', eq);
      if (!graph && !eq.some(Boolean)) return;
      getGraph().filters.forEach((f, i) => { f.gain.value = eq[i]; });
    },
    fade: () => fade,
    setFade(seconds) { fade = seconds; writeJson('acuanic.fade', fade); applyVolume(); },
    seekTo(seconds) { audio.currentTime = seconds; audio.play().catch(() => {}); },
    setQueue(ids) { if (!current) { queue = ids; reorder(); } },
    /** Reproduce una colección desde el principio (o desde una al azar). */
    playAll(ids) {
      const first = mode === 'shuffle' ? ids[Math.floor(Math.random() * ids.length)] : ids[0];
      return play(first, ids);
    },
    /**
     * Suelta el archivo antes de escribirlo (Windows bloquea archivos en uso)
     * y devuelve una función que reanuda donde estaba.
     */
    release(id) {
      if (id !== current) return async () => {};
      const at = audio.currentTime;
      const wasPlaying = !audio.paused;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      return async () => {
        audio.src = await adapter.getAudioUrl(id);
        audio.addEventListener('loadedmetadata', () => { audio.currentTime = at; }, { once: true });
        if (wasPlaying) audio.play().catch(() => {});
        showInfo(getTrack(id));
      };
    },
  };
}
