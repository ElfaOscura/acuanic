const STAMP = /\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;

/** @returns {{time:number, text:string}[]} vacío si el texto no es LRC. */
export function parseLrc(source) {
  const offset = Number(/\[offset:\s*([+-]?\d+)\]/i.exec(source)?.[1] ?? 0) / 1000;
  const lines = [];
  for (const raw of source.split('\n')) {
    const stamps = [...raw.matchAll(STAMP)];
    if (!stamps.length) continue;
    const text = raw.replace(STAMP, '').trim();
    for (const [, m, s, f = '0'] of stamps) {
      lines.push({ time: Math.max(0, m * 60 + Number(s) + Number(`0.${f}`) - offset), text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}
