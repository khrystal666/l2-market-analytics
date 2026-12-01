import type { RatioPoint } from './series';
import { max, median, min, quantile } from './stats';

export interface HeatCell {
  row: number;
  hour: number;
  n: number;
  median: number | null;
  min: number | null;
  max: number | null;
  /** Медиана детрендированного отношения. */
  ratio: number | null;
}

/** Матрица «день недели × час» для одного товара. */
export function weekdayHourMatrix(points: RatioPoint[]): HeatCell[][] {
  const cells: { prices: number[]; ratios: number[] }[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ prices: [], ratios: [] })),
  );
  for (const p of points) {
    const c = cells[p.weekday][p.hour];
    c.prices.push(p.price);
    if (p.ratio != null) c.ratios.push(p.ratio);
  }
  return cells.map((row, r) =>
    row.map((c, h) => ({
      row: r,
      hour: h,
      n: c.prices.length,
      median: median(c.prices),
      min: min(c.prices),
      max: max(c.prices),
      ratio: median(c.ratios),
    })),
  );
}

/** Строка «товар × час»: медиана детрендированной цены по часам. */
export function itemHourRow(points: RatioPoint[]): HeatCell[] {
  const cells: { prices: number[]; ratios: number[] }[] = Array.from({ length: 24 }, () => ({ prices: [], ratios: [] }));
  for (const p of points) {
    cells[p.hour].prices.push(p.price);
    if (p.ratio != null) cells[p.hour].ratios.push(p.ratio);
  }
  return cells.map((c, h) => ({
    row: 0,
    hour: h,
    n: c.prices.length,
    median: median(c.prices),
    min: min(c.prices),
    max: max(c.prices),
    ratio: median(c.ratios),
  }));
}

export type HeatLevel = 0 | 1 | 2 | 3 | 4 | null;

/**
 * Классификация значения в 5 уровней по квантилям распределения значений матрицы:
 * 0 тёмно-зелёный (самые низкие), 1 светло-зелёный, 2 жёлтый, 3 оранжевый, 4 красный.
 */
export function makeLeveler(values: number[]): (v: number | null) => HeatLevel {
  const qs = [0.2, 0.4, 0.6, 0.8].map((q) => quantile(values, q));
  return (v) => {
    if (v == null || !values.length) return null;
    let lvl = 0;
    for (const q of qs) if (q != null && v > q) lvl++;
    return lvl as HeatLevel;
  };
}

/** Уровень для отношения к норме (1.00 = обычная цена) с симметричными порогами. */
export function ratioLevel(r: number | null, stepPct = 2): HeatLevel {
  if (r == null) return null;
  const d = (r - 1) * 100;
  if (d <= -2 * stepPct) return 0;
  if (d <= -stepPct / 2) return 1;
  if (d < stepPct / 2) return 2;
  if (d < 2 * stepPct) return 3;
  return 4;
}
