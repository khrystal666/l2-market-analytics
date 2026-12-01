import type { Observation, Settings } from '../domain/types';
import { HOUR, fmtHourWindow } from '../lib/time';
import { fmtPct, fmtPrice } from '../lib/price';
import {
  backtestPair,
  dailyProfile,
  dailyShapeRepeatability,
  findBestPair,
  type Backtest,
  type PairCandidate,
  type ProfileBucket,
  typicalDailyAmplitude,
} from './cycle';
import { change24h, distinctDays, toSeries, trailingLevel, withRatios, type PricePoint, type RatioPoint } from './series';
import { clamp, median, summarize, type Summary } from './stats';

export interface ReliabilityPart {
  key: string;
  label: string;
  /** 0..1 */
  value: number;
  weight: number;
  detail: string;
}

export interface Reliability {
  score: number; // 0..100
  parts: ReliabilityPart[];
}

export interface ItemAnalysis {
  itemId: string;
  obsCount: number;
  askCount: number;
  bidCount: number;
  days: number;
  firstTs: number | null;
  lastTs: number | null;
  lastAsk: PricePoint | null;
  lastBid: PricePoint | null;
  lastObs: Observation | null;
  ageMs: number | null;
  stale: boolean;
  change24hPct: number | null;
  ask: Summary;
  bid: Summary;
  /** Текущий уровень рынка: медиана цены продажи за последние 24 ч. */
  level: number | null;
  bidLevel: number | null;
  askRatios: RatioPoint[];
  bidRatios: RatioPoint[];
  /** Доля наблюдений, для которых удалось детрендировать цену. */
  detrendedShare: number;
  hourly: ProfileBucket[];
  cheapestHours: number[];
  expensiveHours: number[];
  /** Разница между самым дешёвым и самым дорогим часом детрендированного профиля, %. */
  profileSpreadPct: number | null;
  dailyAmplitudePct: number | null;
  repeatability: number | null;
  repeatabilityDays: number;
  best: PairCandidate | null;
  alternatives: PairCandidate[];
  /** Продажа в существующую скупку в те же окна (если есть данные скупки). */
  bidBacktest: Backtest | null;
  typicalBuy: number | null;
  targetSell: number | null;
  targetSellBid: number | null;
  maxBuy: number | null;
  /** Медианная чистая наценка по реальным циклам (между выставленными ценами), %. */
  medianMarkupPct: number | null;
  meanMarkupPct: number | null;
  holdH: number | null;
  /** Стабильность: доля прибыльных циклов, 0..100. */
  stability: number | null;
  reliability: Reliability;
  sufficient: boolean;
  insufficient: string[];
  /** Медианный объём по минимальной цене продажи. */
  typicalAskQty: number | null;
  hypothesis: Backtest | null;
  explanation: string[];
}

export interface AnalyzeOptions {
  settings: Settings;
  now: number;
}

const EMPTY_SUMMARY = summarize([]);

export function analyzeItem(itemId: string, obs: Observation[], { settings, now }: AnalyzeOptions): ItemAnalysis {
  const tz = settings.timezone;
  const fee = settings.salesFeePct;
  const sorted = [...obs].sort((a, b) => a.ts - b.ts);
  const askS = toSeries(sorted, 'sellMin');
  const bidS = toSeries(sorted, 'buyMax');
  const askR = withRatios(askS, tz);
  const bidR = withRatios(bidS, tz);
  const lastObs = sorted[sorted.length - 1] ?? null;
  const lastTs = lastObs?.ts ?? null;
  const ageMs = lastTs != null ? now - lastTs : null;
  const stale = ageMs == null || ageMs > settings.staleHours * HOUR;
  const days = distinctDays(sorted, tz);

  const hourly = dailyProfile(askR, 1);
  const withR = hourly.filter((b) => b.ratioMedian != null && b.ratioN >= 2);
  const byRatio = [...withR].sort((a, b) => a.ratioMedian! - b.ratioMedian!);
  const cheapestHours = byRatio.slice(0, 3).map((b) => b.start);
  const expensiveHours = byRatio.slice(-3).reverse().map((b) => b.start);
  const profileSpreadPct =
    byRatio.length >= 2 ? ((byRatio[byRatio.length - 1].ratioMedian! - byRatio[0].ratioMedian!) / byRatio[0].ratioMedian!) * 100 : null;

  const bp = findBestPair(askR, askR, {
    maxLen: clamp(settings.maxWindowHours, 1, 4),
    feePct: fee,
    minCycles: settings.minCycles,
  });
  const best = bp.best && bp.best.backtest && bp.best.backtest.n > 0 ? bp.best : null;
  const bidBacktest = best && bidR.length ? backtestPair(askR, bidR, best.buy, best.sell, fee) : null;

  const lastAsk = askS[askS.length - 1] ?? null;
  const lastBid = bidS[bidS.length - 1] ?? null;
  const level = lastAsk ? trailingLevel(askS, lastAsk.ts) : null;
  const bidLevel = lastBid ? trailingLevel(bidS, lastBid.ts) : null;

  let typicalBuy: number | null = null;
  let targetSell: number | null = null;
  let targetSellBid: number | null = null;
  let maxBuy: number | null = null;
  if (best && level) {
    typicalBuy = level * best.buyRatio;
    targetSell = level * best.sellRatio;
    maxBuy = (targetSell * (1 - fee / 100)) / (1 + settings.thresholds.minMarkupPct / 100);
    if (bidLevel && bidR.length) {
      const sellHours = new Set(Array.from({ length: best.sell.len }, (_, i) => (best.sell.start + i) % 24));
      const r = median(bidR.filter((p) => p.ratio != null && sellHours.has(p.hour)).map((p) => p.ratio!));
      if (r != null) targetSellBid = bidLevel * r;
    }
  }

  const rep = dailyShapeRepeatability(askR);
  const bt = best?.backtest ?? null;
  const stability = bt && bt.winRate != null ? bt.winRate * 100 : null;

  const reliability = computeReliability({
    obs: askS.length,
    days,
    cycles: bt?.n ?? 0,
    winRate: bt?.winRate ?? null,
    iqr: bt && bt.q25Pct != null && bt.q75Pct != null ? bt.q75Pct - bt.q25Pct : null,
    medianPct: bt?.medianPct ?? null,
    ageH: ageMs != null ? ageMs / HOUR : null,
    settings,
  });

  const insufficient: string[] = [];
  if (askS.length < settings.minObservations) insufficient.push(`наблюдений ${askS.length} из ${settings.minObservations}`);
  if (days < settings.minDays) insufficient.push(`дней наблюдения ${days} из ${settings.minDays}`);
  if (!bt || bt.n < settings.minCycles) insufficient.push(`полных циклов ${bt?.n ?? 0} из ${settings.minCycles}`);

  const h = settings.hypothesis;
  const hypothesis =
    askR.length > 0
      ? backtestPair(askR, askR, { start: h.buyHour, len: 1 }, { start: h.sellFrom, len: Math.max(1, ((h.sellTo - h.sellFrom + 24) % 24) + 1) }, fee)
      : null;

  const qtys = askS.map((p) => p.qty).filter((q): q is number => q != null);

  const a: ItemAnalysis = {
    itemId,
    obsCount: sorted.length,
    askCount: askS.length,
    bidCount: bidS.length,
    days,
    firstTs: sorted[0]?.ts ?? null,
    lastTs,
    lastAsk,
    lastBid,
    lastObs,
    ageMs,
    stale,
    change24hPct: change24h(askS),
    ask: askS.length ? summarize(askS.map((p) => p.price)) : EMPTY_SUMMARY,
    bid: bidS.length ? summarize(bidS.map((p) => p.price)) : EMPTY_SUMMARY,
    level,
    bidLevel,
    askRatios: askR,
    bidRatios: bidR,
    detrendedShare: askR.length ? askR.filter((p) => p.ratio != null).length / askR.length : 0,
    hourly,
    cheapestHours,
    expensiveHours,
    profileSpreadPct,
    dailyAmplitudePct: typicalDailyAmplitude(askR),
    repeatability: rep.value,
    repeatabilityDays: rep.daysUsed,
    best,
    alternatives: bp.alternatives,
    bidBacktest,
    typicalBuy,
    targetSell,
    targetSellBid,
    maxBuy,
    medianMarkupPct: bt?.medianPct ?? null,
    meanMarkupPct: bt?.meanPct ?? null,
    holdH: bt?.medianHoldH ?? best?.holdH ?? null,
    stability,
    reliability,
    sufficient: insufficient.length === 0,
    insufficient,
    typicalAskQty: median(qtys),
    hypothesis,
    explanation: [],
  };
  a.explanation = explain(a, settings, bp.evaluated, bp.totalPairs);
  return a;
}

export function computeReliability(x: {
  obs: number;
  days: number;
  cycles: number;
  winRate: number | null;
  iqr: number | null;
  medianPct: number | null;
  ageH: number | null;
  settings: Settings;
}): Reliability {
  const s = x.settings;
  const obsTarget = Math.max(1, s.minObservations * 4);
  const parts: ReliabilityPart[] = [
    {
      key: 'obs',
      label: 'Количество наблюдений',
      value: clamp(x.obs / obsTarget, 0, 1),
      weight: 15,
      detail: `${x.obs} из ${obsTarget} для максимума`,
    },
    {
      key: 'days',
      label: 'Количество дней',
      value: clamp(x.days / 14, 0, 1),
      weight: 20,
      detail: `${x.days} из 14 дней для максимума`,
    },
    {
      key: 'cycles',
      label: 'Проверенные торговые циклы',
      value: clamp(x.cycles / Math.max(1, s.minCycles * 3), 0, 1),
      weight: 15,
      detail: `${x.cycles} из ${Math.max(1, s.minCycles * 3)} циклов для максимума`,
    },
    {
      key: 'repeat',
      label: 'Повторяемость цикла',
      value: x.winRate ?? 0,
      weight: 20,
      detail: x.winRate != null ? `${Math.round(x.winRate * 100)}% циклов дали прибыль после комиссии` : 'нет циклов',
    },
    {
      key: 'spread',
      label: 'Стабильность разницы цен',
      value: x.iqr != null && x.medianPct != null && x.medianPct > 0 ? clamp(1 - x.iqr / (2 * x.medianPct), 0, 1) : 0,
      weight: 15,
      detail:
        x.iqr != null && x.medianPct != null
          ? `межквартильный разброс наценки ${x.iqr.toFixed(1)} п.п. при медиане ${x.medianPct.toFixed(1)}%`
          : 'нет данных',
    },
    {
      key: 'fresh',
      label: 'Актуальность данных',
      value: x.ageH == null ? 0 : x.ageH <= s.staleHours ? 1 : clamp(1 - (x.ageH - s.staleHours) / (7 * s.staleHours), 0, 1),
      weight: 15,
      detail: x.ageH == null ? 'нет данных' : `последнее наблюдение ${x.ageH.toFixed(1)} ч назад (порог ${s.staleHours} ч)`,
    },
  ];
  const score = Math.round(parts.reduce((s2, p) => s2 + p.value * p.weight, 0));
  return { score, parts };
}

function explain(a: ItemAnalysis, s: Settings, evaluated: number, total: number): string[] {
  const out: string[] = [];
  out.push(
    `Проанализировано ${a.askCount} цен продажи за ${a.days} дн. ` +
      `Детрендировано ${Math.round(a.detrendedShare * 100)}% наблюдений: каждая цена сравнивается с медианой рынка в окне ±12 ч, ` +
      `поэтому общий рост или падение цены не принимается за суточный цикл.`,
  );
  if (a.cheapestHours.length) {
    out.push(
      `Самые дешёвые часы (по медиане относительной цены): ${a.cheapestHours.map((h) => String(h).padStart(2, '0') + ':00').join(', ')}; ` +
        `самые дорогие: ${a.expensiveHours.map((h) => String(h).padStart(2, '0') + ':00').join(', ')} (${s.timezone}).`,
    );
  }
  if (a.best) {
    const b = a.best;
    const bt = b.backtest!;
    out.push(
      `Перебрано ${total} пар окон покупки/продажи (1–${s.maxWindowHours} ч, с переходом через полночь); ` +
        `${evaluated} лучших по профилю проверены на реальных циклах. Выбрано: покупка ${fmtHourWindow(b.buy.start, b.buy.len)}, ` +
        `продажа ${fmtHourWindow(b.sell.start, b.sell.len)} (≈${b.holdH.toFixed(0)} ч удержания).`,
    );
    out.push(
      `В ${bt.n} циклах, где были наблюдения в обоих окнах, медианная чистая наценка ${fmtPct(bt.medianPct)} ` +
        `(квартили ${fmtPct(bt.q25Pct)} … ${fmtPct(bt.q75Pct)}), прибыльными после комиссии ${s.salesFeePct}% были ` +
        `${Math.round((bt.winRate ?? 0) * 100)}% циклов. Оценка пары = медиана × доля успешных × n/(n+2) — штраф за малое число циклов.`,
    );
    if (a.typicalBuy && a.targetSell) {
      out.push(
        `Текущий уровень рынка (медиана за 24 ч) ${fmtPrice(a.level)}. Типичная цена в окне покупки ≈ ${fmtPrice(a.typicalBuy)}, ` +
          `в окне продажи ≈ ${fmtPrice(a.targetSell)}. Максимальная разумная цена закупки ${fmtPrice(a.maxBuy)} ` +
          `(даёт ≥ ${s.thresholds.minMarkupPct}% чистыми при продаже по цели).`,
      );
    }
    out.push(
      'Важно: это цены ВЫСТАВЛЕННЫХ предложений. Они не доказывают, что сделки по ним реально проходят. ' +
        (a.bidBacktest && a.bidBacktest.n
          ? `При продаже сразу в скупку медианная наценка была бы ${fmtPct(a.bidBacktest.medianPct)} (${a.bidBacktest.n} циклов).`
          : 'Данных о скупке в окне продажи недостаточно для оценки мгновенной продажи.'),
    );
  } else {
    out.push('Не найдено ни одной пары окон с наблюдениями в обоих окнах одного цикла — рекомендации не формируются.');
  }
  if (!a.sufficient) out.push(`Статистики недостаточно для уверенных сигналов: ${a.insufficient.join('; ')}.`);
  if (a.stale) out.push(`Последнее наблюдение устарело (порог ${s.staleHours} ч) — текущая цена неизвестна.`);
  out.push(`Надёжность ${a.reliability.score}/100 — эвристическая оценка качества статистики, а не вероятность успеха сделки.`);
  return out;
}
