import type { AppData, Item, Observation } from '../domain/types';
import { analyzeItem, type ItemAnalysis } from './itemAnalysis';
import { computeLiquidity, computePortfolio, type Liquidity, type PortfolioResult } from './portfolio';
import { analysisScope, filterObservations, type ScopeInfo } from './series';
import { computeSignal, type SignalResult } from './signals';

export interface CapitalUse {
  /** Цена входа для расчёта: текущая цена (если актуальна и не выше макс. закупки) или типичная цена окна покупки. */
  entryPrice: number | null;
  /** Максимум единиц по капиталу и наблюдаемому объёму. */
  units: number | null;
  limitedBy: 'capital' | 'market' | 'no-capital' | null;
  deployable: number | null;
  profitPerCycle: number | null;
  /** Эффективность использования капитала: чистая наценка за час удержания, %/ч. */
  pctPerHour: number | null;
}

export interface MarketRow {
  item: Item;
  a: ItemAnalysis;
  sig: SignalResult;
  holdingQty: number;
  cap: CapitalUse;
  liq: Liquidity;
}

export interface MarketSnapshot {
  rows: MarketRow[];
  scope: ScopeInfo;
  portfolio: PortfolioResult;
}

export function groupObservations(obs: Observation[]): Map<string, Observation[]> {
  const m = new Map<string, Observation[]>();
  for (const o of obs) {
    let a = m.get(o.itemId);
    if (!a) m.set(o.itemId, (a = []));
    a.push(o);
  }
  return m;
}

export function capitalUse(a: ItemAnalysis, sig: SignalResult, capital: number, feePct: number): CapitalUse {
  const empty: CapitalUse = { entryPrice: null, units: null, limitedBy: null, deployable: null, profitPerCycle: null, pctPerHour: null };
  if (!a.typicalBuy || !a.targetSell || !a.best) return empty;
  const entry = sig.price != null && a.maxBuy != null && sig.price <= a.maxBuy ? sig.price : a.typicalBuy;
  const netPct = a.medianMarkupPct;
  const pctPerHour = netPct != null && a.holdH && a.holdH > 0 ? netPct / a.holdH : null;
  if (!(capital > 0)) return { ...empty, entryPrice: entry, limitedBy: 'no-capital', pctPerHour };
  let units = Math.floor(capital / entry);
  let limitedBy: CapitalUse['limitedBy'] = 'capital';
  const avail = sig.price != null ? a.lastAsk?.qty ?? null : null;
  if (avail != null && avail < units) {
    units = avail;
    limitedBy = 'market';
  }
  const deployable = units * entry;
  const profitPerCycle = units * (a.targetSell * (1 - feePct / 100) - entry);
  return { entryPrice: entry, units, limitedBy, deployable, profitPerCycle, pctPerHour };
}

export function buildMarket(data: AppData, now: number, opts: { periodDays?: number | null; includeInactive?: boolean } = {}): MarketSnapshot {
  const s = data.settings;
  const scope = analysisScope(s, data.events, now, opts.periodDays);
  const obs = filterObservations(data.observations, s.demoMode, scope.from);
  const trades = data.trades.filter((t) => s.demoMode || !t.demo);
  const listings = data.listings.filter((l) => s.demoMode || !l.demo);
  const portfolio = computePortfolio(trades);
  const by = groupObservations(obs);
  const rows: MarketRow[] = [];
  for (const item of data.items) {
    if (item.archived) continue;
    if (!item.active && !opts.includeInactive) continue;
    const a = analyzeItem(item.id, by.get(item.id) ?? [], { settings: s, now });
    const pos = portfolio.positions.get(item.id);
    const holdingQty = pos?.qty ?? 0;
    const sig = computeSignal(a, s, now, holdingQty);
    rows.push({
      item,
      a,
      sig,
      holdingQty,
      cap: capitalUse(a, sig, s.capital, s.salesFeePct),
      liq: computeLiquidity(item.id, listings, trades, pos),
    });
  }
  return { rows, scope, portfolio };
}
