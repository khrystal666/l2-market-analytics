import type { Settings } from '../domain/types';
import { fmtPct, fmtPrice } from '../lib/price';
import { fmtDuration, fmtHourWindow, zonedHourFloat } from '../lib/time';
import { hoursUntilWindow, inWindow } from './cycle';
import type { ItemAnalysis } from './itemAnalysis';

export type Signal = 'STRONG_BUY' | 'BUY' | 'HOLD' | 'SELL' | 'STRONG_SELL' | 'WAIT' | 'NO_DATA';

export const SIGNAL_LABEL: Record<Signal, string> = {
  STRONG_BUY: 'STRONG BUY',
  BUY: 'BUY',
  HOLD: 'HOLD',
  SELL: 'SELL',
  STRONG_SELL: 'STRONG SELL',
  WAIT: 'WAIT',
  NO_DATA: 'NO DATA',
};

export const SIGNAL_ORDER: Record<Signal, number> = {
  STRONG_BUY: 0,
  BUY: 1,
  STRONG_SELL: 2,
  SELL: 3,
  HOLD: 4,
  WAIT: 5,
  NO_DATA: 6,
};

export interface SignalResult {
  signal: Signal;
  reasons: string[];
  /** Текущая цена (только если наблюдение актуально). */
  price: number | null;
  inBuyWindow: boolean;
  inSellWindow: boolean;
  hoursToBuy: number | null;
  hoursToSell: number | null;
  /** Ожидаемая чистая наценка при покупке по текущей цене и продаже по цели, %. */
  markupFromNowPct: number | null;
  /** Отклонение текущей цены от исторической медианы, %. */
  deviationFromMedianPct: number | null;
}

export function computeSignal(a: ItemAnalysis, settings: Settings, now: number, holdingQty = 0): SignalResult {
  const t = settings.thresholds;
  const fee = 1 - settings.salesFeePct / 100;
  const hf = zonedHourFloat(now, settings.timezone);
  const res: SignalResult = {
    signal: 'NO_DATA',
    reasons: [],
    price: null,
    inBuyWindow: false,
    inSellWindow: false,
    hoursToBuy: null,
    hoursToSell: null,
    markupFromNowPct: null,
    deviationFromMedianPct: null,
  };
  if (a.best) {
    res.inBuyWindow = inWindow(hf, a.best.buy);
    res.inSellWindow = inWindow(hf, a.best.sell);
    res.hoursToBuy = hoursUntilWindow(hf, a.best.buy);
    res.hoursToSell = hoursUntilWindow(hf, a.best.sell);
  }
  if (!a.lastAsk) {
    res.reasons.push('Нет ни одной зафиксированной цены продажи.');
    return res;
  }
  const askAgeH = (now - a.lastAsk.ts) / 3_600_000;
  if (askAgeH > settings.staleHours) {
    res.reasons.push(`Последняя цена ${fmtPrice(a.lastAsk.price)} зафиксирована ${fmtDuration(askAgeH)} назад — устарела (порог ${settings.staleHours} ч).`);
    return res;
  }
  const p = a.lastAsk.price;
  res.price = p;
  if (a.ask.median) res.deviationFromMedianPct = ((p - a.ask.median) / a.ask.median) * 100;
  if (!a.sufficient || !a.best || !a.typicalBuy || !a.targetSell || !a.maxBuy) {
    res.reasons.push(`Недостаточно статистики: ${a.insufficient.join('; ') || 'не найден торговый цикл'}.`);
    return res;
  }
  if (a.medianMarkupPct == null || a.medianMarkupPct <= 0) {
    res.signal = holdingQty > 0 ? 'HOLD' : 'WAIT';
    res.reasons.push(
      `Устойчивого прибыльного суточного цикла не обнаружено: медианная чистая наценка лучшей пары окон ${fmtPct(a.medianMarkupPct)}.`,
    );
    return res;
  }
  const typicalBuy = a.typicalBuy;
  const target = a.targetSell;
  const markupNow = ((target * fee - p) / p) * 100;
  res.markupFromNowPct = markupNow;
  const bw = fmtHourWindow(a.best.buy.start, a.best.buy.len);
  const sw = fmtHourWindow(a.best.sell.start, a.best.sell.len);
  const lowVolume = settings.minVolume > 0 && a.lastAsk.qty != null && a.lastAsk.qty < settings.minVolume;
  const bid = a.lastBid && (now - a.lastBid.ts) / 3_600_000 <= settings.staleHours ? a.lastBid.price : null;

  // ── Покупка ──
  if (p <= typicalBuy * (1 - t.strongBuyPct / 100) && markupNow >= t.minMarkupPct) {
    res.signal = lowVolume ? 'BUY' : 'STRONG_BUY';
    res.reasons.push(
      `Цена ${fmtPrice(p)} на ${fmtPct(((typicalBuy - p) / typicalBuy) * 100, 1, false)} ниже типичной цены окна покупки ${fmtPrice(typicalBuy)} (порог ${t.strongBuyPct}%).`,
      `Ожидаемая чистая наценка до цели ${fmtPrice(target)}: ${fmtPct(markupNow)}.`,
    );
    if (lowVolume) res.reasons.push(`Объём по этой цене (${a.lastAsk.qty} шт.) ниже минимального (${settings.minVolume}) — сигнал ослаблен.`);
    return res;
  }
  if (p <= a.maxBuy && p <= typicalBuy * (1 + t.buyTolerancePct / 100)) {
    res.signal = 'BUY';
    res.reasons.push(
      `Цена ${fmtPrice(p)} в диапазоне закупки: не выше типичной цены окна покупки ${fmtPrice(typicalBuy)} (+${t.buyTolerancePct}%) и не выше макс. цены закупки ${fmtPrice(a.maxBuy)}.`,
      `Ожидаемая чистая наценка при продаже в окне ${sw}: ${fmtPct(markupNow)}.`,
    );
    if (!res.inBuyWindow) res.reasons.push(`Сейчас не окно покупки (${bw}), но цена уже выгодная.`);
    return res;
  }
  // ── Продажа ──
  const sellRef = Math.max(p, bid ?? 0);
  if (sellRef >= target * (1 + t.strongSellPct / 100)) {
    res.signal = 'STRONG_SELL';
    res.reasons.push(
      `Цена ${fmtPrice(sellRef)}${bid && bid >= p ? ' (скупка)' : ''} на ${fmtPct(((sellRef - target) / target) * 100, 1, false)} выше целевой цены продажи ${fmtPrice(target)} (порог ${t.strongSellPct}%).`,
    );
    if (holdingQty > 0) res.reasons.push(`У вас в запасе ${holdingQty} шт.`);
    return res;
  }
  if (sellRef >= target * (1 - t.sellTolerancePct / 100)) {
    res.signal = 'SELL';
    res.reasons.push(`Цена ${fmtPrice(sellRef)} достигла целевого диапазона продажи (${fmtPrice(target)} −${t.sellTolerancePct}%).`);
    if (bid != null && bid < target * 0.97) res.reasons.push(`Лучшая скупка ${fmtPrice(bid)} ниже цели — мгновенная продажа даст меньше; выгоднее выставить лот.`);
    if (holdingQty > 0) res.reasons.push(`У вас в запасе ${holdingQty} шт.`);
    return res;
  }
  if (holdingQty > 0) {
    res.signal = 'HOLD';
    res.reasons.push(
      `В запасе ${holdingQty} шт. Цена ${fmtPrice(p)} ниже цели ${fmtPrice(target)}.` +
        (res.hoursToSell ? ` До окна продажи ${sw}: ${fmtDuration(res.hoursToSell)}.` : ` Сейчас окно продажи ${sw}.`),
    );
    return res;
  }
  res.signal = 'WAIT';
  res.reasons.push(`Цена ${fmtPrice(p)} выше макс. цены закупки ${fmtPrice(a.maxBuy)} и ниже цели продажи ${fmtPrice(target)}.`);
  if (res.inBuyWindow) res.reasons.push(`Сейчас окно покупки (${bw}), но цена выше типичной (${fmtPrice(typicalBuy)}).`);
  else if (res.hoursToBuy != null) res.reasons.push(`Следующее окно покупки ${bw} через ${fmtDuration(res.hoursToBuy)}.`);
  return res;
}
