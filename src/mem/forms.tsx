// Формы фактических операций и движения капитала.

import { useCallback, useMemo, useState } from 'react';
import { LIMITS } from './calc';
import { fmtAden, fmtDecimal, fromDateTimeLocal, parseField, toDateTimeLocal, toField, type SanitizeOpts } from './format';
import { useLedger } from './LedgerContext';
import {
  ASSETS,
  OP_FROM,
  OP_LABEL,
  OP_SHORT,
  STAGE_OF,
  STAGE_ORDER,
  maxBuy,
  newOverdraws,
  opMath,
  opOrder,
  roundCol,
  simulate,
  type Asset,
  type Flow,
  type FlowKind,
  type Ledger,
  type Op,
  type OpType,
} from './ledger';
import { ASSET_NAME, AssetDot, amt, opDefaults } from './parts';
import type { ForecastDraft } from './routes';
import { newId } from './storage';
import { KV, Modal, NumField, Segmented, cx } from './ui';

const MEM_QTY: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.qtyDigits };
const COL_QTY: SanitizeOpts = { kind: 'decimal', maxDigits: 9, maxFrac: 4 };
const ADEN_PRICE: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.adenDigits };
const ADEN_AMOUNT: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.capitalDigits };
const COL_PRICE: SanitizeOpts = { kind: 'decimal', maxDigits: LIMITS.colDigits, maxFrac: LIMITS.colFrac };
const FEE: SanitizeOpts = { kind: 'decimal', maxDigits: 3, maxFrac: LIMITS.feeFrac };

const fmtSigned = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + fmtAden(Math.abs(v));
const qtyOpts = (a: Asset) => (a === 'col' ? COL_QTY : a === 'mem' ? MEM_QTY : ADEN_AMOUNT);
const fieldOf = (v: number | null | undefined, kind: 'int' | 'decimal') => (v == null ? '' : toField(kind === 'decimal' ? roundCol(v) : v, kind));

/** Дата и время операции: по умолчанию «сейчас». */
export function WhenField({ id, value, onChange, nowLabel = 'Сейчас' }: { id: string; value: string; onChange: (v: string) => void; nowLabel?: string }) {
  const [open, setOpen] = useState(value !== '');
  if (!open)
    return (
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted">
          Дата и время: <span className="text-fg">{nowLabel}</span>
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setOpen(true), onChange(toDateTimeLocal(Date.now())))} data-testid={`${id}-change`}>
          Изменить
        </button>
      </div>
    );
  const bad = value !== '' && fromDateTimeLocal(value) == null;
  return (
    <div>
      <label htmlFor={id} className="lbl mb-1 block">
        Дата и время
      </label>
      <input id={id} type="datetime-local" className={cx('inp num h-10', bad && 'inp-err')} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** Время из поля: пусто — сейчас; не меняли при редактировании — исходное (с секундами). */
function resolveTs(text: string, original: number | null, fallback: number): number | null {
  if (text === '') return original ?? fallback;
  if (original != null && text === toDateTimeLocal(original)) return original;
  return fromDateTimeLocal(text);
}

function QuickFill({ label, value, onPick }: { label: string; value: string; onPick: () => void }) {
  return (
    <button type="button" className="btn btn-sm h-6 px-1.5 text-2xs" onClick={onPick} data-testid="quick-fill">
      {label}: {value}
    </button>
  );
}

/** Черновик операции, перенесённый из анализатора маршрутов. Записывается только после подтверждения. */
export interface OpDraft {
  type: OpType;
  qty: number;
  price: number;
  feePct: number;
  /** Прогноз маршрута для введённых в форме количества, цены и комиссии — сохраняется в цикле вместе с операцией. */
  forecastFor?: (qty: number, price: number, feePct: number) => ForecastDraft | null;
}

interface OpFormProps {
  /** Цикл, в который записывается операция. */
  cycleId: string;
  /** Тип новой операции. */
  type?: OpType;
  /** Редактируемая операция. */
  op?: Op;
  draft?: OpDraft;
  onClose: () => void;
}

const isSale = (t: OpType) => t === 'sellCol' || t === 'sellMemAden';
const qtyKind = (t: OpType) => (t === 'sellCol' ? 'decimal' : 'int');
const priceKind = (t: OpType) => (t === 'sellMem' ? 'decimal' : 'int');

/** Выбор типа операции: 4 варианта, на узком экране — сеткой 2 × 2. */
function TypePicker({ value, onChange, types }: { value: OpType; onChange: (t: OpType) => void; types: OpType[] }) {
  return (
    <div className={cx('grid gap-0.5 rounded-md border border-line bg-panel2 p-0.5', types.length > 3 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')} role="radiogroup" aria-label="Тип операции">
      {types.map((t) => (
        <button
          key={t}
          type="button"
          role="radio"
          aria-checked={value === t}
          title={OP_LABEL[t]}
          onClick={() => onChange(t)}
          className={cx('h-7 min-w-0 truncate rounded px-2 text-xs font-medium transition-colors', value === t ? 'bg-accent text-white shadow-sm' : 'text-muted hover:text-fg')}
          data-testid={`type-${t}`}
        >
          {OP_SHORT[t]}
        </button>
      ))}
    </div>
  );
}

/** Запись или правка фактической операции. Балансы обновляются только после подтверждения. */
export function OpForm({ cycleId, type: initialType = 'sellMem', op, draft, onClose }: OpFormProps) {
  const { ledger, view, apply, calcInputs } = useLedger();
  const l = ledger!;
  const cv = view!.cycles.find((c) => c.cycle.id === cycleId);
  const cycle = cv?.cycle;
  const base = cycle?.base ?? 'mem';
  const order = opOrder(base);

  const init = (t: OpType) => {
    if (op && op.type === t) {
      const manual = t === 'sellMem' && op.col != null && Math.abs(op.col - roundCol(op.qty * op.price)) > 1e-9;
      return {
        qty: fieldOf(op.qty, qtyKind(t)),
        price: fieldOf(op.price, priceKind(t)),
        col: manual ? fieldOf(op.col, 'decimal') : '',
        manual,
        fee: fieldOf(op.feePct, 'decimal'),
      };
    }
    if (draft && draft.type === t) return { qty: fieldOf(draft.qty, qtyKind(t)), price: fieldOf(draft.price, priceKind(t)), col: '', manual: false, fee: fieldOf(draft.feePct, 'decimal') };
    const d = opDefaults(t, l, calcInputs);
    return { qty: '', price: fieldOf(d.price, priceKind(t)), col: '', manual: false, fee: fieldOf(d.feePct, 'decimal') };
  };

  const startType = op?.type ?? draft?.type ?? initialType;
  const [type, setType] = useState<OpType>(startType);
  const [f, setF] = useState(() => init(startType));
  const [date, setDate] = useState(op ? toDateTimeLocal(op.ts) : '');
  const [busy, setBusy] = useState(false);

  const from = OP_FROM[type];
  const qty = parseField(f.qty);
  const price = parseField(f.price);
  const colIn = parseField(f.col);
  const fee = parseField(f.fee) ?? 0;

  // Проверка полей
  const errors: Record<string, string | null> = { qty: null, price: null, col: null, fee: null };
  if (qty != null && qty <= 0) errors.qty = 'Должно быть больше 0';
  if (price != null && price <= 0) errors.price = 'Должно быть больше 0';
  if (type === 'sellMem' && f.manual && colIn != null && colIn <= 0) errors.col = 'Должно быть больше 0';
  if (type !== 'sellMem' && fee >= 100) errors.fee = 'Комиссия должна быть меньше 100%';

  const fallbackTs = cycle && cycle.endTs != null ? cycle.endTs : Date.now();
  const ts = resolveTs(date, op?.ts ?? null, fallbackTs);
  const valid = qty != null && qty > 0 && price != null && price > 0 && (type !== 'sellMem' || !f.manual || (colIn != null && colIn > 0)) && !errors.fee && ts != null;

  const candidate: Op | null = valid
    ? {
        id: op?.id ?? 'new',
        cycleId,
        ts: ts!,
        type,
        qty: qty!,
        price: price!,
        feePct: type === 'sellMem' ? 0 : fee,
        ...(type === 'sellMem' && f.manual ? { col: colIn! } : {}),
      }
    : null;
  const m = candidate ? opMath(candidate) : null;
  // прогноз анализатора — для того, что действительно записывается (количество и цена из формы)
  const forecast = useMemo(
    () => (draft?.forecastFor && !op && candidate && type === draft.type ? draft.forecastFor(candidate.qty, candidate.price, candidate.feePct) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft, op, type, candidate?.qty, candidate?.price, candidate?.feePct],
  );

  // Пересчёт учёта с этой операцией: баланс после неё и возможный «минус»
  const preview = useMemo(() => {
    if (!candidate) return null;
    const next: Ledger = { ...l, ops: op ? l.ops.map((o) => (o.id === op.id ? candidate : o)) : [...l.ops, candidate] };
    const after = simulate(next);
    const row = after.cycles.flatMap((c) => c.events).find((e) => e.kind === 'op' && e.op.id === candidate.id);
    return { next, after: row?.after ?? null, overdraws: newOverdraws(view!, after) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(candidate), l, view]);

  // Сколько доступно для «Всё» / «Макс»: текущий баланс (+ то, что уже списано этой операцией при правке)
  const own = op && op.type === type ? (opMath(op).d[from] < 0 ? -opMath(op).d[from] : 0) : 0;
  let avail = Math.max(0, view!.balance[from] + own);
  const stage = cv?.stages.find((s) => s.type === STAGE_OF[type]);
  if (!op && cv?.active && stage && STAGE_ORDER[base][0] === STAGE_OF[type] && stage.remaining > 0) avail = Math.min(avail, stage.remaining);
  const maxQty = type === 'buyMem' ? (price ? maxBuy(avail, price, fee < 100 ? fee : 0) : null) : avail;

  const set = (k: 'qty' | 'price' | 'col' | 'fee') => (v: string) =>
    setF((p) => {
      const n = { ...p, [k]: v };
      if (type === 'sellMem') {
        const q = parseField(n.qty);
        if (k === 'col') {
          n.manual = v !== '';
          const c = parseField(v);
          if (n.manual && q && c != null) n.price = fieldOf(roundCol(c / q), 'decimal');
        } else if (k === 'price') {
          n.manual = false;
          n.col = '';
        } else if (k === 'qty' && p.manual) {
          const c = parseField(n.col);
          if (q && c != null) n.price = fieldOf(roundCol(c / q), 'decimal');
        }
      }
      return n;
    });

  const switchType = (t: OpType) => {
    setType(t);
    setF(init(t));
  };

  const save = useCallback(async () => {
    if (!candidate || !preview || busy) return;
    setBusy(true);
    const saved: Op = { ...candidate, id: op?.id ?? newId() };
    const settings = { ...l.settings };
    if (type === 'sellCol') settings.sellFeePct = fee;
    if (type === 'sellMemAden') settings.directFeePct = fee;
    if (type === 'buyMem') settings.buyFeePct = fee;
    // прогноз из анализатора сохраняется в цикле вместе с первой подтверждённой операцией
    const fc = forecast ? { ...forecast, opId: saved.id } : null;
    const cycles = fc ? l.cycles.map((c) => (c.id === cycleId ? { ...c, forecasts: [...(c.forecasts ?? []), fc] } : c)) : l.cycles;
    const next: Ledger = { ...l, settings, cycles, ops: op ? l.ops.map((o) => (o.id === op.id ? saved : o)) : [...l.ops, saved] };
    const ok = await apply(next, { toast: op ? 'Операция изменена' : 'Операция записана', undo: true });
    setBusy(false);
    if (ok) onClose();
  }, [candidate, preview, busy, op, l, type, fee, apply, onClose, forecast, cycleId]);

  const colAuto = type === 'sellMem' && !f.manual && qty != null && price != null ? roundCol(qty * price) : null;

  return (
    <Modal
      title={op ? 'Редактирование операции' : 'Новая операция'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!candidate || busy} data-testid="op-save">
            {op ? 'Сохранить изменения' : 'Записать операцию'}
          </button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {draft && !op && (
          <div className="rounded-md border border-accent/40 bg-accent/[0.06] px-3 py-2 text-2xs leading-snug text-muted" data-testid="op-draft">
            Подставлено из анализатора маршрутов. Проверьте количество и цену — операция запишется только после подтверждения.
            {forecast && (
              <span className="num mt-1 block text-fg" data-testid="op-draft-forecast">
                Прогноз маршрута: выкуп {amt('mem', forecast.buyback)} ({fmtSigned(forecast.buyback - forecast.qty)}), прибыль цикла {amt('aden', forecast.profit, { plus: true })} — сохранится в цикле отдельно от факта.
              </span>
            )}
          </div>
        )}
        {!op && <TypePicker value={type} onChange={switchType} types={order} />}
        <div className="text-[13px] font-semibold" data-testid="op-title">
          {OP_LABEL[type]}
          {type === 'sellMem' && <span className="ml-2 text-2xs font-normal text-muted">без комиссии</span>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <NumField
              id="op-qty"
              label={type === 'sellCol' ? 'Количество CoL' : type === 'buyMem' ? 'Куплено MEM' : 'Продано MEM'}
              value={f.qty}
              onChange={set('qty')}
              opts={type === 'sellCol' ? COL_QTY : MEM_QTY}
              suffix={type === 'sellCol' ? 'CoL' : 'MEM'}
              error={errors.qty}
              autoFocus={!op}
              hint={
                maxQty != null && maxQty > 0 ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    <QuickFill label={type === 'buyMem' ? 'Макс' : 'Всё'} value={fmtDecimal(maxQty, 4)} onPick={() => set('qty')(fieldOf(maxQty, qtyKind(type)))} />
                    <span>
                      на балансе {amt(from, avail)}
                    </span>
                  </span>
                ) : (
                  <span>на балансе {amt(from, avail)}</span>
                )
              }
            />
          </div>
          <div className={type === 'sellMem' ? 'col-span-2 min-[380px]:col-span-1' : 'col-span-2'}>
            <NumField
              id="op-price"
              label={type === 'sellMem' ? 'Цена 1 MEM' : type === 'sellCol' ? 'Цена 1 CoL' : 'Цена 1 MEM'}
              value={f.price}
              onChange={set('price')}
              opts={type === 'sellMem' ? COL_PRICE : ADEN_PRICE}
              suffix={type === 'sellMem' ? 'CoL' : 'аден'}
              error={errors.price}
              hint={type === 'sellMem' && f.manual ? 'средняя: получено ÷ количество' : undefined}
            />
          </div>
          {type === 'sellMem' && (
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField
                id="op-col"
                label="Получено CoL"
                value={f.manual ? f.col : colAuto != null ? fieldOf(colAuto, 'decimal') : ''}
                onChange={set('col')}
                opts={COL_QTY}
                suffix="CoL"
                error={errors.col}
                placeholder="кол-во × цена"
                hint={f.manual ? 'введено вручную' : 'количество × цена'}
              />
            </div>
          )}
          {type !== 'sellMem' && (
            <div className="col-span-2">
              <NumField
                id="op-fee"
                label={type === 'sellCol' ? 'Комиссия продажи CoL' : type === 'sellMemAden' ? 'Комиссия прямой продажи MEM' : 'Комиссия покупки MEM'}
                value={f.fee}
                onChange={set('fee')}
                opts={FEE}
                suffix="%"
                error={errors.fee}
                hint={isSale(type) ? '% от суммы продажи' : '% от стоимости покупки'}
              />
            </div>
          )}
        </div>

        <WhenField id="op-date" value={date} onChange={setDate} nowLabel={op ? toDateTimeLocal(op.ts).replace('T', ' ') : cycle?.endTs != null ? 'время завершения цикла' : 'сейчас'} />

        <OpPreview type={type} m={m} after={preview?.after ?? null} fee={fee} qty={qty} />

        {preview && preview.overdraws.length > 0 && (
          <div className="rounded-md border border-warn/50 bg-warn/10 px-3 py-2 text-xs text-warn" role="alert" data-testid="op-overdraw">
            Не хватает активов: {preview.overdraws.map((o) => `баланс ${ASSET_NAME[o.asset]} станет ${amt(o.asset, o.value)}`).join(', ')}. Перед сохранением будет запрошено подтверждение.
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function OpPreview({ type, m, after, fee, qty }: { type: OpType; m: ReturnType<typeof opMath> | null; after: { mem: number; col: number; aden: number } | null; fee: number; qty: number | null }) {
  if (!m) return <div className="rounded-md border border-line bg-panel2/50 px-3 py-2.5 text-xs text-muted">Введите количество и цену — расчёт появится здесь.</div>;
  return (
    <div className="rounded-md border border-line bg-panel2/50 px-3 py-2.5" data-testid="op-preview">
      <dl className="text-xs">
        {type === 'sellMem' && (
          <>
            <KV k="Получено CoL" v={amt('col', m.col)} vClass="text-[17px] font-semibold text-fg" testId="pv-main" />
            <KV k="Средняя цена" v={`${fmtDecimal(qty ? m.col / qty : null, 4)} CoL за 1 MEM`} />
          </>
        )}
        {isSale(type) && (
          <>
            <KV k="Сумма продажи" v={amt('aden', m.gross)} testId="pv-gross" />
            <KV k={`Комиссия · ${fmtDecimal(fee, 2)}%`} v={amt('aden', -m.fee)} testId="pv-fee" />
            <KV k="Получено адены" v={amt('aden', m.net)} vClass="text-[17px] font-semibold text-fg" testId="pv-main" />
            {type === 'sellMemAden' && <KV k="За 1 MEM после комиссии" v={amt('aden', qty ? m.net / qty : null)} testId="pv-unit" />}
          </>
        )}
        {type === 'buyMem' && (
          <>
            <KV k="Стоимость покупки" v={amt('aden', m.gross)} testId="pv-gross" />
            <KV k={`Комиссия · ${fmtDecimal(fee, 2)}%`} v={amt('aden', m.fee, { plus: true })} testId="pv-fee" />
            <KV k="Всего потрачено" v={amt('aden', m.net)} vClass="text-[17px] font-semibold text-fg" testId="pv-main" />
            <KV k="1 MEM с комиссией" v={amt('aden', qty ? m.net / qty : null)} testId="pv-unit" />
          </>
        )}
      </dl>
      {after && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 border-t border-line/70 pt-2 text-2xs text-muted" data-testid="pv-after">
          <span>Баланс после:</span>
          {ASSETS.map((a) => (
            <span key={a} className={cx('num inline-flex items-center gap-1', after[a] < -1e-9 && 'font-semibold text-down')}>
              <AssetDot asset={a} />
              {amt(a, after[a])}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────── Пополнение и вывод ─────────

export function FlowForm({ cycleId, flow, kind: initialKind = 'withdraw', onClose }: { cycleId: string; flow?: Flow; kind?: FlowKind; onClose: () => void }) {
  const { ledger, view, apply } = useLedger();
  const l = ledger!;
  const cycle = l.cycles.find((c) => c.id === cycleId);
  const [kind, setKind] = useState<FlowKind>(flow?.kind ?? initialKind);
  const [asset, setAsset] = useState<Asset>(flow?.asset ?? 'aden');
  const [amount, setAmount] = useState(flow ? fieldOf(flow.amount, flow.asset === 'col' ? 'decimal' : 'int') : '');
  const [cost, setCost] = useState(flow?.unitCost ? fieldOf(flow.unitCost, 'int') : '');
  const [date, setDate] = useState(flow ? toDateTimeLocal(flow.ts) : '');
  const [busy, setBusy] = useState(false);

  const n = parseField(amount);
  const c = parseField(cost);
  const ts = resolveTs(date, flow?.ts ?? null, cycle?.endTs ?? Date.now());
  const valid = n != null && n > 0 && ts != null && (c == null || c > 0);
  const candidate: Flow | null = valid ? { id: flow?.id ?? 'new', cycleId, ts: ts!, kind, asset, amount: n!, ...(kind === 'deposit' && asset !== 'aden' && c ? { unitCost: c } : {}) } : null;
  const own = flow && flow.kind === 'withdraw' && flow.asset === asset ? flow.amount : 0;
  const avail = Math.max(0, view!.balance[asset] + own);

  const preview = useMemo(() => {
    if (!candidate) return null;
    const next: Ledger = { ...l, flows: flow ? l.flows.map((x) => (x.id === flow.id ? candidate : x)) : [...l.flows, candidate] };
    const after = simulate(next);
    const row = after.cycles.flatMap((x) => x.events).find((e) => e.kind === 'flow' && e.flow.id === candidate.id);
    return { after: row?.after ?? null, overdraws: newOverdraws(view!, after) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(candidate), l, view]);

  const save = async () => {
    if (!candidate || busy) return;
    setBusy(true);
    const saved = { ...candidate, id: flow?.id ?? newId() };
    const next: Ledger = { ...l, flows: flow ? l.flows.map((x) => (x.id === flow.id ? saved : x)) : [...l.flows, saved] };
    const word = kind === 'deposit' ? 'Пополнение' : 'Вывод';
    const ok = await apply(next, { toast: flow ? `${word} изменено` : `${word} записано`, undo: true });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      title={flow ? 'Изменение движения капитала' : kind === 'deposit' ? 'Пополнение капитала' : 'Вывод из оборота'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!candidate || busy} data-testid="flow-save">
            {flow ? 'Сохранить' : kind === 'deposit' ? 'Внести' : 'Вывести'}
          </button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Segmented value={kind} onChange={setKind} label="Вид" options={[{ value: 'deposit', label: 'Пополнение' }, { value: 'withdraw', label: 'Вывод' }]} />
        <Segmented
          value={asset}
          onChange={(a) => {
            setAsset(a);
            setAmount('');
            setCost('');
          }}
          label="Актив"
          options={ASSETS.map((a) => ({ value: a, label: <span className="inline-flex items-center gap-1.5"><AssetDot asset={a} />{a === 'aden' ? 'Адена' : a === 'mem' ? 'MEM' : 'CoL'}</span> }))}
        />
        <NumField
          id="flow-amount"
          label="Количество"
          value={amount}
          onChange={setAmount}
          opts={qtyOpts(asset)}
          suffix={asset === 'aden' ? 'аден' : asset === 'mem' ? 'MEM' : 'CoL'}
          autoFocus={!flow}
          hint={
            kind === 'withdraw' && avail > 0 ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <QuickFill label="Всё" value={asset === 'col' ? fmtDecimal(avail, 4) : fmtAden(avail)} onPick={() => setAmount(fieldOf(avail, asset === 'col' ? 'decimal' : 'int'))} />
                <span>на балансе {amt(asset, avail)}</span>
              </span>
            ) : (
              <span>на балансе {amt(asset, view!.balance[asset])}</span>
            )
          }
        />
        {kind === 'deposit' && asset !== 'aden' && (
          <NumField id="flow-cost" label={`Цена приобретения 1 ${asset === 'mem' ? 'MEM' : 'CoL'} (если известна)`} value={cost} onChange={setCost} opts={ADEN_PRICE} suffix="аден" hint="Нужна, чтобы считать прибыль в адене после продажи" />
        )}
        <WhenField id="flow-date" value={date} onChange={setDate} nowLabel={flow ? toDateTimeLocal(flow.ts).replace('T', ' ') : cycle?.endTs != null ? 'время завершения цикла' : 'сейчас'} />
        <p className="rounded-md border border-line bg-panel2/50 px-3 py-2 text-2xs leading-snug text-muted">
          Пополнения и выводы хранятся отдельно и не считаются торговой прибылью или убытком. Прирост цикла считается без них.
        </p>
        {preview?.after && (
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-2xs text-muted">
            <span>Баланс после:</span>
            {ASSETS.map((a) => (
              <span key={a} className={cx('num inline-flex items-center gap-1', preview.after![a] < -1e-9 && 'font-semibold text-down')}>
                <AssetDot asset={a} />
                {amt(a, preview.after![a])}
              </span>
            ))}
          </div>
        )}
        {preview && preview.overdraws.length > 0 && (
          <div className="rounded-md border border-warn/50 bg-warn/10 px-3 py-2 text-xs text-warn" role="alert">
            Не хватает активов: баланс {ASSET_NAME[asset]} станет {amt(asset, preview.overdraws[0].value)}.
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ───────── Настройки цикла ─────────

/** Время начала и завершения цикла, начальный актив (порядок этапов). */
export function CycleMetaForm({ cycleId, onClose }: { cycleId: string; onClose: () => void }) {
  const { ledger, apply } = useLedger();
  const l = ledger!;
  const c = l.cycles.find((x) => x.id === cycleId)!;
  const [start, setStart] = useState(toDateTimeLocal(c.startTs));
  const [end, setEnd] = useState(c.endTs != null ? toDateTimeLocal(c.endTs) : '');
  const [base, setBase] = useState<Asset>(c.base);
  const startTs = resolveTs(start, c.startTs, c.startTs);
  const endTs = c.endTs != null ? resolveTs(end, c.endTs, c.endTs) : null;
  const bad = startTs == null || (c.endTs != null && (endTs == null || endTs < startTs));

  const save = async () => {
    if (bad) return;
    const next: Ledger = { ...l, cycles: l.cycles.map((x) => (x.id === cycleId ? { ...x, startTs: startTs!, endTs: c.endTs != null ? endTs : null, base } : x)) };
    if (await apply(next, { toast: 'Настройки цикла сохранены' })) onClose();
  };

  return (
    <Modal
      title="Настройки цикла"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={bad}>
            Сохранить
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label htmlFor="cm-start" className="lbl mb-1 block">
            Начало цикла
          </label>
          <input id="cm-start" type="datetime-local" className={cx('inp num h-10', startTs == null && 'inp-err')} value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        {c.endTs != null && (
          <div>
            <label htmlFor="cm-end" className="lbl mb-1 block">
              Завершение цикла
            </label>
            <input id="cm-end" type="datetime-local" className={cx('inp num h-10', bad && 'inp-err')} value={end} onChange={(e) => setEnd(e.target.value)} />
            {bad && <div className="mt-1 text-2xs text-down">Завершение раньше начала</div>}
          </div>
        )}
        <div>
          <div className="lbl mb-1">Начальный актив цикла</div>
          <Segmented value={base} onChange={setBase} label="Начальный актив" options={ASSETS.map((a) => ({ value: a, label: a === 'aden' ? 'Адена' : a === 'mem' ? 'MEM' : 'CoL' }))} />
          <p className="mt-1.5 text-2xs text-muted">Определяет порядок этапов и актив, по которому считается прирост. Операции не меняются.</p>
        </div>
      </div>
    </Modal>
  );
}
