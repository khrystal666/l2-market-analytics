// Анализатор торговых маршрутов: как выгоднее реализовать MEM — через CoL или напрямую за адену.
// Расчёт — прогноз по введённым ценам; фактические сделки записываются в учёт только после подтверждения.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../components/icons';
import { LIMITS } from './calc';
import { ChartCard, GroupedBarChart, Legend, LineChart, type Point } from './charts';
import { fmtAden, fmtDateTime, fmtDecimal, fmtPct, fmtShort, fromDateTimeLocal, parseField, toField, type SanitizeOpts } from './format';
import { OpForm, WhenField, type OpDraft } from './forms';
import { useLedger } from './LedgerContext';
import type { Ledger, LedgerView, RouteId } from './ledger';
import type { Tab } from './MemApp';
import { amt, amtW, lastOp } from './parts';
import { EMPTY_FIELDS, KEY_ROUTES, bestHours, hourLabel, hourlyStats, loadRoutes, saveRoutes, snapshotOf, type RouteFields, type RouteStore, type Snapshot } from './routeLog';
import { EQUAL_TOL_PCT, REC_TEXT, ROUTE_LABEL, ROUTE_PATH, compareRoutes, forecastOf, type Comparison, type RouteInput, type RouteResult } from './routes';
import { newId, type Inputs } from './storage';
import { DeleteButton, KV, NumField, Panel, cx, signTone, tone } from './ui';

const MEM_QTY: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.qtyDigits };
const PRICE: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.adenDigits };
const COL_PRICE: SanitizeOpts = { kind: 'decimal', maxDigits: LIMITS.colDigits, maxFrac: LIMITS.colFrac };
const FEE: SanitizeOpts = { kind: 'decimal', maxDigits: 3, maxFrac: LIMITS.feeFrac };
const TARGET: SanitizeOpts = { kind: 'decimal', maxDigits: 4, maxFrac: 2 };

/** Цвета маршрутов на графиках: A — первая категория, B — вторая (всегда в этом порядке). */
const ROUTE_COLOR: Record<RouteId, string> = { col: 'var(--s1)', direct: 'var(--s2)' };
const LETTER: Record<RouteId, string> = { col: 'A', direct: 'B' };
const SERIES = [
  { name: 'A · через CoL', color: ROUTE_COLOR.col },
  { name: 'B · напрямую', color: ROUTE_COLOR.direct },
];

const int = (v: number | null | undefined) => (v == null ? '' : toField(v, 'int'));
const dec = (v: number | null | undefined) => (v == null ? '' : toField(Math.round(v * 1e4) / 1e4, 'decimal'));
const pctAxis = (v: number) => `${fmtDecimal(v, 2)}%`;
const adenAxis = (v: number) => fmtAden(v);

/** Цены и комиссии из учёта: последние сделки (пока их нет — калькулятор) и настройки. */
function pricesFrom(l: Ledger | null, calc: Inputs): Omit<RouteFields, 'qty' | 'target'> {
  const last = (t: 'sellMem' | 'sellMemAden' | 'sellCol' | 'buyMem') => (l ? lastOp(l, t)?.price ?? null : null);
  const memCol = last('sellMem');
  const col = last('sellCol');
  const buy = last('buyMem');
  const s = l?.settings;
  return {
    direct: int(last('sellMemAden')),
    memCol: memCol != null ? dec(memCol) : calc.memColPrice,
    col: col != null ? int(col) : calc.colPrice,
    buy: buy != null ? int(buy) : calc.buyPrice,
    feeDirect: s ? dec(s.directFeePct) : calc.sellFeePct,
    feeCol: s ? dec(s.sellFeePct) : calc.sellFeePct,
    feeBuy: s ? dec(s.buyFeePct) : calc.buyFeePct,
  };
}

function initialStore(l: Ledger | null, view: LedgerView | null, calc: Inputs): RouteStore {
  const saved = loadRoutes();
  if (saved) return saved;
  const bal = view?.balance.mem ?? 0;
  return { fields: { ...EMPTY_FIELDS, ...pricesFrom(l, calc), qty: bal > 0 ? int(bal) : calc.qty, target: '5' }, snapshots: [] };
}

export function toRouteInput(f: RouteFields): RouteInput {
  return {
    qty: parseField(f.qty),
    direct: parseField(f.direct),
    memCol: parseField(f.memCol),
    col: parseField(f.col),
    buy: parseField(f.buy),
    feeDirect: parseField(f.feeDirect) ?? 0,
    feeCol: parseField(f.feeCol) ?? 0,
    feeBuy: parseField(f.feeBuy) ?? 0,
    target: parseField(f.target),
  };
}

/** Виден ли элемент на экране (под шапкой). */
function useInView<T extends HTMLElement>(): [React.RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { rootMargin: '-56px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, inView];
}

export function RoutesScreen({ go, persist }: { go: (t: Tab) => void; persist: boolean }) {
  const { ledger, view, calcInputs, toast } = useLedger();
  const [store, setStore] = useState<RouteStore>(() => initialStore(ledger, view, calcInputs));
  const [saveFailed, setSaveFailed] = useState(false);
  const [draft, setDraft] = useState<OpDraft | null>(null);
  const [summaryRef, summaryInView] = useInView<HTMLDivElement>();
  const f = store.fields;

  // Поля и снимки сохраняются автоматически
  useEffect(() => {
    if (persist && !saveRoutes(store)) setSaveFailed(true);
  }, [store, persist]);
  // Изменения в другой вкладке браузера подхватываются сразу
  useEffect(() => {
    const h = (e: StorageEvent) => {
      if (e.key !== KEY_ROUTES) return;
      const s = loadRoutes();
      if (s) setStore(s);
    };
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }, []);

  const set = (k: keyof RouteFields) => (v: string) => setStore((p) => ({ ...p, fields: { ...p.fields, [k]: v } }));
  const inp = useMemo(() => toRouteInput(f), [f]);
  const cmp = useMemo(() => compareRoutes(inp), [inp]);

  const errors = {
    qty: inp.qty != null && inp.qty <= 0 ? 'Должно быть больше 0' : null,
    direct: inp.direct != null && inp.direct <= 0 ? 'Должно быть больше 0' : null,
    memCol: inp.memCol != null && inp.memCol <= 0 ? 'Должно быть больше 0' : null,
    col: inp.col != null && inp.col <= 0 ? 'Должно быть больше 0' : null,
    buy: inp.buy != null && inp.buy <= 0 ? 'Должно быть больше 0' : null,
    feeDirect: inp.feeDirect >= 100 ? 'Меньше 100%' : null,
    feeCol: inp.feeCol >= 100 ? 'Меньше 100%' : null,
    feeBuy: inp.feeBuy >= 100 ? 'Меньше 100%' : null,
  };

  const active = view?.active ?? null;
  const record = (r: RouteResult) => {
    if (!active || !r.ok || inp.qty == null) return;
    const at = inp;
    const ts = Date.now();
    // прогноз пересчитывается под количество и цену, которые будут записаны в форме
    const forecastFor = (qty: number, price: number, feePct: number) => {
      const x = compareRoutes(r.id === 'col' ? { ...at, qty, memCol: price } : { ...at, qty, direct: price, feeDirect: feePct });
      return forecastOf(r.id === 'col' ? x.a : x.b, qty, ts);
    };
    setDraft(
      r.id === 'col'
        ? { type: 'sellMem', qty: inp.qty, price: inp.memCol!, feePct: 0, forecastFor }
        : { type: 'sellMemAden', qty: inp.qty, price: inp.direct!, feePct: inp.feeDirect, forecastFor },
    );
  };
  const closeDraft = useCallback(() => setDraft(null), []);

  const saveSnapshot = (when: string) => {
    const ts = when === '' ? Date.now() : fromDateTimeLocal(when);
    if (ts == null) return false;
    const s = snapshotOf(inp, cmp, ts, newId());
    if (!s) return false;
    setStore((p) => ({ ...p, snapshots: [...p.snapshots, s].sort((a, b) => a.ts - b.ts) }));
    toast({ text: 'Снимок цен сохранён' });
    return true;
  };
  const applySnapshot = (s: Snapshot) => {
    setStore((p) => ({
      ...p,
      fields: { ...p.fields, qty: int(s.qty), direct: int(s.direct), memCol: dec(s.memCol), col: int(s.col), buy: int(s.buy), feeDirect: dec(s.feeDirect), feeCol: dec(s.feeCol), feeBuy: dec(s.feeBuy) },
    }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast({ text: `Подставлены цены снимка ${fmtDateTime(s.ts)}` });
  };
  const deleteSnapshot = (id: string) => {
    const prev = store;
    setStore((p) => ({ ...p, snapshots: p.snapshots.filter((s) => s.id !== id) }));
    toast({ text: 'Снимок удалён', action: { label: 'Отменить', onClick: () => setStore(prev) } });
  };
  const fromLedger = () => {
    setStore((p) => ({ ...p, fields: { ...p.fields, ...pricesFrom(ledger, calcInputs) } }));
    toast({ text: 'Цены и комиссии подставлены из учёта' });
  };

  const balance = view?.balance.mem ?? null;
  const toSell = active?.stages.find((s) => s.type === 'sellMem');

  return (
    <main className="safe-main mx-auto flex max-w-[1280px] flex-col gap-3 p-3 sm:p-4 lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start">
      {!summaryInView && <MiniSummary cmp={cmp} />}

      <div className="contents lg:block lg:space-y-3">
        <Panel title="Цены и комиссии" className="order-2 lg:order-none" actions={<button type="button" className="btn btn-ghost btn-sm text-muted" onClick={fromLedger} title="Цены последних сделок и комиссии из настроек учёта" data-testid="r-from-ledger"><Icon name="refresh" size={13} />Из учёта</button>}>
          <div className="grid grid-cols-2 gap-3" data-nav-scope>
            <div className="col-span-2">
              <NumField
                id="r-qty"
                label="Количество MEM"
                value={f.qty}
                onChange={set('qty')}
                opts={MEM_QTY}
                suffix="MEM"
                placeholder="200"
                error={errors.qty}
                hint={
                  balance != null && balance > 0 ? (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <button type="button" className="btn btn-sm h-6 px-1.5 text-2xs" onClick={() => set('qty')(int(balance))} data-testid="r-qty-balance">
                        Баланс: {amt('mem', balance)}
                      </button>
                      {toSell && toSell.remaining > 0 && toSell.remaining !== balance && (
                        <button type="button" className="btn btn-sm h-6 px-1.5 text-2xs" onClick={() => set('qty')(int(toSell.remaining))}>
                          Осталось продать: {amt('mem', toSell.remaining)}
                        </button>
                      )}
                    </span>
                  ) : (
                    'по умолчанию — баланс MEM из учёта'
                  )
                }
              />
            </div>

            <GroupTitle id="col">Маршрут A · через CoL</GroupTitle>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="r-memcol" label="Цена 1 MEM в CoL" value={f.memCol} onChange={set('memCol')} opts={COL_PRICE} suffix="CoL" placeholder="4" error={errors.memCol} hint="без комиссии" />
            </div>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="r-col" label="Цена 1 CoL" value={f.col} onChange={set('col')} opts={PRICE} suffix="аден" placeholder="1 900 000" error={errors.col} />
            </div>
            <div className="col-span-2">
              <NumField id="r-fee-col" label="Комиссия продажи CoL" value={f.feeCol} onChange={set('feeCol')} opts={FEE} suffix="%" placeholder="0" error={errors.feeCol} hint="% от суммы продажи CoL" />
            </div>

            <GroupTitle id="direct">Маршрут B · напрямую</GroupTitle>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="r-direct" label="Цена 1 MEM за адену" value={f.direct} onChange={set('direct')} opts={PRICE} suffix="аден" placeholder="7 500 000" error={errors.direct} />
            </div>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="r-fee-direct" label="Комиссия продажи MEM" value={f.feeDirect} onChange={set('feeDirect')} opts={FEE} suffix="%" placeholder="0" error={errors.feeDirect} hint="% от продажи MEM" />
            </div>

            <div className="col-span-2 -mb-1 mt-1 text-2xs font-semibold uppercase tracking-wide text-muted">Обратный выкуп MEM</div>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="r-buy" label="Цена покупки 1 MEM" value={f.buy} onChange={set('buy')} opts={PRICE} suffix="аден" placeholder="7 000 000" error={errors.buy} />
            </div>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="r-fee-buy" label="Комиссия покупки" value={f.feeBuy} onChange={set('feeBuy')} opts={FEE} suffix="%" placeholder="0" error={errors.feeBuy} hint="% от стоимости MEM" />
            </div>

            <div className="col-span-2">
              <NumField
                id="r-target"
                label="Желаемая рентабельность"
                value={f.target}
                onChange={set('target')}
                opts={TARGET}
                suffix="%"
                placeholder="5"
                hint={
                  <span className="flex flex-wrap items-center gap-1.5">
                    {['3', '5', '10'].map((v) => (
                      <button key={v} type="button" className={cx('btn btn-sm h-6 px-1.5 text-2xs', f.target === v && 'border-accent text-accent')} onClick={() => set('target')(v)} data-testid={`r-target-${v}`}>
                        {v}%
                      </button>
                    ))}
                    <span>для ценовых ориентиров</span>
                  </span>
                }
              />
            </div>
          </div>
          <SnapshotSave canSave={snapshotOf(inp, cmp, 0, 'x') != null} onSave={saveSnapshot} />
          {saveFailed && <p className="mt-2 text-2xs text-down">Не удалось сохранить данные анализатора в браузере.</p>}
        </Panel>
      </div>

      <div className="contents lg:block lg:min-w-0 lg:space-y-3">
        <div ref={summaryRef} className="order-1 min-w-0 space-y-3 lg:order-none" data-testid="routes-summary">
          <RecBanner cmp={cmp} inp={inp} />
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            <RouteCard r={cmp.a} cmp={cmp} qty={inp.qty} onRecord={record} canRecord={!!active} />
            <RouteCard r={cmp.b} cmp={cmp} qty={inp.qty} onRecord={record} canRecord={!!active} />
          </div>
          {!active && (
            <p className="text-2xs text-muted" data-testid="r-no-cycle">
              Записать сделку можно в активном цикле —{' '}
              <button type="button" className="text-accent underline" onClick={() => go('cycle')}>
                {ledger ? 'начните следующий цикл' : 'начните учёт'}
              </button>
              . Анализатор работает и без учёта.
            </p>
          )}
        </div>
        <Details cmp={cmp} className="order-3 lg:order-none" />
        <ThresholdsPanel cmp={cmp} inp={inp} className="order-4 lg:order-none" />
      </div>

      <div className="order-5 min-w-0 space-y-3 lg:order-none lg:col-span-2">
        <SnapshotsPanel snapshots={store.snapshots} onUse={applySnapshot} onDelete={deleteSnapshot} />
      </div>

      <footer className="order-6 pb-1 text-center text-2xs text-muted lg:order-none lg:col-span-2">
        Анализатор — прогноз по введённым ценам, а не гарантированная прибыль. Он не меняет балансы: сделка попадает в учёт только после подтверждения в форме операции. Равноценными считаются маршруты с разницей выручки меньше {fmtDecimal(EQUAL_TOL_PCT, 2)}%.
      </footer>

      {draft && active && <OpForm cycleId={active.cycle.id} draft={draft} onClose={closeDraft} />}
    </main>
  );
}

function GroupTitle({ id, children }: { id: RouteId; children: ReactNode }) {
  return (
    <div className="col-span-2 -mb-1 mt-1 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-muted">
      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: ROUTE_COLOR[id] }} aria-hidden />
      {children}
    </div>
  );
}

// ───────── Рекомендация и маршруты ─────────

/** Чего не хватает для сравнения. */
function missing(inp: RouteInput): string[] {
  const out: string[] = [];
  if (!(inp.qty != null && inp.qty > 0)) out.push('количество MEM');
  if (!(inp.memCol != null && inp.memCol > 0)) out.push('цену 1 MEM в CoL');
  if (!(inp.col != null && inp.col > 0)) out.push('цену 1 CoL');
  if (!(inp.direct != null && inp.direct > 0)) out.push('цену 1 MEM за адену');
  return out;
}

function recTone(cmp: Comparison) {
  return cmp.rec === 'bothLoss' ? tone('loss') : cmp.rec === 'equal' ? tone('even') : cmp.rec ? tone('profit') : tone(null);
}

function DiffLine({ cmp }: { cmp: Comparison }) {
  const d = cmp.diff!;
  return (
    <span className="num" data-testid="rec-diff">
      {fmtAden(d.aden)} аден{d.pct != null ? ` (${fmtPct(d.pct)})` : ''}
      {d.mem != null && <> · {d.mem === 0 ? 'столько же MEM при выкупе' : `${d.mem > 0 ? '+' : ''}${fmtAden(d.mem)} MEM при выкупе`}</>}
    </span>
  );
}

function RecBanner({ cmp, inp }: { cmp: Comparison; inp: RouteInput }) {
  const t = recTone(cmp);
  if (!cmp.rec) {
    const m = missing(inp);
    return (
      <section className="panel px-3 py-2.5" data-testid="rec">
        <div className="text-[15px] font-semibold" data-testid="rec-text">
          Недостаточно данных для сравнения
        </div>
        <p className="mt-0.5 text-xs text-muted">{m.length ? `Укажите ${m.join(', ')}.` : 'Проверьте введённые цены и комиссии.'}</p>
      </section>
    );
  }
  const best = cmp.better === 'direct' ? cmp.b : cmp.a;
  const worse = cmp.better === 'direct' ? cmp.a : cmp.b;
  return (
    <section className={cx('panel border px-3 py-2.5', t.border, t.bg)} data-testid="rec" data-rec={cmp.rec}>
      <div className="flex items-start gap-2">
        <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', t.dot)} aria-hidden />
        <div className="min-w-0">
          <div className={cx('text-[15px] font-semibold leading-snug', t.text)} data-testid="rec-text">
            {REC_TEXT[cmp.rec]}
          </div>
          <div className="mt-0.5 text-xs text-muted">
            {cmp.rec === 'equal' ? (
              <>
                Разница <DiffLine cmp={cmp} /> — меньше {fmtDecimal(EQUAL_TOL_PCT, 2)}%.
              </>
            ) : cmp.rec === 'bothLoss' ? (
              <>
                Меньше потеря — {cmp.better ? `${LETTER[cmp.better]} · ${ROUTE_LABEL[cmp.better].toLowerCase()}` : 'одинаково'}
                {cmp.better && (
                  <>
                    , на <DiffLine cmp={cmp} />
                  </>
                )}
                .
              </>
            ) : (
              <>
                Разница: +<DiffLine cmp={cmp} />.
              </>
            )}
          </div>
          <ProfitLine cmp={cmp} best={best} worse={worse} />
        </div>
      </div>
    </section>
  );
}

/** Прибыльность цикла — отдельно от того, какой маршрут выгоднее. */
function ProfitLine({ cmp, best, worse }: { cmp: Comparison; best: RouteResult; worse: RouteResult }) {
  if (cmp.profitUnknown) return <p className="mt-1 text-2xs text-muted">Укажите цену покупки MEM, чтобы оценить выкуп и прибыльность цикла.</p>;
  if (cmp.rec === 'bothLoss')
    return (
      <p className="mt-1 text-2xs leading-snug text-down" data-testid="rec-profit">
        При текущей цене выкупа капитал уменьшится: {LETTER[best.id]} {amt('aden', best.profit, { plus: true })} ({fmtPct(best.roiPct, { plus: true })}), {LETTER[worse.id]} {amt('aden', worse.profit, { plus: true })}.
        {best.maxBuyBreakEven != null && <> Без убытка — при выкупе 1 MEM не дороже {amt('aden', best.maxBuyBreakEven)}.</>}
      </p>
    );
  const p = best.profit!;
  return (
    <p className={cx('mt-1 text-2xs', signTone(p))} data-testid="rec-profit">
      {p > 0 ? 'Цикл прибыльный' : p < 0 ? 'Цикл убыточный' : 'Цикл без прибыли'}: {amt('aden', p, { plus: true })} ({fmtPct(best.roiPct, { plus: true })}) к стоимости обратного выкупа.
    </p>
  );
}

function RouteCard({ r, cmp, qty, onRecord, canRecord }: { r: RouteResult; cmp: Comparison; qty: number | null; onRecord: (r: RouteResult) => void; canRecord: boolean }) {
  const isBest = cmp.better === r.id;
  const win = isBest && (cmp.rec === 'col' || cmp.rec === 'direct');
  const lessLoss = isBest && cmp.rec === 'bothLoss';
  const t = win ? tone('profit') : tone(null);
  return (
    <section className={cx('panel flex min-w-0 flex-col border px-2.5 py-2.5 sm:px-3', win ? cx(t.border, t.bg) : '')} data-testid={`route-${r.id}`} data-best={win ? '1' : undefined}>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <h3 className="flex min-w-0 items-baseline gap-1.5 text-[13px] font-semibold leading-tight">
          <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: ROUTE_COLOR[r.id] }} aria-hidden />
          <span>
            {LETTER[r.id]} · {ROUTE_LABEL[r.id]}
          </span>
        </h3>
        {win && <span className="chip bg-up/15 text-up ring-1 ring-up/40">выгоднее</span>}
        {lessLoss && <span className="chip bg-warn/15 text-warn ring-1 ring-warn/40">меньше потеря</span>}
        {cmp.rec === 'equal' && <span className="chip bg-panel2 text-muted ring-1 ring-line">равноценно</span>}
      </div>
      <div className="mt-0.5 text-2xs text-muted">{ROUTE_PATH[r.id]}</div>
      {!r.ok ? (
        <p className="mt-2 text-xs text-muted">{r.id === 'col' ? 'Укажите цену MEM в CoL и цену CoL.' : 'Укажите цену MEM за адену.'}</p>
      ) : (
        <>
          <div className="lbl mt-2">Чистая выручка</div>
          <div className={cx('num text-[16px] font-semibold leading-tight [overflow-wrap:anywhere] sm:text-[18px]', win && 'text-up')} data-testid={`${r.id}-net`}>
            {amtW('aden', r.net)}
          </div>
          <div className="num text-2xs text-muted" data-testid={`${r.id}-net-unit`}>
            {fmtAden(r.netPerMem)} за 1 MEM
          </div>
          <div className="lbl mt-1.5">Выкуп MEM</div>
          <div className="num text-[15px] font-semibold leading-tight" data-testid={`${r.id}-buyback`}>
            {r.buyback != null ? (
              <>
                {amt('mem', r.buyback)} <span className={cx('text-xs', signTone(r.memDelta))}>({fmtAden(r.memDelta, { plus: true })})</span>
              </>
            ) : (
              '—'
            )}
          </div>
          {r.remainder != null && <div className="num text-2xs text-muted">остаток {amtW('aden', r.remainder)}</div>}
          <div className="lbl mt-1.5">Прибыль · прогноз</div>
          <div className={cx('num text-xs font-semibold [overflow-wrap:anywhere]', signTone(r.profit))} data-testid={`${r.id}-profit`}>
            {r.profit != null ? `${amtW('aden', r.profit, { plus: true })} · ${fmtPct(r.roiPct, { plus: true })}` : '—'}
          </div>
          <div className="mt-auto pt-2.5">
            <button
              type="button"
              className={cx('btn btn-sm h-8 w-full', win && 'btn-primary')}
              onClick={() => onRecord(r)}
              disabled={!canRecord || qty == null}
              title={canRecord ? 'Перенести маршрут в форму сделки' : 'Нет активного цикла'}
              data-testid={`record-${r.id}`}
            >
              Записать сделку
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** Компактная сводка, пока основные показатели прокручены за край экрана (телефон). */
function MiniSummary({ cmp }: { cmp: Comparison }) {
  const t = recTone(cmp);
  return (
    <div className="fixed inset-x-0 z-20 border-b border-line bg-panel/95 backdrop-blur lg:hidden" style={{ top: 'calc(var(--sat) + 48px)' }} data-testid="routes-mini">
      <div className={cx('mx-auto grid max-w-[640px] grid-cols-2 divide-x divide-line border-l-2', cmp.rec ? t.border : 'border-transparent')}>
        {[cmp.a, cmp.b].map((r) => {
          const win = cmp.better === r.id && (cmp.rec === 'col' || cmp.rec === 'direct');
          return (
            <div key={r.id} className="min-w-0 px-2.5 py-1">
              <div className="flex items-center gap-1 text-2xs text-muted">
                <span className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: ROUTE_COLOR[r.id] }} aria-hidden />
                <span className="truncate">{LETTER[r.id]} · {r.id === 'col' ? 'CoL' : 'напрямую'}</span>
                {win && <span className="shrink-0 font-semibold text-up">· выгоднее</span>}
              </div>
              {r.ok ? (
                <div className={cx('num flex flex-wrap gap-x-1.5 text-[12px] font-semibold leading-tight', win && 'text-up')} data-testid={`mini-${r.id}`}>
                  <span>{fmtAden(r.net)}</span>
                  {r.buyback != null && <span className="font-normal text-muted">· {fmtAden(r.buyback)} MEM</span>}
                </div>
              ) : (
                <div className="text-[12px] text-muted">—</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ───────── Подробный расчёт ─────────

function Details({ cmp, className }: { cmp: Comparison; className?: string }) {
  const { a, b } = cmp;
  if (!a.ok && !b.ok) return null;
  const rows: { k: string; a: ReactNode; b: ReactNode; strong?: boolean; id?: string }[] = [
    { k: 'Получено CoL', a: a.colQty != null ? fmtDecimal(a.colQty, 4) : '—', b: '—' },
    { k: 'Сумма продажи, аден', a: fmtAden(a.gross), b: fmtAden(b.gross), id: 'gross' },
    { k: 'Комиссия продажи, аден', a: neg(a.sellFee), b: neg(b.sellFee), id: 'sellfee' },
    { k: 'Чистая выручка, аден', a: fmtAden(a.net), b: fmtAden(b.net), strong: true, id: 'net' },
    { k: 'Выручка с 1 MEM, аден', a: fmtAden(a.netPerMem), b: fmtAden(b.netPerMem) },
    { k: 'Выкуп MEM с комиссией', a: fmtAden(a.buyback), b: fmtAden(b.buyback), strong: true, id: 'buyback' },
    { k: 'Изменение MEM', a: <Signed v={a.memDelta} />, b: <Signed v={b.memDelta} />, id: 'memdelta' },
    { k: 'Потрачено на выкуп, аден', a: fmtAden(a.buyCost), b: fmtAden(b.buyCost) },
    { k: 'Комиссия покупки, аден', a: fmtAden(a.buyFee), b: fmtAden(b.buyFee) },
    { k: 'Остаток адены', a: fmtAden(a.remainder), b: fmtAden(b.remainder), id: 'remainder' },
    { k: 'Все комиссии, аден', a: fmtAden(a.fees), b: fmtAden(b.fees), id: 'fees' },
    { k: 'Выкуп того же кол-ва MEM, аден', a: fmtAden(a.replaceCost), b: fmtAden(b.replaceCost) },
    { k: 'Прибыль (прогноз), аден', a: <Signed v={a.profit} />, b: <Signed v={b.profit} />, strong: true, id: 'profit' },
    { k: 'Рентабельность цикла', a: <span className={signTone(a.roiPct)}>{fmtPct(a.roiPct, { plus: true })}</span>, b: <span className={signTone(b.roiPct)}>{fmtPct(b.roiPct, { plus: true })}</span>, id: 'roi' },
  ];
  return (
    <Panel title="Расчёт по маршрутам" className={className} bodyClass="">
      <div className="overflow-x-auto">
        <table className="w-full text-[11px] min-[400px]:text-xs" data-testid="route-details">
          <thead>
            <tr className="border-b border-line text-2xs text-muted">
              <th className="py-1.5 pl-2.5 pr-1 text-left font-medium sm:pl-3">Показатель</th>
              {(['col', 'direct'] as RouteId[]).map((id) => (
                <th key={id} className={cx('py-1.5 text-right font-medium sm:px-3', id === 'col' ? 'px-1.5' : 'pl-1.5 pr-2.5')}>
                  <span className="inline-flex items-center justify-end gap-1">
                    <span className="inline-block h-2 w-2 rounded-sm" style={{ background: ROUTE_COLOR[id] }} aria-hidden />
                    {LETTER[id]} · {id === 'col' ? 'CoL' : 'напрямую'}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="num">
            {rows.map((r) => (
              <tr key={r.k} className="border-b border-line/50 last:border-0">
                <td className="py-1 pl-2.5 pr-1 text-muted sm:pl-3">{r.k}</td>
                <td className={cx('whitespace-nowrap px-1.5 py-1 text-right sm:px-3', r.strong && 'font-semibold')} data-testid={r.id ? `d-${r.id}-col` : undefined}>
                  {r.a}
                </td>
                <td className={cx('whitespace-nowrap py-1 pl-1.5 pr-2.5 text-right sm:px-3', r.strong && 'font-semibold')} data-testid={r.id ? `d-${r.id}-direct` : undefined}>
                  {r.b}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line/70 px-3 py-2 text-2xs leading-snug text-muted">
        Прибыль цикла — чистая выручка минус стоимость обратного выкупа того же количества MEM с комиссией; рентабельность — к этой стоимости. Сумма продажи и выручка округляются вниз, комиссия покупки — вверх, как в учёте.
      </p>
    </Panel>
  );
}

const neg = (v: number | null) => (v == null ? '—' : v === 0 ? '0' : fmtAden(-v));

function Signed({ v }: { v: number | null }) {
  return <span className={signTone(v)}>{fmtAden(v, { plus: true })}</span>;
}

// ───────── Ценовые ориентиры ─────────

function ThresholdsPanel({ cmp, inp, className }: { cmp: Comparison; inp: RouteInput; className?: string }) {
  const th = cmp.thresholds;
  const tgt = inp.target;
  const hasTarget = th.target != null && tgt != null;
  const aden = (v: number | null) => (v == null ? '—' : fmtAden(v));
  const colp = (v: number | null) => (v == null ? '—' : fmtDecimal(v, 2));
  /** Текущее значение и выполнен ли ориентир. */
  const now = (cur: number | null, need: number | null, dir: 'min' | 'max', fmt: (v: number | null) => string) =>
    cur != null && need != null ? <span className={cx((dir === 'min' ? cur >= need : cur <= need) ? 'text-up' : 'text-down')}>сейчас {fmt(cur)}</span> : cur != null ? <span>сейчас {fmt(cur)}</span> : null;

  const rows: { k: string; sub?: ReactNode; be: string; tg: string; id: string }[] = [
    { k: 'Мин. цена 1 MEM за адену', sub: <>маршрут B · {now(inp.direct, th.breakEven.direct, 'min', aden)}</>, be: aden(th.breakEven.direct), tg: aden(th.target?.direct ?? null), id: 'min-direct' },
    { k: 'Мин. цена 1 CoL', sub: <>маршрут A при текущей цене MEM в CoL · {now(inp.col, th.breakEven.col, 'min', aden)}</>, be: aden(th.breakEven.col), tg: aden(th.target?.col ?? null), id: 'min-col' },
    { k: 'Мин. цена 1 MEM в CoL', sub: <>маршрут A при текущей цене CoL · {now(inp.memCol, th.breakEven.memCol, 'min', colp)}</>, be: colp(th.breakEven.memCol), tg: colp(th.target?.memCol ?? null), id: 'min-memcol' },
    { k: 'Макс. цена выкупа 1 MEM · A', sub: <>через CoL · {now(inp.buy, cmp.a.maxBuyBreakEven, 'max', aden)}</>, be: aden(cmp.a.maxBuyBreakEven), tg: aden(cmp.a.maxBuyTarget), id: 'maxbuy-col' },
    { k: 'Макс. цена выкупа 1 MEM · B', sub: <>напрямую · {now(inp.buy, cmp.b.maxBuyBreakEven, 'max', aden)}</>, be: aden(cmp.b.maxBuyBreakEven), tg: aden(cmp.b.maxBuyTarget), id: 'maxbuy-direct' },
  ];

  return (
    <Panel title="Ценовые ориентиры" className={className} bodyClass="">
      <dl className="px-3 pt-2 text-xs" data-testid="parity">
        <KV
          k={
            <>
              Прямая продажа не хуже CoL, если 1 MEM за адену от
              <span className="block text-2xs">сейчас {aden(inp.direct)} — выше этой цены от CoL стоит отказаться</span>
            </>
          }
          v={<b>{aden(th.directParity)}</b>}
          testId="th-direct-parity"
        />
        <KV k={<>Маршрут через CoL не хуже, если 1 CoL от<span className="block text-2xs">сейчас {aden(inp.col)} · при текущей цене MEM в CoL</span></>} v={<b>{aden(th.colParity)}</b>} testId="th-col-parity" />
        <KV k={<>…или если 1 MEM в CoL от<span className="block text-2xs">сейчас {colp(inp.memCol)} · при текущей цене CoL</span></>} v={<b>{colp(th.memColParity)}</b>} testId="th-memcol-parity" />
      </dl>
      <div className="mt-2 overflow-x-auto border-t border-line/70">
        <table className="w-full text-xs" data-testid="thresholds">
          <thead>
            <tr className="border-b border-line text-2xs text-muted">
              <th className="px-3 py-1.5 text-left font-medium">Ориентир</th>
              <th className="px-3 py-1.5 text-right font-medium">В ноль</th>
              <th className="px-3 py-1.5 text-right font-medium">{hasTarget ? `Рентаб. ${fmtDecimal(tgt, 2)}%` : 'Рентаб. —'}</th>
            </tr>
          </thead>
          <tbody className="num">
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line/50 last:border-0">
                <td className="px-3 py-1">
                  <div>{r.k}</div>
                  {r.sub && <div className="text-2xs text-muted">{r.sub}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-1 text-right font-semibold" data-testid={`th-${r.id}-be`}>
                  {r.be}
                </td>
                <td className="whitespace-nowrap px-3 py-1 text-right font-semibold" data-testid={`th-${r.id}-tg`}>
                  {hasTarget ? r.tg : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line/70 px-3 py-2 text-2xs leading-snug text-muted">
        Цены 1 MEM и CoL — в адене, цена MEM в CoL — в CoL. Минимальные цены продажи рассчитаны при текущей цене выкупа MEM и его комиссии; максимальные цены выкупа — при текущих ценах продажи. Рентабельность — к стоимости обратного выкупа того же количества MEM.
        {!hasTarget && ' Укажите желаемую рентабельность, чтобы увидеть цены для неё.'}
      </p>
    </Panel>
  );
}

// ───────── Снимки цен ─────────

function SnapshotSave({ canSave, onSave }: { canSave: boolean; onSave: (when: string) => boolean }) {
  const [when, setWhen] = useState('');
  const [key, setKey] = useState(0);
  return (
    <div className="mt-3 space-y-2 border-t border-line/70 pt-3">
      <WhenField key={key} id="r-when" value={when} onChange={setWhen} nowLabel="сейчас" />
      <button
        type="button"
        className="btn h-10 w-full text-[14px]"
        disabled={!canSave}
        onClick={() => {
          if (onSave(when)) {
            setWhen('');
            setKey((k) => k + 1);
          }
        }}
        title={canSave ? 'Сохранить цены, комиссии и результат сравнения' : 'Укажите количество и цены хотя бы одного маршрута'}
        data-testid="snap-save"
      >
        <Icon name="clock" size={15} />
        Сохранить снимок цен
      </button>
      <p className="text-2xs leading-snug text-muted">Снимки помогают увидеть, в какие часы какой маршрут чаще выгоднее и когда MEM дешевле.</p>
    </div>
  );
}

const REC_SHORT = { col: 'A · CoL', direct: 'B · напрямую', equal: 'равноценно', bothLoss: 'оба в убыток' } as const;

function SnapshotsPanel({ snapshots, onUse, onDelete }: { snapshots: Snapshot[]; onUse: (s: Snapshot) => void; onDelete: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const [table, setTable] = useState(false);
  const stats = useMemo(() => hourlyStats(snapshots), [snapshots]);
  const best = useMemo(() => bestHours(stats), [stats]);
  const list = [...snapshots].reverse();
  const shown = all ? list : list.slice(0, 8);

  if (!snapshots.length)
    return (
      <Panel title="Снимки цен и динамика">
        <p className="py-3 text-center text-xs text-muted" data-testid="snap-empty">
          Снимков пока нет. Сохраняйте цены в разное время суток — здесь появятся динамика цен, лучшие часы для каждого маршрута и для покупки MEM.
        </p>
      </Panel>
    );

  // подпись оси: время, если все снимки за один день, иначе дата (полностью — в подсказке)
  const oneDay = new Set(snapshots.map((s) => fmtShort(s.ts).slice(0, 5))).size === 1;
  const pts = (k: 'direct' | 'memCol' | 'col' | 'buy'): Point[] => snapshots.map((s) => ({ label: oneDay ? fmtShort(s.ts).slice(6) : fmtShort(s.ts).slice(0, 5), sub: fmtDateTime(s.ts), y: s[k] }));
  const groups = stats.map((h) => ({ label: String(h.hour).padStart(2, '0'), sub: `${hourLabel(h.hour)} · снимков: ${h.n}`, values: [h.avgRoiA, h.avgRoiB] }));
  const anyRoi = stats.some((h) => h.avgRoiA != null || h.avgRoiB != null);

  return (
    <>
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="best-hours">
        <BestTile title="Чаще выгоднее через CoL" h={best.col} share={best.col ? `${best.col.colWins} из ${best.col.n}` : null} testId="best-col" />
        <BestTile title="Чаще выгоднее напрямую" h={best.direct} share={best.direct ? `${best.direct.directWins} из ${best.direct.n}` : null} testId="best-direct" />
        <BestTile title="MEM дешевле всего" h={best.buy} share={best.buy ? `ср. ${amt('aden', best.buy.avgBuy)}` : null} testId="best-buy" />
      </section>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ChartCard title="Средняя рентабельность по часам · прогноз" sub="Потенциальная рентабельность полного цикла по снимкам, по местному времени">
          <Legend series={SERIES} className="mb-1.5" />
          {anyRoi ? <GroupedBarChart groups={groups} series={SERIES} fmt={pctAxis} testId="chart-hour-roi" ariaLabel="Средняя потенциальная рентабельность маршрутов A и B по часам суток" /> : <div className="flex h-24 items-center justify-center text-xs text-muted">В снимках нет цены покупки MEM</div>}
        </ChartCard>
        <Panel
          title="По часам суток"
          bodyClass=""
          actions={
            <button type="button" className="btn btn-ghost btn-sm text-muted" onClick={() => setTable((v) => !v)} data-testid="hour-table-toggle">
              {table ? 'Кратко' : 'Средние цены'}
            </button>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] min-[400px]:text-xs" data-testid="hour-table">
              <thead>
                <tr className="border-b border-line text-2xs text-muted">
                  <th className="py-1.5 pl-3 pr-1 text-left font-medium">Час</th>
                  <th className="px-1.5 py-1.5 text-right font-medium">Рентаб. A</th>
                  <th className="px-1.5 py-1.5 text-right font-medium">Рентаб. B</th>
                  <th className="px-1.5 py-1.5 text-right font-medium" title="Снимков, где выгоднее маршрут A / B">A / B лучше</th>
                  <th className="py-1.5 pl-1.5 pr-3 text-right font-medium" title="Снимков в этот час">Всего</th>
                  {table && <th className="px-1.5 py-1.5 text-right font-medium">Покупка MEM</th>}
                  {table && <th className="px-1.5 py-1.5 text-right font-medium">MEM за адену</th>}
                  {table && <th className="py-1.5 pl-1.5 pr-3 text-right font-medium">1 CoL</th>}
                </tr>
              </thead>
              <tbody className="num">
                {stats.map((h) => (
                  <tr key={h.hour} className="border-b border-line/50 last:border-0">
                    <td className="whitespace-nowrap py-1 pl-3 pr-1">{hourLabel(h.hour)}</td>
                    <td className={cx('whitespace-nowrap px-1.5 py-1 text-right', signTone(h.avgRoiA))}>{fmtPct(h.avgRoiA, { plus: true })}</td>
                    <td className={cx('whitespace-nowrap px-1.5 py-1 text-right', signTone(h.avgRoiB))}>{fmtPct(h.avgRoiB, { plus: true })}</td>
                    <td className="whitespace-nowrap px-1.5 py-1 text-right">
                      {h.colWins} / {h.directWins}
                    </td>
                    <td className="py-1 pl-1.5 pr-3 text-right">{h.n}</td>
                    {table && <td className="whitespace-nowrap px-1.5 py-1 text-right">{fmtAden(h.avgBuy)}</td>}
                    {table && <td className="whitespace-nowrap px-1.5 py-1 text-right">{fmtAden(h.avgDirect)}</td>}
                    {table && <td className="whitespace-nowrap py-1 pl-1.5 pr-3 text-right">{fmtAden(h.avgCol)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line/70 px-3 py-2 text-2xs leading-snug text-muted">
            «Выгоднее» — маршрут с заметно большей выручкой в снимке; равноценные не учитываются. Это статистика прошлых цен, а не прогноз и не гарантия прибыли. Фактическая прибыль — в отчётах циклов и на вкладке «Статистика».
          </p>
        </Panel>
      </div>

      <section>
        <h3 className="mb-2 px-1 text-[12px] font-semibold uppercase tracking-wide text-muted">Динамика цен по снимкам</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <ChartCard title="1 MEM за адену">
            <LineChart points={pts('direct')} fmt={adenAxis} integer testId="chart-p-direct" ariaLabel="Цена прямой продажи MEM по снимкам" color="var(--s3)" />
          </ChartCard>
          <ChartCard title="1 MEM в CoL">
            <LineChart points={pts('memCol')} fmt={(v) => fmtDecimal(v, 2)} testId="chart-p-memcol" ariaLabel="Цена MEM в CoL по снимкам" color="var(--s3)" />
          </ChartCard>
          <ChartCard title="1 CoL за адену">
            <LineChart points={pts('col')} fmt={adenAxis} integer testId="chart-p-col" ariaLabel="Цена CoL по снимкам" color="var(--s3)" />
          </ChartCard>
          <ChartCard title="Покупка 1 MEM">
            <LineChart points={pts('buy')} fmt={adenAxis} integer testId="chart-p-buy" ariaLabel="Цена покупки MEM по снимкам" color="var(--s3)" />
          </ChartCard>
        </div>
      </section>

      <Panel title={`Снимки · ${snapshots.length}`} bodyClass="">
        <ul className="divide-y divide-line/60" data-testid="snap-list">
          {shown.map((s) => (
            <li key={s.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-xs" data-testid="snap-row">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="num font-medium">{fmtDateTime(s.ts)}</span>
                  {s.rec && <SnapRec s={s} />}
                </div>
                <div className="num mt-0.5 text-2xs leading-snug text-muted">
                  {amt('mem', s.qty)} · MEM за адену {fmtAden(s.direct)} · MEM в CoL {fmtDecimal(s.memCol, 4)} · CoL {fmtAden(s.col)} · покупка MEM {fmtAden(s.buy)}
                </div>
                {(['A', 'B'] as const).map((k) => {
                  const [net, bb, roi] = k === 'A' ? [s.netA, s.buybackA, s.roiA] : [s.netB, s.buybackB, s.roiB];
                  return (
                    <div key={k} className="num text-2xs leading-snug text-muted">
                      {k}: {net != null ? `${fmtAden(net)} аден` : '—'}
                      {bb != null && <> → {amt('mem', bb)}</>} {roi != null && <span className={signTone(roi)}>{fmtPct(roi, { plus: true })}</span>}
                    </div>
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className="btn btn-sm" onClick={() => onUse(s)} data-testid="snap-use">
                  Подставить
                </button>
                <DeleteButton onDelete={() => onDelete(s.id)} label={`Удалить снимок ${fmtDateTime(s.ts)}`} />
              </div>
            </li>
          ))}
        </ul>
        {list.length > shown.length && (
          <div className="border-t border-line/60 p-2 text-center">
            <button type="button" className="btn btn-ghost btn-sm text-muted" onClick={() => setAll(true)}>
              Показать все ({list.length})
            </button>
          </div>
        )}
      </Panel>
    </>
  );
}

function SnapRec({ s }: { s: Snapshot }) {
  const cls = s.rec === 'bothLoss' ? 'bg-down/15 text-down ring-down/40' : s.rec === 'equal' ? 'bg-panel2 text-muted ring-line' : 'bg-up/15 text-up ring-up/40';
  return <span className={cx('chip ring-1', cls)}>{REC_SHORT[s.rec!]}</span>;
}

function BestTile({ title, h, share, testId }: { title: string; h: ReturnType<typeof bestHours>['col']; share: string | null; testId: string }) {
  return (
    <div className="panel px-3 py-2.5" data-testid={testId}>
      <div className="lbl">{title}</div>
      <div className="num mt-1 text-[16px] font-semibold leading-tight">{h ? hourLabel(h.hour) : '—'}</div>
      <div className="num mt-0.5 text-2xs text-muted">{h ? share : 'пока не было'}</div>
    </div>
  );
}
