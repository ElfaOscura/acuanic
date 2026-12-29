import { $, $$, DEFAULT_COVER, toast } from './dom.js';
import { parseLrc } from '../utils/lrc.js';

const FIELDS = ['title', 'artist', 'album', 'year', 'genre', 'track', 'lyrics'];
const MAX_COVER = 5 * 1024 * 1024;
const mobile = window.matchMedia('(max-width: 1023px)');

export function createEditor({ adapter, player, library }) {
  const panel = $('#editor');
  const form = $('#editor-form');
  const lyrics = form.elements.lyrics;
  const preview = $('#cover-preview');
  const dialog = $('#discard-dialog');
  let detail = null; // pista abierta
  let cover = null; // File pendiente
  let removeCover = false;
  let previewUrl = null;
  let request = 0;
  let saving = false;
  let lrcLines = [];
  let activeLine = -1;

  const isDirty = () => !!detail && (cover !== null || removeCover || FIELDS.some((f) => form.elements[f].value !== detail[f]));

  function paintDirty() {
    $('#btn-save').disabled = saving || !isDirty();
    $('#dirty-mark').hidden = !isDirty();
  }

  function askDiscard() {
    if (!isDirty()) return Promise.resolve(true);
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'discard'), { once: true }));
  }

  /* ---------- Portada ---------- */

  function setPreview(src, label) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = src?.startsWith('blob:') ? src : null;
    preview.src = src || DEFAULT_COVER;
    $('#cover-info').textContent = label;
  }

  async function chooseCover(file) {
    if (!file || !detail) return;
    if (file.size > MAX_COVER) return toast('La imagen supera 5 MB.', 'error');
    // Se comprueban los primeros bytes, no la extensión.
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const isJpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const isPng = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b);
    if (!isJpg && !isPng) return toast('Solo se admiten imágenes JPG o PNG.', 'error');
    let size;
    try {
      const bitmap = await createImageBitmap(file);
      size = `${bitmap.width}×${bitmap.height}`;
      bitmap.close();
    } catch {
      return toast('La imagen está dañada.', 'error');
    }
    cover = file;
    removeCover = false;
    setPreview(URL.createObjectURL(file), `Nueva: ${size} · ${Math.ceil(file.size / 1024)} KB (sin guardar)`);
    paintDirty();
  }

  /* ---------- Letras ---------- */

  function paintSynced() {
    lrcLines = parseLrc(lyrics.value);
    activeLine = -1;
    const view = $('#synced-view');
    view.replaceChildren(...lrcLines.map((line) => {
      const li = document.createElement('li');
      li.className = 'lrc-line';
      li.textContent = line.text || '♪';
      return li;
    }));
    $('#synced-empty').hidden = lrcLines.length > 0;
    $('#synced-badge').hidden = lrcLines.length === 0;
  }

  function showTab(name) {
    $$('[data-tab]', panel).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === name));
    lyrics.hidden = name !== 'plain';
    $('#synced-pane').hidden = name !== 'synced';
  }

  /* ---------- Abrir / cerrar / guardar ---------- */

  function show() {
    panel.classList.add('is-open');
    // En móvil, el botón "atrás" de Android cierra el editor.
    if (mobile.matches && !history.state?.editor) history.pushState({ editor: true }, '');
  }

  function hide() {
    request++;
    detail = null;
    cover = null;
    removeCover = false;
    panel.classList.remove('is-open');
    $('#editor-empty').hidden = false;
    form.hidden = true;
    library.setSelected(null);
    paintDirty();
  }

  async function load(id) {
    const mine = ++request;
    const data = await adapter.readTags(id);
    const coverUrl = await adapter.getCoverUrl(id, { full: true });
    if (mine !== request) return; // ya se pidió otra pista
    detail = data;
    cover = null;
    removeCover = false;
    for (const f of FIELDS) form.elements[f].value = data[f] ?? '';
    detail.lyrics = lyrics.value; // normalizado por el textarea
    $('#editor-path').textContent = data.path;
    setPreview(coverUrl, coverUrl ? 'Portada actual' : 'Sin portada');
    $('#btn-sidecar').hidden = !data.lrc;
    paintSynced();
    showTab('plain');
    $('#editor-empty').hidden = true;
    form.hidden = false;
    paintDirty();
  }

  async function open(id) {
    if (saving) return;
    if (detail?.id === id) return show();
    if (!(await askDiscard())) return;
    library.setSelected(id);
    show();
    try {
      await load(id);
    } catch (e) {
      toast(e.message, 'error');
      hide();
    }
  }

  async function close() {
    if (saving || !(await askDiscard())) return false;
    hide();
    return true;
  }

  async function save(event) {
    event?.preventDefault();
    if (saving || !isDirty() || !form.reportValidity()) return;
    saving = true;
    paintDirty();
    form.inert = true;
    const id = detail.id;
    const changes = Object.fromEntries(FIELDS.map((f) => [f, form.elements[f].value]));
    const resume = player.release(id);
    let saved = false;
    try {
      const { track } = await adapter.saveTags(id, { ...changes, cover, removeCover, version: detail.version });
      saved = true;
      library.update(track);
      await load(id);
      toast('Cambios guardados');
    } catch (e) {
      toast(saved ? `Guardado, pero no se pudo recargar: ${e.message}` : e.message, 'error');
    } finally {
      await resume();
      saving = false;
      form.inert = false;
      paintDirty();
    }
  }

  form.addEventListener('submit', save);
  form.addEventListener('input', (e) => {
    if (e.target === lyrics) paintSynced();
    paintDirty();
  });
  $$('[data-tab]', panel).forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

  $('#cover-input').addEventListener('change', (e) => { chooseCover(e.target.files[0]); e.target.value = ''; });
  const zone = $('#cover-zone');
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-drag'); });
  zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('is-drag'); });
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('is-drag');
    chooseCover(e.dataTransfer.files[0]);
  });
  // Soltar fuera de la zona no debe hacer que el navegador abra el archivo.
  for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());

  $('#btn-remove-cover').addEventListener('click', () => {
    if (!detail) return;
    cover = null;
    removeCover = detail.hasCover;
    setPreview(null, removeCover ? 'Se quitará al guardar' : 'Sin portada');
    paintDirty();
  });

  const useLyrics = (text) => {
    lyrics.value = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    paintSynced();
    paintDirty();
  };
  $('#lrc-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 100_000) return toast('El archivo de letra es demasiado grande.', 'error');
    useLyrics(await file.text()); // se asume UTF-8
  });
  $('#btn-sidecar').addEventListener('click', () => useLyrics(detail.lrc));

  $('#btn-close').addEventListener('click', async () => {
    if (history.state?.editor) history.back();
    else await close();
  });
  window.addEventListener('popstate', async () => {
    if (panel.classList.contains('is-open') && mobile.matches) {
      if (history.state?.editor) return; // se cerró algo que estaba encima
      if (saving || isDirty()) history.pushState({ editor: true }, '');
      if ((await close()) && history.state?.editor) history.back();
    }
  });
  window.addEventListener('beforeunload', (e) => { if (isDirty()) e.preventDefault(); });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  });

  return {
    /** Pista abierta con lo que hay ahora en el formulario. */
    snapshot() {
      if (!detail) return null;
      return { id: detail.id, path: detail.path, hasCover: !removeCover && (detail.hasCover || !!cover),
        ...Object.fromEntries(FIELDS.map((f) => [f, form.elements[f].value])) };
    },
    /** Pone en el formulario, sin guardar, lo elegido de internet. Un dato vacío no borra el actual. */
    async fill(id, values, coverFile) {
      if (detail?.id !== id) return 0;
      let filled = 0;
      for (const f of FIELDS) {
        if (values[f]) {
          form.elements[f].value = values[f];
          filled++;
        }
      }
      if (coverFile) {
        await chooseCover(coverFile);
        if (cover === coverFile) filled++;
      }
      paintSynced();
      paintDirty();
      return filled;
    },
    setLyrics: useLyrics,
    /** Cierra sin preguntar si la canción abierta se eliminó. */
    discard(ids) { if (detail && ids.includes(detail.id)) hide(); },
    open,
    close,
    isDirty,
    /** Resalta la línea LRC que suena (solo si se edita la pista en reproducción). */
    syncTime(id, seconds) {
      if (detail?.id !== id || !lrcLines.length) return;
      let index = -1;
      while (index + 1 < lrcLines.length && lrcLines[index + 1].time <= seconds) index++;
      if (index === activeLine) return;
      const items = $('#synced-view').children;
      items[activeLine]?.classList.remove('is-active');
      items[index]?.classList.add('is-active');
      if (!$('#synced-pane').hidden) items[index]?.scrollIntoView({ block: 'nearest' });
      activeLine = index;
    },
  };
}
