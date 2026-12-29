import { $, $$, toast } from './dom.js';
import { itunesEnabled } from '../services/onlineMetadata.js';
import terms from '../legal/terms.html?raw';

const VERSION = '1.0';
const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* sin almacenamiento */ } };

/** Ajustes: tema, búsquedas, términos y (en Android) carpeta y permisos. */
export function createSettings({ adapter, rescan }) {
  const dialog = $('#settings-dialog');
  $('#terms').innerHTML = terms; // texto fijo de la app, no viene de fuera
  $('#app-version').textContent = `Acuanic ${VERSION}`;

  function paintTheme() {
    const theme = document.documentElement.dataset.theme || '';
    for (const radio of $$('input[name="theme"]', dialog)) radio.checked = radio.value === theme;
    const color = getComputedStyle(document.documentElement).getPropertyValue('--color-base').trim();
    $('meta[name="theme-color"]').content = color;
  }
  $('#themes').addEventListener('change', (e) => {
    if (e.target.value) document.documentElement.dataset.theme = e.target.value;
    else delete document.documentElement.dataset.theme;
    save('acuanic.theme', e.target.value);
    paintTheme();
  });

  const itunes = $('#use-itunes');
  itunes.checked = itunesEnabled();
  itunes.addEventListener('change', () => save('acuanic.itunes', itunes.checked ? '1' : '0'));

  const { device } = adapter;
  if (device) {
    $('#device-settings').hidden = false;
    const folder = $('#music-folder');
    folder.value = device.getFolder();
    folder.addEventListener('change', () => {
      device.setFolder(folder.value);
      folder.value = device.getFolder();
      rescan();
    });
    $('#btn-access').addEventListener('click', async () => {
      if (await device.hasAccess()) toast('La app ya tiene acceso.');
      else await device.requestAccess();
    });
  }

  const open = () => { if (!dialog.open) dialog.showModal(); };
  $('#btn-settings').addEventListener('click', open);
  // Igual que la cola y el ecualizador, se cierra al pulsar fuera.
  dialog.addEventListener('click', (e) => {
    const box = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)) dialog.close();
  });
  paintTheme();

  return { open, close: () => dialog.close() };
}
