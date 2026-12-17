// Экран текущего торгового цикла: начальная настройка, этапы, операции, завершение и следующий цикл.

import { useCallback, useMemo, useState } from 'react';
import { Icon } from '../components/icons';
import { LIMITS } from './calc';
import { CycleDetail, CycleNumbers, CycleReport, EventList, ResultBlock, StatusChip, basisText } from './CycleReport';
import { fmtDateTime, fmtDecimal, fmtDuration, fromDateTimeLocal, parseField, toDateTimeLocal, toField, type SanitizeOpts } from './format';
import { CycleMetaForm, FlowForm, OpForm } from './forms';
import { useLedger } from './LedgerContext';
import {
  ASSETS,
  ASSET_UNIT,
  OP_FROM,
  OP_TO,
  STAGE_ORDER,
  maxBuy,
  simulate,
  suggestBase,
  valueOf,
  type Asset,
  type Bal,
  type CycleView,
  type FlowKind,
  type Ledger,
  type LedgerView,
  type OpType,
  type Stage,
} from './ledger';
import type { Tab } from './MemApp';
import { ASSET_NAME, AssetDot, Delta, Pair, amt, lastOp } from './parts';
import { newId } from './storage';
import { KV, Modal, NumField, Panel, Progress, Segmented, cx, useNow } from './ui';

const MEM_QTY: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.qtyDigits };
const COL_QTY: SanitizeOpts = { kind: 'decimal', maxDigits: 9, maxFrac: 4 };
const ADEN: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.capitalDigits };
const PRICE: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.adenDigits };
const FEE: SanitizeOpts = { kind: 'decimal', maxDigits: 3, maxFrac: LIMITS.feeFrac };
const OPTS: Record<Asset, SanitizeOpts> = { mem: MEM_QTY, col: COL_QTY, aden: ADEN };

const assetName = (a: Asset) => (a === 'aden' ? 'Адена' : ASSET_UNIT[a]);
const field = (v: number, a: Asset) => toField(a === 'col' ? Math.round(v * 1e4) / 1e4 : v, a === 'col' ? 'decimal' : 'int');

export function CycleScreen({ go }: { go: (t: Tab) => void }) {
  const { ledger, view } = useLedger();
  if (!ledger || !view) return <Setup go={go} />;
  if (view.active) return <ActiveCycle cv={view.active} view={view} go={go} />;
  return <NextCycle view={view} />;
}

/** Порядок этапов: «1 MEM → CoL › 2 CoL → Адена › 3 Адена → MEM». */
function StageOrder({ base, className }: { base: Asset; className?: string }) {
  return (
    <ol className={cx('flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs', className)} data-testid="stage-order">
      {STAGE_ORDER[base].map((t, i) => (
        <li key={t} className="inline-flex items-center gap-1.5">
          {i > 0 && <span className="text-muted">›</span>}
          <span className="num text-muted">{i + 1}.</span>
          <Pair from={OP_FROM[t]} to={OP_TO[t]} />
        </li>
      ))}
    </ol>
  );
}

// ───────── Первый запуск ─────────

function Setup({ go }: { go: (t: Tab) => void }) {
  const { apply, calcInputs } = useLedger();
  const [f, setF] = useState({ mem: '', col: '', aden: '', memCost: '', buyFee: calcInputs.buyFeePct || '0', sellFee: calcInputs.sellFeePct || '0', directFee: '' });
  const [picked, setPicked] = useState<Asset | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const bal: Bal = { mem: parseField(f.mem) ?? 0, col: parseField(f.col) ?? 0, aden: parseField(f.aden) ?? 0 };
  const empty = bal.mem <= 0 && bal.col <= 0 && bal.aden <= 0;
  const base = picked && (empty || bal[picked] > 0) ? picked : empty ? 'mem' : suggestBase(bal);
  const memCost = parseField(f.memCost);
  const buyFee = parseField(f.buyFee) ?? 0;
  const sellFee = parseField(f.sellFee) ?? 0;
  // пусто — как у продажи CoL
  const directFee = parseField(f.directFee) ?? sellFee;
  const feeErr = (v: number) => (v >= 100 ? 'Комиссия должна быть меньше 100%' : null);
  const valid = !empty && buyFee < 100 && sellFee < 100 && directFee < 100 && (memCost == null || memCost > 0);

  const start = () => {
    if (!valid) return;
    const now = Date.now();
    const l: Ledger = {
      initial: { mem: bal.mem, col: bal.col, aden: bal.aden, memCost: bal.mem > 0 && memCost ? memCost : null },
      cycles: [{ id: newId(), startTs: now, endTs: null, base }],
      ops: [],
      flows: [],
      settings: { buyFeePct: buyFee, sellFeePct: sellFee, directFeePct: directFee, ref: { mem: null, col: null } },
    };
    apply(l, { toast: 'Цикл №1 начат' });
  };

  return (
    <main className="safe-main mx-auto max-w-[720px] space-y-3 p-3 sm:p-4">
      <Panel title="Начальный баланс">
        <p className="mb-3 text-[13px] leading-snug text-muted">
          Укажите, что сейчас у вас на руках. Цикл можно начать с любого актива — порядок этапов подстроится: MEM → CoL → Адена → MEM.
        </p>
        <div className="grid grid-cols-2 gap-3" data-nav-scope>
          <div className="col-span-2 min-[380px]:col-span-1">
            <NumField id="s-mem" label="MEM" value={f.mem} onChange={set('mem')} opts={MEM_QTY} suffix="MEM" placeholder="0" autoFocus />
          </div>
          <div className="col-span-2 min-[380px]:col-span-1">
            <NumField id="s-col" label="CoL" value={f.col} onChange={set('col')} opts={COL_QTY} suffix="CoL" placeholder="0" />
          </div>
          <div className="col-span-2">
            <NumField id="s-aden" label="Адена" value={f.aden} onChange={set('aden')} opts={ADEN} suffix="аден" placeholder="0" />
          </div>
          <div className="col-span-2">
            <NumField
              id="s-cost"
              label="Средняя цена покупки имеющихся MEM"
              value={f.memCost}
              onChange={set('memCost')}
              opts={PRICE}
              suffix="аден"
              placeholder="необязательно"
              hint="Если известна — будет считаться прибыль в адене. Если нет — показывается изменение количества MEM."
            />
          </div>
          <div className="col-span-2 min-[380px]:col-span-1">
            <NumField id="s-buyfee" label="Комиссия покупки MEM" value={f.buyFee} onChange={set('buyFee')} opts={FEE} suffix="%" error={feeErr(buyFee)} hint="% от стоимости" />
          </div>
          <div className="col-span-2 min-[380px]:col-span-1">
            <NumField id="s-sellfee" label="Комиссия продажи CoL" value={f.sellFee} onChange={set('sellFee')} opts={FEE} suffix="%" error={feeErr(sellFee)} hint="% от продажи" />
          </div>
          <div className="col-span-2 min-[380px]:col-span-1">
            <NumField
              id="s-directfee"
              label="Комиссия прямой продажи MEM"
              value={f.directFee}
              onChange={set('directFee')}
              opts={FEE}
              suffix="%"
              placeholder={f.sellFee || '0'}
              error={feeErr(directFee)}
              hint={f.directFee === '' ? 'как у продажи CoL' : '% от продажи MEM за адену'}
            />
          </div>
        </div>

        <div className="mt-4">
          <div className="lbl mb-1">Начать цикл с</div>
          <Segmented
            value={base}
            onChange={setPicked}
            label="Начальный актив"
            options={ASSETS.map((a) => ({ value: a, label: assetName(a), disabled: !empty && bal[a] <= 0 }))}
          />
          <StageOrder base={base} className="mt-2" />
        </div>

        <button type="button" className="btn btn-primary mt-4 h-10 w-full text-[14px]" onClick={start} disabled={!valid} data-testid="setup-start">
          Начать цикл №1
        </button>
        {empty && <p className="mt-2 text-center text-2xs text-muted">Укажите хотя бы один актив.</p>}
      </Panel>
      <p className="px-1 text-center text-2xs text-muted">
        Нужна только предварительная оценка сделки?{' '}
        <button type="button" className="text-accent underline" onClick={() => go('calc')}>
          Откройте калькулятор
        </button>
        . Расчёты в калькуляторе не меняют балансы.
      </p>
    </main>
  );
}

// ───────── Активный цикл ─────────

const STATE_LABEL: Record<Stage['state'], string> = { waiting: 'Ожидает', todo: 'Не начат', active: 'В процессе', done: 'Завершён' };
const ACTION_LABEL: Record<OpType, string> = { sellMem: 'Продать MEM за CoL', sellMemAden: 'За адену', sellCol: 'Продать CoL', buyMem: 'Купить MEM' };

function pendingText(s: Stage, view: LedgerView): string {
  if (s.type === 'sellMem') return `продать ${amt('mem', s.remaining)}`;
  if (s.type === 'sellCol') return `продать ${amt('col', s.remaining)}`;
  const q = view.lastBuy ? maxBuy(s.remaining, view.lastBuy.price, view.lastBuy.feePct) : null;
  return `потратить ${amt('aden', s.remaining)}${q ? ` (≈ ${amt('mem', q)})` : ''}`;
}

function StageCard({ s, i, cv, view, primary, onRecord, onRoutes }: { s: Stage; i: number; cv: CycleView; view: LedgerView; primary: boolean; onRecord: (t: OpType) => void; onRoutes: () => void }) {
  const unitFrom = s.from;
  let line1: string;
  let line2: string;
  let line3: string | null = null;
  if (s.type === 'sellMem') {
    line1 = `Продано ${amt('mem', s.processed)} из ${amt('mem', s.pool)}`;
    line2 = cv.memSold > 0 ? `За CoL: ${amt('mem', cv.memSold)} → ${amt('col', s.received)}${cv.avg.memCol != null ? ` · ср. ${fmtDecimal(cv.avg.memCol, 4)} CoL` : ''}` : `Получено ${amt('col', s.received)}`;
    if (s.direct && s.direct.mem > 0) line3 = `Напрямую: ${amt('mem', s.direct.mem)} → ${amt('aden', s.direct.aden)}${cv.avg.memAden != null ? ` · ср. ${amt('aden', cv.avg.memAden)}` : ''}`;
  } else if (s.type === 'sellCol') {
    line1 = `Продано ${amt('col', s.processed)} из ${amt('col', s.pool)}`;
    line2 = `Получено ${amt('aden', s.received)}${cv.avg.colGross != null ? ` · ср. ${amt('aden', cv.avg.colGross)}` : ''}`;
  } else {
    line1 = `Потрачено ${amt('aden', s.processed)} из ${amt('aden', s.pool)}`;
    line2 = `Выкуплено ${amt('mem', s.received)}${cv.avg.buyWithFee != null ? ` · ${amt('aden', cv.avg.buyWithFee)} за 1 с комиссией` : ''}`;
  }
  const rest =
    s.state === 'done' && s.pool <= 1e-9 && s.processed <= 1e-9
      ? 'не требуется'
      : s.state === 'done'
      ? s.remaining > 1e-9
        ? `остаток ${amt(unitFrom, s.remaining)} — ${s.from === 'aden' ? 'меньше цены 1 MEM' : 'меньше 1 шт.'}`
        : 'остатка нет'
      : s.state === 'waiting'
        ? 'ждёт предыдущий этап'
        : `осталось ${pendingText(s, view).replace(/^(продать|потратить) /, '')}`;
  const chip = s.state === 'done' ? 'bg-up/15 text-up ring-up/40' : s.state === 'active' ? 'bg-accent/15 text-accent ring-accent/40' : 'bg-panel2 text-muted ring-line';
  return (
    <li className={cx('rounded-md border px-3 py-2.5', primary ? 'border-accent/60 bg-accent/[0.05]' : 'border-line')} data-testid={`stage-${s.type}`} data-state={s.state}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-[13px] font-semibold">
          <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-panel2 text-2xs text-muted ring-1 ring-line">{i + 1}</span>
          <Pair from={s.from} to={s.to} />
        </div>
        <span className={cx('chip h-5 shrink-0 ring-1', chip)}>{STATE_LABEL[s.state]}</span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Progress value={s.progress} tone={s.state === 'done' ? 'up' : 'accent'} />
        <span className="num w-10 shrink-0 text-right text-2xs text-muted">{Math.round(s.progress * 100)}%</span>
      </div>
      <div className="num mt-1.5 space-y-0.5 text-xs">
        <div>{line1}</div>
        <div className="text-muted">{line2}</div>
        {line3 && (
          <div className="text-muted" data-testid="stage-direct">
            {line3}
          </div>
        )}
        <div className={cx(s.state === 'done' ? 'text-up' : s.state === 'waiting' ? 'text-muted' : 'text-warn')} data-testid="stage-rest">
          {rest}
        </div>
      </div>
      {s.state === 'done' ? (
        <button type="button" className="btn btn-ghost btn-sm -mb-1 mt-1 -ml-2" onClick={() => onRecord(s.type)} data-testid={`record-${s.type}`}>
          <Icon name="plus" size={14} />
          Ещё сделка
        </button>
      ) : s.type === 'sellMem' ? (
        <div className="mt-2 flex gap-2">
          <button type="button" className={cx('btn h-9 min-w-0 flex-[3]', primary && 'btn-primary')} onClick={() => onRecord('sellMem')} data-testid="record-sellMem">
            <Icon name="plus" size={14} />
            {ACTION_LABEL.sellMem}
          </button>
          <button type="button" className="btn h-9 min-w-0 flex-[2]" onClick={() => onRecord('sellMemAden')} data-testid="record-sellMemAden" title="Продажа MEM напрямую за адену">
            {ACTION_LABEL.sellMemAden}
          </button>
        </div>
      ) : (
        <button type="button" className={cx('btn mt-2 h-9 w-full', primary && 'btn-primary')} onClick={() => onRecord(s.type)} data-testid={`record-${s.type}`}>
          <Icon name="plus" size={14} />
          {ACTION_LABEL[s.type]}
        </button>
      )}
      {s.type === 'sellMem' && s.state !== 'done' && (
        <button type="button" className="btn btn-ghost btn-sm -mb-1 mt-1 -ml-2 text-muted" onClick={onRoutes} data-testid="stage-routes">
          <Icon name="route" size={14} />
          Какой маршрут выгоднее?
        </button>
      )}
    </li>
  );
}

function BalanceCard({ cv, view }: { cv: CycleView; view: LedgerView }) {
  const { ledger } = useLedger();
  const ref = ledger!.settings.ref;
  const value = ref.mem != null || ref.col != null ? valueOf(view.balance, ref) : null;
  return (
    <Panel title="Баланс" bodyClass="">
      <div className="grid grid-cols-1 divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {ASSETS.map((a) => (
          <div key={a} className="flex items-baseline justify-between gap-3 px-3 py-2.5 sm:block" data-testid={`balance-${a}`}>
            <div className="flex items-center gap-1.5 text-xs text-muted">
              <AssetDot asset={a} />
              {assetName(a)}
            </div>
            <div className="text-right sm:text-left">
              <div className={cx('num text-[18px] font-semibold leading-tight sm:mt-1', view.balance[a] < -1e-9 && 'text-down')} data-testid={`balance-${a}-value`}>
                {amt(a, view.balance[a])}
              </div>
              <div className="num text-2xs text-muted">
                в начале {amt(a, cv.start[a])} · <Delta asset={a} v={cv.trade[a]} />
              </div>
            </div>
          </div>
        ))}
      </div>
      {(view.memCost != null || value != null) && (
        <dl className="border-t border-line px-3 py-2 text-xs">
          {view.memCost != null && <KV k="Себестоимость 1 MEM на руках" v={amt('aden', view.memCost)} />}
          {value != null && <KV k="Капитал по справочным ценам" v={amt('aden', value)} testId="capital-value" />}
        </dl>
      )}
    </Panel>
  );
}

function ActiveCycle({ cv, view, go }: { cv: CycleView; view: LedgerView; go: (t: Tab) => void }) {
  const { ledger, apply } = useLedger();
  const now = useNow(30000);
  const [opType, setOpType] = useState<OpType | null>(null);
  const [flowKind, setFlowKind] = useState<FlowKind | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [meta, setMeta] = useState(false);
  const closeOp = useCallback(() => setOpType(null), []);
  const closeFlow = useCallback(() => setFlowKind(null), []);
  const closeFinish = useCallback(() => setFinishing(false), []);
  const closeMeta = useCallback(() => setMeta(false), []);

  const firstOpen = cv.stages.find((s) => s.state === 'todo' || s.state === 'active');
  const allDone = cv.opCount > 0 && cv.pending.length === 0;
  const canCancel = cv.events.length === 0 && cv.no > 1;

  const cancelCycle = () => {
    const l = ledger!;
    apply({ ...l, cycles: l.cycles.filter((c) => c.id !== cv.cycle.id) }, { toast: `Цикл №${cv.no} отменён`, undo: true });
  };

  return (
    <main className="safe-main mx-auto max-w-[1280px] p-3 sm:p-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-3">
      <div className="min-w-0 space-y-3">
        <section className="panel px-3 py-3" data-testid="cycle-header">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[20px] font-semibold leading-tight" data-testid="cycle-no">
                  Цикл №{cv.no}
                </h2>
                <span className="chip h-5 bg-info/15 text-info ring-1 ring-info/40">идёт</span>
              </div>
              <div className="num mt-1 text-xs text-muted">
                Начат {fmtDateTime(cv.cycle.startTs)} · <span data-testid="cycle-duration">{fmtDuration(now - cv.cycle.startTs)}</span>
              </div>
            </div>
            <button type="button" className={cx('btn h-9 shrink-0', allDone ? 'btn-primary' : '')} onClick={() => setFinishing(true)} data-testid="finish-open">
              Завершить цикл
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <StageOrder base={cv.base} />
            <div className="flex gap-1">
              <button type="button" className="btn btn-ghost btn-sm text-muted" onClick={() => setMeta(true)}>
                <Icon name="edit" size={13} />
                Настроить
              </button>
              {canCancel && (
                <button type="button" className="btn btn-ghost btn-sm text-muted hover:text-down" onClick={cancelCycle} data-testid="cycle-cancel">
                  Отменить цикл
                </button>
              )}
            </div>
          </div>
        </section>

        {view.overdraws.length > 0 && (
          <div className="rounded-md border border-down/50 bg-down/10 px-3 py-2 text-xs text-down" role="alert" data-testid="overdraw-banner">
            <b>Отрицательный баланс.</b> Проверьте операции: {view.overdraws.slice(0, 3).map((o) => `цикл №${o.cycleNo}, ${ASSET_NAME[o.asset]} ${amt(o.asset, o.value)}`).join('; ')}
            {view.overdraws.length > 3 ? ' …' : ''}
          </div>
        )}

        <BalanceCard cv={cv} view={view} />

        <Panel title="Этапы цикла" actions={<span className="text-2xs text-muted">{allDone ? 'все этапы завершены' : cv.opCount ? 'можно вести параллельно' : 'начните с первого этапа'}</span>}>
          {cv.pending.length > 0 && cv.opCount > 0 && (
            <p className="mb-2 text-xs text-muted" data-testid="pending-summary">
              Осталось: {cv.pending.map((s) => pendingText(s, view)).join(', ')}.
            </p>
          )}
          {allDone && (
            <p className="mb-2 rounded-md border border-up/40 bg-up/10 px-3 py-2 text-xs text-up" data-testid="all-done">
              Все этапы завершены — можно завершать цикл.
            </p>
          )}
          <ol className="grid grid-cols-1 gap-2 xl:grid-cols-3">
            {cv.stages.map((s, i) => (
              <StageCard key={s.type} s={s} i={i} cv={cv} view={view} primary={s === firstOpen} onRecord={setOpType} onRoutes={() => go('routes')} />
            ))}
          </ol>
        </Panel>
      </div>

      <div className="mt-3 min-w-0 space-y-3 lg:mt-0">
        <Panel
          title={`Операции цикла · ${cv.events.length}`}
          bodyClass=""
          actions={
            <button type="button" className="btn btn-sm" onClick={() => setOpType(firstOpen?.type ?? cv.stages[0].type)} data-testid="op-add">
              <Icon name="plus" size={14} />
              Операция
            </button>
          }
        >
          <EventList cv={cv} onAdd={() => setOpType(cv.stages[0].type)} />
        </Panel>

        <Panel title="Итоги цикла">
          <CycleNumbers cv={{ ...cv, durationMs: now - cv.cycle.startTs }} />
          <dl className="mt-3 border-t border-line/70 pt-2 text-xs">
            <KV k="Реализованная прибыль" v={cv.realized.profit != null ? amt('aden', cv.realized.profit, { plus: true }) + (cv.realized.partial ? '*' : '') : cv.colSold > 0 || cv.memSoldDirect > 0 ? 'себестоимость неизвестна' : '—'} testId="active-realized" />
            <KV k={`Прирост ${ASSET_UNIT[cv.base]} на сейчас`} v={<Delta asset={cv.base} v={cv.baseGrowth} />} />
          </dl>
        </Panel>

        <Panel title="Капитал">
          <p className="text-2xs leading-snug text-muted">Пополнения и выводы хранятся отдельно и не считаются торговой прибылью или убытком.</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn h-9 flex-1" onClick={() => setFlowKind('deposit')} data-testid="flow-deposit">
              Пополнить
            </button>
            <button type="button" className="btn h-9 flex-1" onClick={() => setFlowKind('withdraw')} data-testid="flow-withdraw">
              Вывести
            </button>
          </div>
          {ASSETS.some((a) => cv.deposits[a] || cv.withdrawals[a]) && (
            <dl className="mt-2 text-xs">
              {ASSETS.filter((a) => cv.deposits[a]).map((a) => (
                <KV key={`d${a}`} k={`Внесено ${ASSET_NAME[a]}`} v={amt(a, cv.deposits[a], { plus: true })} />
              ))}
              {ASSETS.filter((a) => cv.withdrawals[a]).map((a) => (
                <KV key={`w${a}`} k={`Выведено ${ASSET_NAME[a]}`} v={amt(a, -cv.withdrawals[a])} />
              ))}
            </dl>
          )}
        </Panel>
      </div>

      {opType && <OpForm cycleId={cv.cycle.id} type={opType} onClose={closeOp} />}
      {flowKind && <FlowForm cycleId={cv.cycle.id} kind={flowKind} onClose={closeFlow} />}
      {finishing && <FinishModal cv={cv} onClose={closeFinish} />}
      {meta && <CycleMetaForm cycleId={cv.cycle.id} onClose={closeMeta} />}
    </main>
  );
}

// ───────── Завершение цикла ─────────

/** Цены последних сделок как справочные: MEM — цена покупки, CoL — цена продажи. */
function lastPrices(l: Ledger): { mem: number | null; col: number | null } {
  return { mem: lastOp(l, 'buyMem')?.price ?? null, col: lastOp(l, 'sellCol')?.price ?? null };
}

function FinishModal({ cv, onClose }: { cv: CycleView; onClose: () => void }) {
  const { ledger, view, apply } = useLedger();
  const l = ledger!;
  const [refMem, setRefMem] = useState(l.settings.ref.mem != null ? toField(l.settings.ref.mem, 'int') : '');
  const [refCol, setRefCol] = useState(l.settings.ref.col != null ? toField(l.settings.ref.col, 'int') : '');
  const [end, setEnd] = useState('');
  const endTs = end === '' ? Date.now() : fromDateTimeLocal(end);
  const ref = { mem: parseField(refMem) || null, col: parseField(refCol) || null };
  const badEnd = endTs == null || endTs < cv.cycle.startTs;

  const next = useMemo<Ledger>(
    () => ({ ...l, cycles: l.cycles.map((c) => (c.id === cv.cycle.id ? { ...c, endTs: badEnd ? Date.now() : endTs!, ref } : c)), settings: { ...l.settings, ref } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [l, cv.cycle.id, endTs, badEnd, ref.mem, ref.col],
  );
  const final = useMemo(() => simulate(next).cycles.find((c) => c.cycle.id === cv.cycle.id)!, [next, cv.cycle.id]);
  const lp = lastPrices(l);

  const finish = async () => {
    if (badEnd) return;
    if (await apply(next, { toast: `Цикл №${cv.no} завершён` })) onClose();
  };

  return (
    <Modal
      title={`Завершение цикла №${cv.no}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className={cx('btn', cv.pending.length || !cv.opCount ? 'border-warn bg-warn text-black hover:brightness-110' : 'btn-primary')} onClick={finish} disabled={badEnd} data-testid="finish-confirm">
            {cv.pending.length || !cv.opCount ? 'Завершить всё равно' : 'Завершить цикл'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {(cv.pending.length > 0 || cv.opCount === 0 || (view?.overdraws.length ?? 0) > 0) && (
          <div className="rounded-md border border-warn/50 bg-warn/10 px-3 py-2.5 text-[13px] text-warn" role="alert" data-testid="finish-warning">
            <b>Есть незавершённые операции.</b>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
              {cv.opCount === 0 && <li>В цикле нет ни одной операции.</li>}
              {cv.pending.map((s) => (
                <li key={s.type} className="num">
                  {s.type === 'sellCol' ? 'Непроданные CoL: ' : s.type === 'sellMem' ? 'Непроданные MEM: ' : 'Непотраченная адена: '}
                  {amt(s.from, s.remaining)}
                </li>
              ))}
              {view!.overdraws.length > 0 && <li>Есть отрицательный баланс — проверьте операции.</li>}
            </ul>
            <div className="mt-1.5 text-xs text-warn/90">Остатки перейдут в следующий цикл как его начальный баланс.</div>
          </div>
        )}

        <div>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
            <span className="lbl">Справочные цены (для оценки капитала)</span>
            {(lp.mem != null || lp.col != null) && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  if (lp.mem != null) setRefMem(toField(lp.mem, 'int'));
                  if (lp.col != null) setRefCol(toField(lp.col, 'int'));
                }}
              >
                Цены последних сделок
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="ref-mem" label="1 MEM" value={refMem} onChange={setRefMem} opts={PRICE} suffix="аден" placeholder="не указана" />
            </div>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="ref-col" label="1 CoL" value={refCol} onChange={setRefCol} opts={PRICE} suffix="аден" placeholder="не указана" />
            </div>
          </div>
          <div className="mt-2">
            <label htmlFor="finish-end" className="lbl mb-1 block">
              Время завершения
            </label>
            <input id="finish-end" type="datetime-local" className={cx('inp num h-10', end !== '' && badEnd && 'inp-err')} value={end === '' ? toDateTimeLocal(Date.now()) : end} onChange={(e) => setEnd(e.target.value)} />
            {end !== '' && badEnd && <div className="mt-1 text-2xs text-down">Раньше начала цикла</div>}
          </div>
        </div>

        <CycleReport cv={final} />
      </div>
    </Modal>
  );
}

// ───────── Следующий цикл ─────────

function NextCycle({ view }: { view: LedgerView }) {
  const { ledger, apply } = useLedger();
  const l = ledger!;
  const last = view.last!;
  const [mode, setMode] = useState<'reinvest' | 'withdraw'>('reinvest');
  const [w, setW] = useState<Record<Asset, string>>({ mem: '', col: '', aden: '' });
  const [picked, setPicked] = useState<Asset | null>(null);
  const [detail, setDetail] = useState(false);
  const closeDetail = useCallback(() => setDetail(false), []);

  const out: Bal = { mem: mode === 'withdraw' ? parseField(w.mem) ?? 0 : 0, col: mode === 'withdraw' ? parseField(w.col) ?? 0 : 0, aden: mode === 'withdraw' ? parseField(w.aden) ?? 0 : 0 };
  const after: Bal = { mem: view.balance.mem - out.mem, col: Math.round((view.balance.col - out.col) * 1e4) / 1e4, aden: view.balance.aden - out.aden };
  const tooMuch = ASSETS.filter((a) => after[a] < -1e-9);
  const base = picked && after[picked] > 0 ? picked : suggestBase(after, last.base);
  const empty = ASSETS.every((a) => after[a] <= 1e-9);

  const start = async () => {
    if (tooMuch.length || empty) return;
    const now = Date.now();
    const id = newId();
    const flows = ASSETS.filter((a) => out[a] > 0).map((a) => ({ id: newId(), cycleId: id, ts: now, kind: 'withdraw' as const, asset: a, amount: out[a] }));
    await apply({ ...l, cycles: [...l.cycles, { id, startTs: now, endTs: null, base }], flows: [...l.flows, ...flows] }, { toast: `Цикл №${last.no + 1} начат` });
  };

  const reopen = () => {
    apply({ ...l, cycles: l.cycles.map((c) => (c.id === last.cycle.id ? { ...c, endTs: null } : c)) }, { toast: `Цикл №${last.no} снова в работе`, undo: true });
  };

  return (
    <main className="safe-main mx-auto max-w-[1280px] p-3 sm:p-4 lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start lg:gap-3">
      <Panel
        title={`Цикл №${last.no} завершён`}
        actions={
          <button type="button" className="btn btn-sm" onClick={() => setDetail(true)} data-testid="last-detail">
            Все операции
          </button>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">
          <StatusChip cv={last} />
          {last.result && <span>{basisText(last)}</span>}
          <span className="num">· {fmtDuration(last.durationMs)}</span>
        </div>
        <ResultBlock cv={last} />
      </Panel>

      <div className="mt-3 space-y-3 lg:mt-0">
        <Panel title={`Следующий цикл №${last.no + 1}`}>
          <div className="lbl mb-1">Переносится из цикла №{last.no}</div>
          <dl className="text-[13px]" data-testid="carry">
            {ASSETS.map((a) => (
              <KV key={a} k={<span className="inline-flex items-center gap-1.5"><AssetDot asset={a} />{assetName(a)}</span>} v={amt(a, view.balance[a])} vClass="font-semibold" testId={`carry-${a}`} />
            ))}
          </dl>

          <div className="mt-3">
            <Segmented
              value={mode}
              onChange={setMode}
              label="Прибыль"
              options={[
                { value: 'reinvest', label: 'Реинвестировать всё' },
                { value: 'withdraw', label: 'Вывести часть' },
              ]}
            />
          </div>
          {mode === 'withdraw' && (
            <div className="mt-3 space-y-3" data-nav-scope>
              {ASSETS.map((a) => {
                const growth = last.trade[a];
                return (
                  <NumField
                    key={a}
                    id={`w-${a}`}
                    label={`Вывести ${ASSET_NAME[a]}`}
                    value={w[a]}
                    onChange={(v) => setW((p) => ({ ...p, [a]: v }))}
                    opts={OPTS[a]}
                    suffix={ASSET_UNIT[a]}
                    placeholder="0"
                    error={tooMuch.includes(a) ? `Больше, чем есть (${amt(a, view.balance[a])})` : null}
                    hint={
                      <span className="flex flex-wrap gap-1.5">
                        {growth > 1e-9 && growth <= view.balance[a] + 1e-9 && (
                          <button type="button" className="btn btn-sm h-6 px-1.5 text-2xs" onClick={() => setW((p) => ({ ...p, [a]: field(growth, a) }))}>
                            Прирост: {amt(a, growth)}
                          </button>
                        )}
                        {view.balance[a] > 0 && (
                          <button type="button" className="btn btn-sm h-6 px-1.5 text-2xs" onClick={() => setW((p) => ({ ...p, [a]: field(view.balance[a], a) }))}>
                            Всё: {amt(a, view.balance[a])}
                          </button>
                        )}
                      </span>
                    }
                  />
                );
              })}
              <p className="text-2xs text-muted">Вывод записывается отдельно и не уменьшает прибыль цикла.</p>
            </div>
          )}

          <div className="mt-3">
            <div className="lbl mb-1">Начать с</div>
            <Segmented value={base} onChange={setPicked} label="Начальный актив" options={ASSETS.map((a) => ({ value: a, label: assetName(a), disabled: after[a] <= 1e-9 }))} />
            <StageOrder base={base} className="mt-2" />
          </div>

          <button type="button" className="btn btn-primary mt-4 h-10 w-full text-[14px]" onClick={start} disabled={tooMuch.length > 0 || empty} data-testid="next-start">
            Начать цикл №{last.no + 1}
          </button>
          {empty && <p className="mt-2 text-center text-2xs text-muted">После вывода не останется активов для цикла.</p>}
        </Panel>
        <div className="text-center">
          <button type="button" className="btn btn-ghost btn-sm text-muted" onClick={reopen} data-testid="reopen">
            Вернуть цикл №{last.no} в работу
          </button>
        </div>
      </div>
      {detail && <CycleDetail cycleId={last.cycle.id} onClose={closeDetail} />}
    </main>
  );
}
