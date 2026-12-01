// Базовые статистические функции. Пустой массив → null (никаких подстановок нулей).

export function mean(xs: number[]): number | null {
  if (!xs.length) return null;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

export function quantile(xs: number[], q: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export function median(xs: number[]): number | null {
  return quantile(xs, 0.5);
}

export function std(xs: number[]): number | null {
  if (xs.length < 2) return null;
  const m = mean(xs)!;
  let s = 0;
  for (const x of xs) s += (x - m) ** 2;
  return Math.sqrt(s / (xs.length - 1));
}

export function min(xs: number[]): number | null {
  if (!xs.length) return null;
  let m = Infinity;
  for (const x of xs) if (x < m) m = x;
  return m;
}

export function max(xs: number[]): number | null {
  if (!xs.length) return null;
  let m = -Infinity;
  for (const x of xs) if (x > m) m = x;
  return m;
}

/** Корреляция Пирсона по парам; null, если пар < minPairs или нулевая дисперсия. */
export function pearson(a: number[], b: number[], minPairs = 3): number | null {
  const n = Math.min(a.length, b.length);
  if (n < minPairs) return null;
  const ma = mean(a.slice(0, n))!;
  const mb = mean(b.slice(0, n))!;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  if (da === 0 || db === 0) return null;
  return num / Math.sqrt(da * db);
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

export interface Summary {
  n: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  std: number | null;
  /** Коэффициент вариации, % (std / mean). */
  cvPct: number | null;
}

export function summarize(xs: number[]): Summary {
  const m = mean(xs);
  const s = std(xs);
  return {
    n: xs.length,
    mean: m,
    median: median(xs),
    min: min(xs),
    max: max(xs),
    std: s,
    cvPct: m && s != null ? (s / m) * 100 : null,
  };
}
