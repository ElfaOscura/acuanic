import './styles.css';
import {
  createIcons, ArrowDown, BatteryFull, Check, CopyCheck, Download, FolderOpen, ListMusic, MicVocal,
  Pencil, Plus, ShieldCheck, SlidersVertical, Smartphone, Sparkles, Wifi,
} from 'lucide';

createIcons({
  icons: {
    ArrowDown, BatteryFull, Check, CopyCheck, Download, FolderOpen, ListMusic, MicVocal,
    Pencil, Plus, ShieldCheck, SlidersVertical, Smartphone, Sparkles, Wifi,
  },
});

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

/* ---------- Enlaces al repositorio ---------- */

// En GitHub Actions llega como VITE_REPO="usuario/repo"; en usuario.github.io/repo se deduce.
function repository() {
  if (import.meta.env.VITE_REPO) return import.meta.env.VITE_REPO;
  const owner = location.hostname.match(/^([^.]+)\.github\.io$/)?.[1];
  const name = location.pathname.split('/')[1];
  return owner && name ? `${owner}/${name}` : '';
}
const repo = repository();
if (repo) {
  const url = `https://github.com/${repo}`;
  $$('[data-download]').forEach((a) => { a.href = `${url}/releases/latest/download/acuanic.apk`; });
  $$('[data-repo]').forEach((a) => { a.href = url; a.hidden = false; });
  $$('[data-issues]').forEach((a) => { a.href = `${url}/issues`; a.hidden = false; });
}

/* ---------- Temas ---------- */

const shot = $('#theme-shot');
$$('[data-theme-shot]').forEach((button) => button.addEventListener('click', () => {
  $$('[data-theme-shot]').forEach((b) => b.setAttribute('aria-pressed', b === button));
  shot.src = `./img/tema-${button.dataset.themeShot}.webp`;
  shot.alt = `Biblioteca de Acuanic con el tema ${button.textContent.trim()}`;
}));

/* ---------- Movimiento ---------- */

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  // El teléfono gira un poco siguiendo el puntero.
  const hero = $('#hero');
  const phone = $('#phone');
  hero.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const box = hero.getBoundingClientRect();
    phone.style.setProperty('--tilt-y', `${((e.clientX - box.left) / box.width - 0.5) * 18}deg`);
    phone.style.setProperty('--tilt-x', `${((e.clientY - box.top) / box.height - 0.5) * -10}deg`);
  });
  hero.addEventListener('pointerleave', () => {
    phone.style.removeProperty('--tilt-x');
    phone.style.removeProperty('--tilt-y');
  });

  // Las secciones aparecen al llegar a ellas.
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.remove('waiting');
      observer.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -10% 0px' });
  $$('.reveal').forEach((el) => {
    if (el.getBoundingClientRect().top < innerHeight) return;
    el.classList.add('waiting');
    observer.observe(el);
  });
}
