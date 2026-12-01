import { HOUR, forwardHours, zonedHourFloat } from '../lib/time';
import type { PricePoint, RatioPoint } from './series';
import { nextDayKey } from './series';
import { max, mean, median, min, pearson, quantile } from './stats';

// ───────────────────────── Суточный профиль ─────────────────────────

export interface ProfileBucket {
  /** Начальный час интервала. */
  start: number;
  size: number;
  n: number;
  days: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  /** Медиана детрендированного отношения (1.00 = уровень рынка в этот цикл). */
  ratioMedian: number | null;
  ratioMean: number | null;
  ratioN: number;
}

/** Профиль суток с агрегацией 1/2/4 ч. Пустые интервалы остаются null. */
export function dailyProfile(points: RatioPoint[], bucketHours = 1): ProfileBucket[] {
  const nb = Math.round(24 / bucketHours);
  const prices: number[][] = Array.from({ length: nb }, () => []);
  const ratios: number[][] = Array.from({ length: nb }, () => []);
  const days: Set<string>[] = Array.from({ length: nb }, () => new Set());
  for (const p of points) {
    const b = Math.floor(p.hour / bucketHours) % nb;
    prices[b].push(p.price);
    days[b].add(p.day);
    if (p.ratio != null) ratios[b].push(p.ratio);
  }
  return prices.map((xs, b) => ({
    start: b * bucketHours,
    size: bucketHours,
    n: xs.length,
    days: days[b].size,
    mean: mean(xs),
    median: median(xs),
    min: min(xs),
    max: max(xs),
    ratioMedian: median(ratios[b]),
    ratioMean: mean(ratios[b]),
    ratioN: ratios[b].length,
  }));
}

/** Профиль по дням недели (0=Пн). */
export function weekdayProfile(points: RatioPoint[]) {
  const by: { prices: number[]; ratios: number[]; days: Set<string> }[] = Array.from({ length: 7 }, () => ({
    prices: [],
    ratios: [],
    days: new Set<string>(),
  }));
  for (const p of points) {
    by[p.weekday].prices.push(p.price);
    by[p.weekday].days.add(p.day);
    if (p.ratio != null) by[p.weekday].ratios.push(p.ratio);
  }
  return by.map((b, wd) => ({
    weekday: wd,
    n: b.prices.length,
    days: b.days.size,
    mean: mean(b.prices),
    median: median(b.prices),
    ratioMedian: median(b.ratios),
  }));
}

export function weekdayWeekend(points: RatioPoint[]) {
  const wk = points.filter((p) => p.weekday < 5);
  const we = points.filter((p) => p.weekday >= 5);
  const f = (ps: RatioPoint[]) => ({
    n: ps.length,
    mean: mean(ps.map((p) => p.price)),
    median: median(ps.map((p) => p.price)),
    ratioMedian: median(ps.filter((p) => p.ratio != null).map((p) => p.ratio!)),
  });
  return { weekdays: f(wk), weekend: f(we) };
}

// ───────────────────────── Окна и торговые циклы ─────────────────────────

export interface Window {
  start: number; // час 0-23
  len: number; // 1-4
}

export function windowHours(w: Window): number[] {
  return Array.from({ length: w.len }, (_, i) => (w.start + i) % 24);
}

export function inWindow(hour: number, w: Window): boolean {
  return forwardHours(w.start, Math.floor(hour)) < w.len;
}

/** Часы от момента (локальный час float) до начала окна (0, если уже внутри). */
export function hoursUntilWindow(hourFloat: number, w: Window): number {
  if (inWindow(hourFloat, w)) return 0;
  return forwardHours(hourFloat, w.start);
}

export interface CycleResult {
  buyDay: string;
  buyTs: number;
  sellTs: number;
  buyPrice: number;
  sellPrice: number;
  /** Чистая наценка с учётом комиссии продажи, %. */
  markupPct: number;
  buyN: number;
  sellN: number;
}

export interface Backtest {
  cycles: CycleResult[];
  n: number;
  medianPct: number | null;
  meanPct: number | null;
  q25Pct: number | null;
  q75Pct: number | null;
  /** Доля циклов с положительной чистой наценкой (0..1). */
  winRate: number | null;
  medianHoldH: number | null;
}

/**
 * Привязка точки к «вхождению» окна: ключ дня, в который окно НАЧАЛОСЬ.
 * Точка 00:30 в окне 23:00–01:00 принадлежит вхождению предыдущего дня.
 */
function occurrenceKey(p: RatioPoint, w: Window): string | null {
  // целые минуты — без погрешностей плавающей точки
  const m = p.hour * 60 + p.minute;
  const elapsed = (m - w.start * 60 + 1440) % 1440;
  if (elapsed >= w.len * 60) return null;
  // окно началось накануне (например, точка 00:30 в окне 23:00–01:00)
  return m - elapsed < 0 ? prevDay(p.day) : p.day;
}

function prevDay(key: string): string {
  return nextDayKey(key, -1);
}

function groupByOccurrence(points: RatioPoint[], w: Window) {
  const m = new Map<string, RatioPoint[]>();
  for (const p of points) {
    const k = occurrenceKey(p, w);
    if (!k) continue;
    let arr = m.get(k);
    if (!arr) m.set(k, (arr = []));
    arr.push(p);
  }
  return m;
}

/**
 * Проверка пары окон на реальных данных: для каждого дня, когда есть наблюдения в окне покупки,
 * берётся БЛИЖАЙШЕЕ СЛЕДУЮЩЕЕ вхождение окна продажи (в тот же или следующий день).
 * Сравниваются цены внутри одного цикла, поэтому общий тренд не искажает результат.
 */
export function backtestPair(
  buySeries: RatioPoint[],
  sellSeries: RatioPoint[],
  buy: Window,
  sell: Window,
  feePct: number,
): Backtest {
  const buyOcc = groupByOccurrence(buySeries, buy);
  const sellOcc = groupByOccurrence(sellSeries, sell);
  const dist = forwardHours(buy.start, sell.start); // часов от начала окна покупки до начала окна продажи
  const nextDayShift = buy.start + dist >= 24 ? 1 : 0;
  const fee = 1 - feePct / 100;
  const cycles: CycleResult[] = [];
  for (const [day, bps] of buyOcc) {
    const sk = nextDayShift ? nextDayKey(day) : day;
    const sps = sellOcc.get(sk);
    if (!sps || !sps.length) continue;
    const buyPrice = median(bps.map((p) => p.price))!;
    const sellPrice = median(sps.map((p) => p.price))!;
    const buyTs = bps[0].ts;
    const sellTs = sps[sps.length - 1].ts;
    if (sellTs <= buyTs) continue; // последовательность: продажа строго после покупки
    cycles.push({
      buyDay: day,
      buyTs,
      sellTs,
      buyPrice,
      sellPrice,
      markupPct: ((sellPrice * fee - buyPrice) / buyPrice) * 100,
      buyN: bps.length,
      sellN: sps.length,
    });
  }
  cycles.sort((a, b) => a.buyTs - b.buyTs);
  const mk = cycles.map((c) => c.markupPct);
  return {
    cycles,
    n: cycles.length,
    medianPct: median(mk),
    meanPct: mean(mk),
    q25Pct: quantile(mk, 0.25),
    q75Pct: quantile(mk, 0.75),
    winRate: cycles.length ? cycles.filter((c) => c.markupPct > 0).length / cycles.length : null,
    medianHoldH: median(cycles.map((c) => (c.sellTs - c.buyTs) / HOUR)),
  };
}

export interface PairCandidate {
  buy: Window;
  sell: Window;
  /** Ожидаемая чистая наценка по усреднённому детрендированному профилю, %. */
  profilePct: number;
  /** Время удержания между центрами окон, ч. */
  holdH: number;
  buyRatio: number;
  sellRatio: number;
  backtest?: Backtest;
  /** Итоговая оценка: медиана × доля успешных циклов × n/(n+2). */
  score?: number;
}

/** Медианы отношений по каждому часу (детрендированный часовой профиль). */
export function hourlyRatioLists(points: RatioPoint[]): { ratios: number[][]; days: Set<string>[] } {
  const ratios: number[][] = Array.from({ length: 24 }, () => []);
  const days: Set<string>[] = Array.from({ length: 24 }, () => new Set());
  for (const p of points) {
    if (p.ratio == null) continue;
    ratios[p.hour].push(p.ratio);
    days[p.hour].add(p.day);
  }
  return { ratios, days };
}

/**
 * Перебор всех пар окон (1..maxLen ч) по кругу 24 ч, включая переход через полночь.
 * Окно продажи должно идти ПОСЛЕ окна покупки и не перекрываться с ним.
 */
export function enumeratePairs(points: RatioPoint[], maxLen: number, feePct: number, minWindowDays = 2): PairCandidate[] {
  const { ratios, days } = hourlyRatioLists(points);
  const winStats = new Map<string, { r: number; days: number }>();
  const getWin = (w: Window) => {
    const key = w.start + ':' + w.len;
    let s = winStats.get(key);
    if (s === undefined) {
      const xs: number[] = [];
      const ds = new Set<string>();
      for (const h of windowHours(w)) {
        xs.push(...ratios[h]);
        days[h].forEach((d) => ds.add(d));
      }
      const r = median(xs);
      s = r == null ? { r: NaN, days: 0 } : { r, days: ds.size };
      winStats.set(key, s);
    }
    return s;
  };
  const fee = 1 - feePct / 100;
  const out: PairCandidate[] = [];
  for (let bl = 1; bl <= maxLen; bl++) {
    for (let bs = 0; bs < 24; bs++) {
      const B = { start: bs, len: bl };
      const bw = getWin(B);
      if (!(bw.days >= minWindowDays)) continue;
      for (let sl = 1; sl <= maxLen; sl++) {
        for (let gap = bl; gap + sl <= 24; gap++) {
          const S = { start: (bs + gap) % 24, len: sl };
          const sw = getWin(S);
          if (!(sw.days >= minWindowDays)) continue;
          const holdH = gap + sl / 2 - bl / 2;
          out.push({
            buy: B,
            sell: S,
            buyRatio: bw.r,
            sellRatio: sw.r,
            profilePct: ((sw.r * fee - bw.r) / bw.r) * 100,
            holdH,
          });
        }
      }
    }
  }
  return out;
}

export interface BestPairResult {
  best: PairCandidate | null;
  /** Лучшие альтернативы (уже проверенные на циклах). */
  alternatives: PairCandidate[];
  evaluated: number;
  totalPairs: number;
}

/**
 * Выбор лучшей пары окон: сначала отбор по профилю, затем проверка на реальных циклах.
 * Оценка = медиана чистой наценки × доля успешных циклов × n/(n+2):
 * последний множитель штрафует выводы по малому числу циклов (защита от подгонки).
 */
export function findBestPair(
  buySeries: RatioPoint[],
  sellSeries: RatioPoint[],
  opts: { maxLen: number; feePct: number; minCycles: number; topK?: number },
): BestPairResult {
  const pairs = enumeratePairs(buySeries, opts.maxLen, opts.feePct).filter((p) => Number.isFinite(p.profilePct));
  // если продажа оценивается по другой серии (скупка), профиль окна продажи пересчитывается в backtest
  pairs.sort((a, b) => b.profilePct - a.profilePct);
  const topK = opts.topK ?? 60;
  const candidates = pairs.slice(0, topK);
  for (const c of candidates) {
    c.backtest = backtestPair(buySeries, sellSeries, c.buy, c.sell, opts.feePct);
    const bt = c.backtest;
    c.score = bt.n && bt.medianPct != null && bt.winRate != null ? bt.medianPct * bt.winRate * (bt.n / (bt.n + 2)) : -Infinity;
  }
  const ranked = candidates
    .filter((c) => c.backtest && c.backtest.n > 0)
    .sort((a, b) => {
      const qa = a.backtest!.n >= opts.minCycles ? 1 : 0;
      const qb = b.backtest!.n >= opts.minCycles ? 1 : 0;
      if (qa !== qb) return qb - qa;
      return (b.score ?? -Infinity) - (a.score ?? -Infinity) || b.backtest!.n - a.backtest!.n;
    });
  // убираем почти дубликаты (те же стартовые часы) из альтернатив
  const seen = new Set<string>();
  const uniq: PairCandidate[] = [];
  for (const c of ranked) {
    const k = c.buy.start + '>' + c.sell.start;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(c);
  }
  return {
    best: uniq[0] ?? (candidates[0] ? { ...candidates[0] } : null),
    alternatives: uniq.slice(1, 6),
    evaluated: candidates.length,
    totalPairs: pairs.length,
  };
}

// ───────────────────────── Повторяемость формы суток ─────────────────────────

/**
 * Средняя корреляция формы каждого дня с профилем остальных дней (leave-one-out).
 * 1 — форма повторяется идеально, 0 — связи нет, <0 — противоположная.
 */
export function dailyShapeRepeatability(points: RatioPoint[], minHours = 4): { value: number | null; daysUsed: number } {
  const byDay = new Map<string, Map<number, number[]>>();
  for (const p of points) {
    if (p.ratio == null) continue;
    let d = byDay.get(p.day);
    if (!d) byDay.set(p.day, (d = new Map()));
    let arr = d.get(p.hour);
    if (!arr) d.set(p.hour, (arr = []));
    arr.push(p.ratio);
  }
  const dayKeys = [...byDay.keys()].filter((k) => byDay.get(k)!.size >= minHours);
  if (dayKeys.length < 3) return { value: null, daysUsed: dayKeys.length };
  const cors: number[] = [];
  for (const k of dayKeys) {
    const others: number[][] = Array.from({ length: 24 }, () => []);
    for (const k2 of byDay.keys()) {
      if (k2 === k) continue;
      for (const [h, xs] of byDay.get(k2)!) others[h].push(...xs);
    }
    const a: number[] = [];
    const b: number[] = [];
    for (const [h, xs] of byDay.get(k)!) {
      const om = median(others[h]);
      if (om == null) continue;
      a.push(median(xs)!);
      b.push(om);
    }
    const c = pearson(a, b, minHours);
    if (c != null) cors.push(c);
  }
  return { value: mean(cors), daysUsed: cors.length };
}

/** Типичная суточная амплитуда: медиана по дням (max−min)/min, %, для дней с ≥3 наблюдениями. */
export function typicalDailyAmplitude(points: RatioPoint[]): number | null {
  const by = new Map<string, number[]>();
  for (const p of points) {
    let a = by.get(p.day);
    if (!a) by.set(p.day, (a = []));
    a.push(p.price);
  }
  const amps: number[] = [];
  for (const xs of by.values()) {
    if (xs.length < 3) continue;
    const lo = min(xs)!;
    amps.push(((max(xs)! - lo) / lo) * 100);
  }
  return median(amps);
}

/** Точки для наложения отдельных дней: x = локальный час (float). */
export function dayOverlay(points: PricePoint[], tz: string, dayKeys: string[], keyOf: (ts: number) => string) {
  const set = new Set(dayKeys);
  const out: Record<string, { x: number; price: number }[]> = {};
  for (const p of points) {
    const k = keyOf(p.ts);
    if (!set.has(k)) continue;
    (out[k] ||= []).push({ x: zonedHourFloat(p.ts, tz), price: p.price });
  }
  return out;
}
