// Общие элементы интерфейса учёта циклов.

import type { ReactNode } from 'react';
import { fmtAmount, fmtDecimal, parseField } from './format';
import { ASSET_UNIT, OP_FROM, feeOf, type Asset, type Ledger, type Op, type OpType } from './ledger';
import { loadRoutes } from './routeLog';
import type { Inputs } from './storage';
import { cx } from './ui';

/** Родительный падеж: «баланс MEM», «баланс адены». */
export const ASSET_NAME: Record<Asset, string> = { mem: 'MEM', col: 'CoL', aden: 'адены' };

/** Цвет-метка актива (точка рядом с текстом; сам текст — обычного цвета). */
export const ASSET_COLOR: Record<Asset, string> = { mem: 'var(--s1)', col: 'var(--s4)', aden: 'var(--s3)' };

/** Количество с единицей: «200 MEM», «800 CoL», «3 560 000 аден». */
export function amt(asset: Asset, v: number | null | undefined, opts: { plus?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${fmtAmount(asset, v, opts)}\u00A0${ASSET_UNIT[asset]}`;
}

/** То же, что amt, но единица может перенестись на новую строку (для узких плиток). */
export function amtW(asset: Asset, v: number | null | undefined, opts: { plus?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${fmtAmount(asset, v, opts)} ${ASSET_UNIT[asset]}`;
}

export function AssetDot({ asset, className }: { asset: Asset; className?: string }) {
  return <span className={cx('inline-block h-2 w-2 shrink-0 rounded-full', className)} style={{ background: ASSET_COLOR[asset] }} aria-hidden />;
}

/** Цепочка «MEM → CoL» с цветными метками активов. */
export function Pair({ from, to, className }: { from: Asset; to: Asset; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap', className)}>
      <AssetDot asset={from} />
      {from === 'aden' ? 'Адена' : ASSET_UNIT[from]}
      <span className="text-muted">→</span>
      <AssetDot asset={to} />
      {to === 'aden' ? 'Адена' : ASSET_UNIT[to]}
    </span>
  );
}

/** Значение со знаком и цветом: зелёный — рост, красный — снижение. */
export function Delta({ asset, v, className, bare }: { asset: Asset; v: number; className?: string; /** без единицы — когда она уже указана в строке */ bare?: boolean }) {
  const eps = asset === 'col' ? 1e-6 : 0.5;
  return <span className={cx('num', v > eps ? 'text-up' : v < -eps ? 'text-down' : 'text-muted', className)}>{bare ? fmtAmount(asset, v, { plus: true }) : amt(asset, v, { plus: true })}</span>;
}

/** Последняя по времени операция данного типа. */
export function lastOp(l: Ledger, type: OpType, exceptId?: string): Op | null {
  let best: Op | null = null;
  for (const o of l.ops) if (o.type === type && o.id !== exceptId && (!best || o.ts >= best.ts)) best = o;
  return best;
}

/**
 * Значения по умолчанию для новой операции: цена — из последней такой же сделки
 * (а пока сделок не было — из калькулятора; цена прямой продажи — из анализатора маршрутов),
 * комиссия — из настроек.
 */
export function opDefaults(type: OpType, l: Ledger, calc: Inputs): { price: number | null; feePct: number } {
  const last = lastOp(l, type);
  const raw =
    type === 'sellMem' ? calc.memColPrice : type === 'sellCol' ? calc.colPrice : type === 'buyMem' ? calc.buyPrice : (loadRoutes()?.fields.direct ?? '');
  const fromCalc = parseField(raw);
  const okFallback = fromCalc != null && fromCalc > 0 && (type !== 'sellMemAden' || Number.isInteger(fromCalc));
  const price = last ? last.price : okFallback ? fromCalc : null;
  return { price, feePct: feeOf(type, l.settings) };
}

export const opFrom = (t: OpType) => OP_FROM[t];

export function Pct({ v }: { v: number }) {
  return <>{fmtDecimal(v, 2)}%</>;
}

/** Плитка показателя. */
export function Tile({ label, children, sub, className, testId }: { label: ReactNode; children: ReactNode; sub?: ReactNode; className?: string; testId?: string }) {
  return (
    <div className={cx('min-w-0 bg-panel px-3 py-2.5', className)}>
      <div className="lbl leading-snug">{label}</div>
      <div className="mt-1 text-[16px] font-semibold leading-tight [overflow-wrap:anywhere]" data-testid={testId}>
        {children}
      </div>
      {sub && <div className="mt-0.5 text-2xs leading-snug text-muted">{sub}</div>}
    </div>
  );
}
