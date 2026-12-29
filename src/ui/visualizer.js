/**
 * Fondo reactivo: ondas en un <canvas> (graves, medios y agudos) y variables CSS
 * --bass para que las luces palpiten.
 */
const WAVES = [
  // banda, color, altura base, nº de crestas, velocidad
  { band: 'bass', color: '--color-blue-600', base: 0.74, cycles: 1.2, speed: 0.7 },
  { band: 'mid', color: '--color-violet-600', base: 0.80, cycles: 2.1, speed: -1.1 },
  { band: 'high', color: '--color-violet-500', base: 0.86, cycles: 3.4, speed: 1.7 },
];
// Rangos en Hz de cada banda.
const RANGES = { bass: [30, 180], mid: [180, 2000], high: [2000, 9000] };

export function createVisualizer({ canvas, host, getAnalyser }) {
  const ctx = canvas.getContext('2d');
  const level = { bass: 0, mid: 0, high: 0 };
  // Rango reciente de cada banda: se anima la diferencia, no el volumen absoluto.
  const peak = { bass: 0, mid: 0, high: 0 };
  const floor = { bass: 255, mid: 255, high: 255 };
  let analyser = null;
  let data = null;
  let frame = 0;
  let colors = {}; // los del tema activo

  function measure() {
    if (!analyser) return;
    analyser.getByteFrequencyData(data);
    const hz = analyser.context.sampleRate / analyser.fftSize;
    for (const [band, [from, to]] of Object.entries(RANGES)) {
      const a = Math.floor(from / hz);
      const b = Math.min(data.length, Math.max(a + 1, Math.ceil(to / hz)));
      let sum = 0;
      for (let i = a; i < b; i++) sum += data[i];
      const value = sum / (b - a);
      peak[band] = Math.max(value, peak[band] - 0.25);
      floor[band] = Math.min(value, floor[band] + 0.25);
      const target = value > 5 ? ((value - floor[band]) / Math.max(24, peak[band] - floor[band])) ** 2 : 0;
      // Sube rápido y baja despacio.
      level[band] += (target - level[band]) * (target > level[band] ? 0.55 : 0.12);
    }
  }

  function draw(now) {
    frame = requestAnimationFrame(draw);
    measure();
    const { clientWidth: w, clientHeight: h } = canvas;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const t = now / 1000;

    for (const wave of WAVES) {
      const energy = level[wave.band];
      const amplitude = h * (0.015 + energy * 0.13); // en pausa queda un vaivén suave
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w + 8; x += 8) {
        const p = (x / w) * Math.PI * 2 * wave.cycles + t * wave.speed;
        ctx.lineTo(x, h * (wave.base - energy * 0.06) + (Math.sin(p) + 0.4 * Math.sin(p * 2.3 - t)) * amplitude);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = colors[wave.color];
      ctx.globalAlpha = 0.16 + energy * 0.22;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    host.style.setProperty('--bass', level.bass.toFixed(3));
  }

  return {
    start() {
      if (frame) return;
      const style = getComputedStyle(host);
      colors = Object.fromEntries(WAVES.map((w) => [w.color, style.getPropertyValue(w.color).trim()]));
      try {
        analyser ??= getAnalyser();
        data ??= new Uint8Array(analyser.frequencyBinCount);
      } catch (e) {
        console.warn('Sin análisis de audio; las ondas se mueven sin reaccionar.', e);
      }
      frame = requestAnimationFrame(draw);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      host.style.removeProperty('--bass');
    },
  };
}
