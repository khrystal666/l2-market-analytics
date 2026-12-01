import type { MarketRow } from '../analytics/market';
import { fmtCompact, fmtPrice } from '../lib/price';
import { fmtAge, fmtDuration, fmtHourWindow } from '../lib/time';
import { mean } from '../analytics/stats';
import { Badge, cx } from './ui';

/** Средняя цена днём (08–20) и ночью (20–08) по локальному времени. */
export function dayNight(row: MarketRow) {
  const day: number[] = [];
  const night: number[] = [];
  for (const p of row.a.askRatios) (p.hour >= 8 && p.hour < 20 ? day : night).push(p.price);
  return { day: mean(day), night: mean(night) };
}

export function LastPrice({ row, now, compact }: { row: MarketRow; now: number; compact?: boolean }) {
  const la = row.a.lastAsk;
  if (!la) return <span className="text-muted">—</span>;
  const stale = row.sig.price == null;
  return (
    <span className={cx('num', stale && 'text-muted')} title={stale ? 'Наблюдение устарело — это не текущая рыночная цена' : undefined}>
      {compact ? fmtCompact(la.price) : fmtPrice(la.price)}
      {stale && (
        <span className="ml-1 align-middle">
          <Badge tone="warn">устар. {fmtAge(now - la.ts)}</Badge>
        </span>
      )}
    </span>
  );
}

export function WindowCell({ w, hoursTo, kind }: { w: { start: number; len: number } | undefined | null; hoursTo: number | null; kind: 'buy' | 'sell' }) {
  if (!w) return <span className="text-muted">—</span>;
  return (
    <span className="whitespace-nowrap">
      <span className={cx('num font-medium', kind === 'buy' ? 'text-up' : 'text-down')}>{fmtHourWindow(w.start, w.len)}</span>
      {hoursTo != null && <span className="ml-1 text-2xs text-muted">{hoursTo === 0 ? 'сейчас' : `через ${fmtDuration(hoursTo)}`}</span>}
    </span>
  );
}

export function LiquidityText({ row }: { row: MarketRow }) {
  const l = row.liq;
  if (!l.known) return <span className="text-muted" title="Недостаточно ваших фактических сделок/проданных лотов">неизвестна</span>;
  return (
    <span className="num" title={`Продано лотов: ${l.soldListings}, снято: ${l.cancelledListings}, сделок продажи: ${l.sellTrades}`}>
      {l.medianTimeToSellH != null ? `продажа ~${fmtDuration(l.medianTimeToSellH)}` : l.tradeHoldH != null ? `оборот ~${fmtDuration(l.tradeHoldH)}` : `${l.sellTrades} продаж`}
    </span>
  );
}
