import { Fragment, type ReactNode } from 'react';
import { STATUS_LABEL, type CycleInput, type CycleResult } from './calc';
import { fmtAden, fmtCol, fmtDecimal, fmtPct } from './format';
import { Panel, cx, signTone, tone } from './ui';

const MISSING: { key: keyof CycleInput; label: string }[] = [
  { key: 'buyPrice', label: 'цену покупки MEM' },
  { key: 'memColPrice', label: 'цену MEM в CoL' },
  { key: 'colPrice', label: 'цену CoL' },
];

function missingText(inp: CycleInput, r: CycleResult): string | null {
  if (r.error) return r.error;
  if (Object.keys(r.errors).length) return 'Исправьте поля, отмеченные красным';
  const m = MISSING.filter((x) => inp[x.key] == null).map((x) => x.label);
  if (!m.length) return null;
  return `Введите ${m.join(', ')}`;
}

/** Крупный итог: чистая прибыль и рентабельность. */
export function ResultHero({ inp, r }: { inp: CycleInput; r: CycleResult }) {
  const t = tone(r.status);
  const missing = r.status ? null : missingText(inp, r);
  return (
    <section className={cx('panel overflow-hidden border', t.border, t.bg)} aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-3 py-2">
        <span className={cx('chip h-6 px-2 text-[11px] uppercase ring-1', t.chip)} data-testid="status">
          <span className={cx('h-1.5 w-1.5 rounded-full', t.dot)} />
          {r.status ? STATUS_LABEL[r.status] : 'Нет данных'}
        </span>
        {missing && <span className="text-xs text-muted">{missing}</span>}
      </div>
      <div className="grid gap-x-6 gap-y-3 px-3 py-3 sm:grid-cols-[1.4fr_1fr] sm:py-4">
        <div className="min-w-0">
          <div className="lbl">Чистая прибыль</div>
          <div className={cx('num mt-1 break-words text-[32px] font-semibold leading-none tracking-tight sm:text-[40px]', t.text)} data-testid="profit">
            {fmtAden(r.profit, { plus: true })}
            {r.profit != null && <>{' '}<span className="text-sm font-medium text-muted">аден</span></>}
          </div>
        </div>
        <div className="min-w-0">
          <div className="lbl">Рентабельность</div>
          <div className={cx('num mt-1 text-[32px] font-semibold leading-none tracking-tight sm:text-[40px]', t.text)} data-testid="roi">
            {fmtPct(r.roiPct, { plus: true })}
          </div>
        </div>
      </div>
    </section>
  );
}

function Arrow({ className }: { className?: string }) {
  return (
    <svg width="100%" height="10" viewBox="0 0 100 10" preserveAspectRatio="none" className={className} aria-hidden>
      <line x1="0" y1="5" x2="96" y2="5" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <path d="M90 1 L99 5 L90 9" fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

interface Step {
  label: string;
  value: string;
  unit: string;
  note?: ReactNode;
  accent?: string;
}

/** Наглядная схема цикла: Адена → MEM → CoL → Адена. */
export function CycleFlow({ inp, r }: { inp: CycleInput; r: CycleResult }) {
  const t = tone(r.status);
  const buyFee = !r.errors.buyFeePct ? inp.buyFeePct ?? 0 : 0;
  const sellFee = !r.errors.sellFeePct ? inp.sellFeePct ?? 0 : 0;
  const steps: Step[] = [
    { label: 'Адена', value: fmtAden(r.investment), unit: 'аден', note: 'вложения' },
    { label: 'MEM', value: inp.qty != null && !r.errors.qty ? fmtAden(inp.qty) : '—', unit: 'шт.', note: 'куплено' },
    { label: 'CoL', value: fmtCol(r.colReceived), unit: 'CoL', note: 'получено' },
    {
      label: 'Адена',
      value: fmtAden(r.revenue),
      unit: 'аден',
      note: r.profit != null ? <span className={t.text}>{fmtAden(r.profit, { plus: true })}</span> : 'выручка',
      accent: r.status ? cx(t.border, t.bg) : undefined,
    },
  ];
  const links: { top: string; bottom: string }[] = [
    { top: fmtAden(inp.buyPrice), bottom: buyFee > 0 ? `за 1 MEM · +${fmtDecimal(buyFee, 2)}%` : 'аден за 1 MEM' },
    { top: fmtDecimal(inp.memColPrice, 4), bottom: 'CoL за 1 MEM' },
    { top: fmtAden(inp.colPrice), bottom: sellFee > 0 ? `за 1 CoL · −${fmtDecimal(sellFee, 2)}%` : 'аден за 1 CoL' },
  ];

  return (
    <Panel title="Торговый цикл">
      {/* ПК и планшет: цепочка слева направо */}
      <div className="hidden items-stretch md:grid md:grid-cols-[minmax(0,1fr)_88px_minmax(0,1fr)_88px_minmax(0,1fr)_88px_minmax(0,1fr)]" data-testid="flow">
        {steps.map((s, i) => (
          <Fragment key={i}>
            <div className={cx('min-w-0 rounded-md border border-line bg-panel2/60 px-2.5 py-2', s.accent)}>
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-fg">{s.label}</span>
                <span className="text-2xs text-muted">{i + 1}</span>
              </div>
              <div className="num mt-1 truncate text-[15px] font-semibold" title={`${s.value} ${s.unit}`}>
                {s.value}
                {' '}<span className="text-2xs font-normal text-muted">{s.unit}</span>
              </div>
              <div className="num mt-0.5 truncate text-2xs text-muted">{s.note}</div>
            </div>
            {i < links.length && (
              <div className="flex min-w-0 flex-col items-center justify-center px-1.5 text-muted">
                <span className="num max-w-full truncate text-2xs text-fg">{links[i].top}</span>
                <Arrow className="my-0.5 text-muted" />
                <span className="max-w-full truncate text-center text-[10px] leading-tight">{links[i].bottom}</span>
              </div>
            )}
          </Fragment>
        ))}
      </div>
      {/* Телефон: вертикальная цепочка */}
      <ol className="md:hidden">
        {steps.map((s, i) => (
          <Fragment key={i}>
            <li className={cx('flex items-center justify-between gap-2 rounded-md border border-line bg-panel2/60 px-2.5 py-1.5', s.accent)}>
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide">{s.label}</span>
                <span className="truncate text-2xs text-muted">{s.note}</span>
              </span>
              <span className="num shrink-0 text-[14px] font-semibold">
                {s.value}
                {' '}<span className="text-2xs font-normal text-muted">{s.unit}</span>
              </span>
            </li>
            {i < links.length && (
              <li className="flex items-center gap-2 py-0.5 pl-3 text-2xs text-muted" aria-hidden>
                <span className="text-[13px] leading-none">↓</span>
                <span className="num text-fg">{links[i].top}</span>
                <span>{links[i].bottom}</span>
              </li>
            )}
          </Fragment>
        ))}
      </ol>
    </Panel>
  );
}

function Metric({ label, value, unit, sub, cls, testId }: { label: string; value: string; unit?: string; sub?: ReactNode; cls?: string; testId?: string }) {
  return (
    <div className="panel min-w-0 px-3 py-2">
      <div className="lbl">{label}</div>
      <div className={cx('num mt-1 text-[15px] font-semibold leading-tight min-[380px]:text-[17px]', cls)} data-testid={testId}>
        {value}
        {unit && value !== '—' && <>{' '}<span className="text-2xs font-normal text-muted">{unit}</span></>}
      </div>
      {sub && <div className="mt-0.5 truncate text-2xs text-muted">{sub}</div>}
    </div>
  );
}

/** Основные показатели сделки. */
export function Metrics({ inp, r }: { inp: CycleInput; r: CycleResult }) {
  const qty = inp.qty != null && !r.errors.qty ? `${fmtAden(inp.qty)} MEM` : undefined;
  return (
    <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
      <Metric label="Общие вложения" value={fmtAden(r.investment)} unit="аден" testId="investment" sub={qty && (r.buyFee ? `${qty} + комиссия` : qty)} />
      <Metric label="Получено CoL" value={fmtCol(r.colReceived)} unit="CoL" testId="col" />
      <Metric label="Чистая выручка" value={fmtAden(r.revenue)} unit="аден" testId="revenue" sub={r.sellFee ? 'после комиссии продажи' : r.revenue != null ? 'без комиссии' : undefined} />
      <Metric label="Прибыль с 1 MEM" value={fmtAden(r.profitPerMem, { plus: true })} unit="аден" cls={signTone(r.profitPerMem)} testId="per-mem" />
    </div>
  );
}

/** Строка расчёта: «+ комиссия», «= итог». */
function Line({ op, label, value, cls, strong, testId }: { op?: string; label: ReactNode; value: string; cls?: string; strong?: boolean; testId: string }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-2 py-1', strong && 'border-t border-line/70 font-semibold')}>
      <span className="min-w-0 text-[12.5px]">
        {op && <span className="mr-1 inline-block w-2.5 text-muted">{op}</span>}
        <span className={strong ? '' : 'text-muted'}>{label}</span>
      </span>
      <span className={cx('num shrink-0 text-[13.5px]', cls)}>
        <span data-testid={testId}>{value}</span>
        {value !== '—' && <span className="text-2xs font-normal text-muted"> аден</span>}
      </span>
    </div>
  );
}

/** Комиссии по этапам цикла и прибыль до/после них. Цвет — только у чистой прибыли. */
export function Fees({ inp, r }: { inp: CycleInput; r: CycleResult }) {
  const pct = (v: number | null, err?: string) => (err ? '' : ` · ${fmtDecimal(v ?? 0, 2)}%`);
  return (
    <Panel title="Комиссии и прибыль" actions={<span className="text-2xs text-muted">MEM → CoL без комиссии</span>} bodyClass="grid gap-x-5 gap-y-3 p-3 sm:grid-cols-3">
      <div>
        <div className="lbl mb-0.5">Покупка MEM</div>
        <Line label="Стоимость покупки" value={fmtAden(r.purchaseCost)} testId="f-purchase" />
        <Line op="+" label={`Комиссия${pct(inp.buyFeePct, r.errors.buyFeePct)}`} value={fmtAden(r.buyFee)} testId="f-buy-fee" />
        <Line op="=" label="Общие вложения" value={fmtAden(r.investment)} strong testId="f-investment" />
      </div>
      <div>
        <div className="lbl mb-0.5">Продажа CoL</div>
        <Line label="Валовая выручка" value={fmtAden(r.grossRevenue)} testId="f-gross" />
        <Line op="−" label={`Комиссия${pct(inp.sellFeePct, r.errors.sellFeePct)}`} value={fmtAden(r.sellFee)} testId="f-sell-fee" />
        <Line op="=" label="Чистая выручка" value={fmtAden(r.revenue)} strong testId="f-revenue" />
      </div>
      <div>
        <div className="lbl mb-0.5">Прибыль</div>
        <Line label="До комиссий" value={fmtAden(r.profitBeforeFees, { plus: true })} testId="f-before" />
        <Line op="−" label="Всего комиссий" value={fmtAden(r.totalFees)} testId="f-fees" />
        <Line op="=" label="Чистая прибыль" value={fmtAden(r.profit, { plus: true })} cls={tone(r.status).text} strong testId="f-net" />
      </div>
    </Panel>
  );
}

function Margin({ diff, pct, fmt }: { diff: number | null; pct: number | null; fmt: (v: number) => string }) {
  if (diff == null) return <span className="text-muted">—</span>;
  const cls = signTone(diff);
  if (diff === 0) return <span className={cls}>на пороге</span>;
  return (
    <span className={cls}>
      {diff > 0 ? 'запас ' : 'не хватает '}
      {fmt(Math.abs(diff))}
      {pct != null && <span className="text-muted"> · {fmtDecimal(Math.abs(pct), 2)}%</span>}
    </span>
  );
}

/** Пороги безубыточности с учётом комиссии и запас текущих цен до них. */
export function BreakEven({ inp, r }: { inp: CycleInput; r: CycleResult }) {
  const ok = (k: keyof CycleInput) => inp[k] != null && !r.errors[k];
  const pct = (diff: number | null, cur: number | null) => (diff != null && cur ? (diff / cur) * 100 : null);
  const colDiff = r.breakEvenColPrice != null && ok('colPrice') ? inp.colPrice! - r.breakEvenColPrice : null;
  const memDiff = r.breakEvenMemColPrice != null && ok('memColPrice') ? Math.round((inp.memColPrice! - r.breakEvenMemColPrice) * 1e4) / 1e4 : null;
  const buyDiff = r.breakEvenBuyPrice != null && ok('buyPrice') ? r.breakEvenBuyPrice - inp.buyPrice! : null;
  const rows = [
    {
      label: 'Мин. цена продажи CoL',
      hint: 'ниже — убыток',
      value: fmtAden(r.breakEvenColPrice),
      unit: 'аден',
      margin: <Margin diff={colDiff} pct={pct(colDiff, inp.colPrice)} fmt={(v) => fmtAden(v)} />,
      testId: 'be-col',
    },
    {
      label: 'Мин. цена продажи MEM',
      hint: 'ниже — убыток',
      value: fmtDecimal(r.breakEvenMemColPrice, 2),
      unit: 'CoL',
      margin: <Margin diff={memDiff} pct={pct(memDiff, inp.memColPrice)} fmt={(v) => fmtDecimal(v, 4) + ' CoL'} />,
      testId: 'be-mem',
    },
    {
      label: 'Макс. цена покупки MEM',
      hint: 'выше — убыток',
      value: fmtAden(r.breakEvenBuyPrice),
      unit: 'аден',
      margin: <Margin diff={buyDiff} pct={pct(buyDiff, inp.buyPrice)} fmt={(v) => fmtAden(v)} />,
      testId: 'be-buy',
    },
  ];
  return (
    <Panel title="Безубыточность" actions={<span className="text-2xs text-muted">с учётом обеих комиссий, округлено в безопасную сторону</span>} bodyClass="divide-y divide-line/70">
      {rows.map((x) => (
        <div key={x.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,190px)]">
          <div className="min-w-0">
            <div className="text-[13px] leading-snug">{x.label}</div>
            <div className="text-2xs text-muted">{x.hint}</div>
          </div>
          <div className="num text-right text-[16px] font-semibold" data-testid={x.testId}>
            {x.value}
            {x.value !== '—' && <>{' '}<span className="text-2xs font-normal text-muted">{x.unit}</span></>}
          </div>
          <div className="num col-span-2 text-right text-2xs sm:col-span-1">{x.margin}</div>
        </div>
      ))}
    </Panel>
  );
}
