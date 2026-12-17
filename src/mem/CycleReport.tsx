// Итоговый отчёт цикла, список операций и подробности цикла.

import { useCallback, useState } from 'react';
import { Icon } from '../components/icons';
import { fmtAmount, fmtDateTime, fmtDecimal, fmtDuration, fmtPct, fmtShort } from './format';
import { FlowForm, OpForm } from './forms';
import { useLedger } from './LedgerContext';
import { ASSETS, ASSET_UNIT, OP_FROM, OP_LABEL, OP_TO, type CycleView, type EventRow, type Flow, type Op, type ResultBasis } from './ledger';
import { ASSET_NAME, AssetDot, Delta, Pair, amt } from './parts';
import { DeleteButton, EditButton, KV, Modal, Panel, cx, signTone, tone } from './ui';

export const BASIS_LABEL: Record<ResultBasis, string> = {
  realized: 'по реализованной прибыли',
  value: 'по оценке капитала',
  base: 'по приросту базового актива',
};

export function basisText(cv: CycleView): string {
  if (!cv.result) return '';
  return cv.result.basis === 'base' ? `по приросту ${ASSET_UNIT[cv.base]}` : BASIS_LABEL[cv.result.basis];
}

const STATUS_TEXT = { profit: 'Прибыльный цикл', loss: 'Убыточный цикл', even: 'Цикл без прибыли' } as const;

export function StatusChip({ cv, className }: { cv: CycleView; className?: string }) {
  const s = cv.result?.status ?? null;
  const t = tone(s);
  return (
    <span className={cx('chip h-6 px-2 text-[11px] uppercase ring-1', t.chip, className)} data-testid="cycle-status" title={cv.result ? basisText(cv) : undefined}>
      <span className={cx('h-1.5 w-1.5 rounded-full', t.dot)} />
      {s ? STATUS_TEXT[s] : cv.opCount ? 'Нет результата' : 'Нет операций'}
    </span>
  );
}

/** Начальный, конечный баланс и изменение по каждому активу. */
export function BalanceTable({ cv, endLabel }: { cv: CycleView; endLabel?: string }) {
  const hasFlows = ASSETS.some((a) => Math.abs(cv.flowsNet[a]) > 1e-9);
  return (
    <div className="overflow-x-auto">
      <table className="tbl" data-testid="balance-table">
        <thead>
          <tr>
            <th>Актив</th>
            <th className="text-right">Начало</th>
            {hasFlows && <th className="text-right" title="Пополнения − выводы">Ввод/вывод</th>}
            <th className="text-right">{endLabel ?? (cv.active ? 'Сейчас' : 'Конец')}</th>
            <th className="text-right" title="Изменение от торговли, без пополнений и выводов">Прирост</th>
          </tr>
        </thead>
        <tbody>
          {ASSETS.map((a) => (
            <tr key={a} data-testid={`bal-${a}`}>
              <td>
                <span className="inline-flex items-center gap-1.5">
                  <AssetDot asset={a} />
                  {a === 'aden' ? 'Адена' : ASSET_UNIT[a]}
                </span>
                {a === 'aden' && <span className="ml-1 text-2xs text-muted">аден</span>}
              </td>
              <td className="num text-right">{fmtAmount(a, cv.start[a])}</td>
              {hasFlows && <td className="num text-right text-muted">{Math.abs(cv.flowsNet[a]) > 1e-9 ? fmtAmount(a, cv.flowsNet[a], { plus: true }) : '—'}</td>}
              <td className={cx('num text-right font-semibold', cv.end[a] < -1e-9 && 'text-down')}>{fmtAmount(a, cv.end[a])}</td>
              <td className="text-right">
                <Delta asset={a} v={cv.trade[a]} bare />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Главные итоги: прирост базового актива, реализованная прибыль, оценка капитала — раздельно. */
export function ResultBlock({ cv }: { cv: CycleView }) {
  const b = cv.base;
  const r = cv.realized;
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="rounded-md border border-line bg-panel2/40 px-3 py-2.5">
          <div className="lbl">Прирост {ASSET_UNIT[b]}</div>
          <div className={cx('num mt-1 text-[22px] font-semibold leading-tight', signTone(Math.abs(cv.baseGrowth) < 1e-9 ? 0 : cv.baseGrowth))} data-testid="r-growth">
            {amt(b, cv.baseGrowth, { plus: true })}
          </div>
          <div className={cx('num text-xs', signTone(cv.baseGrowthPct))} data-testid="r-growth-pct">
            {fmtPct(cv.baseGrowthPct, { plus: true })} <span className="text-muted">от {amt(b, cv.baseCapital)}</span>
          </div>
        </div>
        <div className="rounded-md border border-line bg-panel2/40 px-3 py-2.5">
          <div className="lbl">Реализованная прибыль</div>
          {r.profit != null ? (
            <>
              <div className={cx('num mt-1 text-[22px] font-semibold leading-tight', signTone(Math.round(r.profit)))} data-testid="r-realized">
                {amt('aden', r.profit, { plus: true })}
              </div>
              <div className="num text-xs text-muted">
                {fmtPct(r.roiPct, { plus: true })} к себестоимости {r.partial && <span className="text-warn">· только по части с известной себестоимостью</span>}
              </div>
            </>
          ) : (
            <>
              <div className="mt-1 text-[22px] font-semibold leading-tight text-muted" data-testid="r-realized">
                —
              </div>
              <div className="text-xs text-muted">{cv.colSold > 0 ? 'себестоимость проданных MEM неизвестна' : 'CoL ещё не продавались'}</div>
            </>
          )}
        </div>
        <div className="rounded-md border border-line bg-panel2/40 px-3 py-2.5">
          <div className="lbl">Стоимость прироста капитала</div>
          {cv.value ? (
            <>
              <div className={cx('num mt-1 text-[22px] font-semibold leading-tight', signTone(Math.round(cv.value.growth)))} data-testid="r-value">
                {amt('aden', cv.value.growth, { plus: true })}
              </div>
              <div className="num text-xs text-muted">
                {fmtPct(cv.value.roiPct, { plus: true })} · MEM {cv.value.ref.mem != null ? amt('aden', cv.value.ref.mem) : '—'}, CoL {cv.value.ref.col != null ? amt('aden', cv.value.ref.col) : '—'}
              </div>
            </>
          ) : (
            <>
              <div className="mt-1 text-[22px] font-semibold leading-tight text-muted" data-testid="r-value">
                —
              </div>
              <div className="text-xs text-muted">укажите справочные цены MEM и CoL</div>
            </>
          )}
        </div>
      </div>
      <p className="text-2xs leading-snug text-muted">
        Реализованная прибыль — фактический результат продаж относительно себестоимости. Стоимость прироста — оценка изменения количества активов по справочным ценам. Это разные взгляды на один результат: складывать их нельзя.
      </p>
    </div>
  );
}

/** Объёмы, средние цены и комиссии цикла. */
export function CycleNumbers({ cv }: { cv: CycleView }) {
  const direct = cv.memSoldDirect > 0;
  return (
    <div className={cx('grid grid-cols-1 gap-x-6 gap-y-3 text-xs', direct ? 'sm:grid-cols-2 2xl:grid-cols-4' : 'sm:grid-cols-3')}>
      <dl>
        <div className="lbl mb-1">
          <Pair from="mem" to="col" />
        </div>
        <KV k="Продано MEM" v={amt('mem', cv.memSold)} testId="n-mem-sold" />
        <KV k="Получено CoL" v={amt('col', cv.colFromMem)} testId="n-col-received" />
        <KV k="Средняя цена" v={cv.avg.memCol != null ? `${fmtDecimal(cv.avg.memCol, 4)} CoL` : '—'} testId="n-avg-memcol" />
      </dl>
      {direct && (
        <dl data-testid="n-direct">
          <div className="lbl mb-1">
            <Pair from="mem" to="aden" /> <span className="normal-case tracking-normal">напрямую</span>
          </div>
          <KV k="Продано MEM" v={amt('mem', cv.memSoldDirect)} testId="n-mem-direct" />
          <KV k="Получено адены" v={amt('aden', cv.directNet)} testId="n-direct-net" />
          <KV k="Средняя цена" v={amt('aden', cv.avg.memAden)} testId="n-avg-direct" />
          <KV k="После комиссии" v={amt('aden', cv.avg.memAdenNet)} />
          <KV k="Комиссия продажи" v={amt('aden', cv.directFee)} testId="n-direct-fee" />
        </dl>
      )}
      <dl>
        <div className="lbl mb-1">
          <Pair from="col" to="aden" />
        </div>
        <KV k="Продано CoL" v={amt('col', cv.colSold)} testId="n-col-sold" />
        <KV k="Получено адены" v={amt('aden', cv.adenNet)} testId="n-aden-received" />
        <KV k="Средняя цена" v={amt('aden', cv.avg.colGross)} testId="n-avg-col" />
        <KV k="После комиссии" v={amt('aden', cv.avg.colNet)} />
        <KV k="Комиссия продажи" v={amt('aden', cv.sellFee)} testId="n-sell-fee" />
      </dl>
      <dl>
        <div className="lbl mb-1">
          <Pair from="aden" to="mem" />
        </div>
        <KV k="Потрачено адены" v={amt('aden', cv.adenSpent)} testId="n-aden-spent" />
        <KV k="Выкуплено MEM" v={amt('mem', cv.memBought)} testId="n-mem-bought" />
        <KV k="Средняя цена" v={amt('aden', cv.avg.buy)} testId="n-avg-buy" />
        <KV k="С комиссией" v={amt('aden', cv.avg.buyWithFee)} testId="n-avg-buy-fee" />
        <KV k="Комиссия покупки" v={amt('aden', cv.buyFee)} testId="n-buy-fee" />
      </dl>
      <dl className={cx('border-t border-line/70 pt-2 sm:grid sm:grid-cols-3 sm:gap-x-6', direct ? 'sm:col-span-2 2xl:col-span-4' : 'sm:col-span-3')}>
        <KV k="Всего комиссий" v={amt('aden', cv.fees)} vClass="font-semibold" testId="n-fees" />
        <KV k="Оборот" v={amt('aden', cv.turnover)} />
        <KV k="Продолжительность" v={fmtDuration(cv.durationMs)} />
      </dl>
    </div>
  );
}

const ROUTE_NAME = { col: 'через CoL', direct: 'напрямую за адену' } as const;

/** Прогноз анализатора маршрутов рядом с фактическим результатом — они не смешиваются. */
export function ForecastBlock({ cv }: { cv: CycleView }) {
  const list = cv.forecasts;
  // Итог прогнозов: стоимость обратного выкупа каждого = выручка − прибыль
  const sum = list.reduce((a, f) => ({ qty: a.qty + f.qty, net: a.net + f.net, buyback: a.buyback + f.buyback, profit: a.profit + f.profit, cost: a.cost + (f.net - f.profit) }), { qty: 0, net: 0, buyback: 0, profit: 0, cost: 0 });
  const roi = list.length > 1 ? (sum.cost > 0 ? (sum.profit / sum.cost) * 100 : null) : list[0].roiPct;
  const one = list.length === 1 ? list[0] : null;
  return (
    <div className="rounded-md border border-dashed border-line px-3 py-2.5 text-xs" data-testid="forecast">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="lbl">{one ? `Прогноз анализатора · маршрут ${ROUTE_NAME[one.route]}` : `Прогнозы анализатора · ${list.length}`}</span>
        {one && <span className="num text-2xs text-muted">{fmtDateTime(one.ts)}</span>}
      </div>
      {!one && (
        <ul className="mt-1 space-y-0.5 text-2xs text-muted" data-testid="fc-list">
          {list.map((f) => (
            <li key={f.opId} className="num flex flex-wrap justify-between gap-x-3">
              <span>
                {fmtDateTime(f.ts)} · {ROUTE_NAME[f.route]} · {amt('mem', f.qty)}
              </span>
              <span>
                {amt('aden', f.net)} → {amt('mem', f.buyback)} · <span className={signTone(Math.round(f.profit))}>{amt('aden', f.profit, { plus: true })}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <dl className="mt-1 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        <div>
          <div className="mb-0.5 text-2xs font-medium text-muted">{one ? 'Прогноз по ценам на момент анализа' : 'Прогноз, всего по перенесённым сделкам'}</div>
          <KV k={`Выручка за ${amt('mem', sum.qty)}`} v={amt('aden', sum.net)} testId="fc-net" />
          <KV k="Выкуп" v={`${amt('mem', sum.buyback)} (${fmtAmount('mem', sum.buyback - sum.qty, { plus: true })})`} testId="fc-buyback" />
          <KV k="Потенциальная прибыль" v={<span className={signTone(Math.round(sum.profit))}>{amt('aden', sum.profit, { plus: true })}{roi != null ? ` · ${fmtPct(roi, { plus: true })}` : ''}</span>} testId="fc-profit" />
        </div>
        <div className="mt-2 sm:mt-0">
          <div className="mb-0.5 text-2xs font-medium text-muted">Факт по операциям цикла</div>
          <KV k={`Прирост ${ASSET_UNIT[cv.base]}`} v={<Delta asset={cv.base} v={cv.baseGrowth} />} testId="fc-fact-growth" />
          <KV k="Реализованная прибыль" v={cv.realized.profit != null ? <span className={signTone(Math.round(cv.realized.profit))}>{amt('aden', cv.realized.profit, { plus: true })}{cv.realized.partial ? '*' : ''}</span> : '—'} />
          {cv.value && <KV k="Стоимость прироста" v={<span className={signTone(Math.round(cv.value.growth))}>{amt('aden', cv.value.growth, { plus: true })}</span>} />}
        </div>
      </dl>
      <p className="mt-1.5 text-2xs leading-snug text-muted">Прогноз не является гарантированной прибылью: цены могут измениться до завершения цикла. Прогноз и факт показаны раздельно и не суммируются.</p>
    </div>
  );
}

/** Полный отчёт цикла. */
export function CycleReport({ cv }: { cv: CycleView }) {
  return (
    <div className="space-y-4" data-testid="cycle-report">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <StatusChip cv={cv} />
        {cv.result && <span>{basisText(cv)}</span>}
      </div>
      <ResultBlock cv={cv} />
      {cv.forecasts.length > 0 && <ForecastBlock cv={cv} />}
      <BalanceTable cv={cv} />
      <CycleNumbers cv={cv} />
    </div>
  );
}

// ───────── Операции ─────────

function OpLine({ e }: { e: Extract<EventRow, { kind: 'op' }> }) {
  const { op, m } = e;
  if (op.type === 'sellMem')
    return (
      <>
        <span>
          {amt('mem', op.qty)} × {fmtDecimal(op.qty ? m.col / op.qty : null, 4)} CoL
        </span>
        <span className="font-semibold text-fg">{amt('col', m.col, { plus: true })}</span>
      </>
    );
  if (op.type === 'sellCol' || op.type === 'sellMemAden')
    return (
      <>
        <span>
          {amt(op.type === 'sellCol' ? 'col' : 'mem', op.qty)} × {amt('aden', op.price)}
          {op.feePct > 0 && <span className="text-muted"> − {fmtDecimal(op.feePct, 2)}% ({amt('aden', m.fee)})</span>}
        </span>
        <span className="font-semibold text-fg">{amt('aden', m.net, { plus: true })}</span>
      </>
    );
  return (
    <>
      <span>
        {amt('mem', op.qty)} × {amt('aden', op.price)}
        {op.feePct > 0 && <span className="text-muted"> + {fmtDecimal(op.feePct, 2)}% ({amt('aden', m.fee)})</span>}
      </span>
      <span className="font-semibold text-fg">{amt('aden', -m.net)}</span>
    </>
  );
}

/** Операции, пополнения и выводы цикла с правкой и удалением. */
export function EventList({ cv, newestFirst = true, onAdd }: { cv: CycleView; newestFirst?: boolean; onAdd?: () => void }) {
  const { ledger, apply } = useLedger();
  const [editOp, setEditOp] = useState<Op | null>(null);
  const [editFlow, setEditFlow] = useState<Flow | null>(null);
  const closeOp = useCallback(() => setEditOp(null), []);
  const closeFlow = useCallback(() => setEditFlow(null), []);
  const rows = newestFirst ? [...cv.events].reverse() : cv.events;

  const del = (e: EventRow) => {
    const l = ledger!;
    const next = e.kind === 'op' ? { ...l, ops: l.ops.filter((o) => o.id !== e.op.id) } : { ...l, flows: l.flows.filter((f) => f.id !== e.flow.id) };
    apply(next, { toast: e.kind === 'op' ? 'Операция удалена' : 'Запись удалена', undo: true });
  };

  if (!rows.length)
    return (
      <div className="px-3 py-6 text-center text-xs text-muted">
        Операций пока нет.
        {onAdd && (
          <>
            {' '}
            <button type="button" className="text-accent underline" onClick={onAdd}>
              Записать первую
            </button>
          </>
        )}
      </div>
    );

  return (
    <>
      <ul className="divide-y divide-line" data-testid="event-list">
        {rows.map((e) => {
          const key = e.kind === 'op' ? e.op.id : e.flow.id;
          const ts = e.kind === 'op' ? e.op.ts : e.flow.ts;
          const bad = e.overdraw.length > 0;
          return (
            <li key={key} className={cx('px-3 py-2', bad && 'bg-down/[0.06]')} data-testid="event-row">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-2xs text-muted">
                    <span className="num">{fmtShort(ts)}</span>
                    {e.kind === 'op' ? (
                      <span className="inline-flex items-center gap-1 font-medium text-fg/90" title={OP_LABEL[e.op.type]}>
                        <Pair from={OP_FROM[e.op.type]} to={OP_TO[e.op.type]} />
                      </span>
                    ) : (
                      <span className={cx('font-medium', e.flow.kind === 'deposit' ? 'text-info' : 'text-warn')}>
                        {e.flow.kind === 'deposit' ? 'Пополнение' : 'Вывод'} {ASSET_NAME[e.flow.asset]}
                      </span>
                    )}
                    {e.kind === 'op' && e.realized != null && (
                      <span className={cx('num', signTone(Math.round(e.realized)))}>
                        прибыль {amt('aden', e.realized, { plus: true })}
                        {e.coverage < 0.9999 ? '*' : ''}
                      </span>
                    )}
                  </div>
                  <div className="num mt-0.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
                    {e.kind === 'op' ? (
                      <OpLine e={e} />
                    ) : (
                      <>
                        <span>{e.flow.unitCost ? `по ${amt('aden', e.flow.unitCost)}` : e.flow.kind === 'deposit' ? 'внесено в оборот' : 'выведено из оборота'}</span>
                        <span className="font-semibold">{amt(e.flow.asset, e.flow.kind === 'deposit' ? e.flow.amount : -e.flow.amount, { plus: true })}</span>
                      </>
                    )}
                  </div>
                  {bad && (
                    <div className="mt-0.5 text-2xs font-medium text-down" data-testid="event-overdraw">
                      Отрицательный баланс: {e.overdraw.map((a) => `${ASSET_NAME[a]} ${amt(a, e.after[a])}`).join(', ')}
                    </div>
                  )}
                </div>
                <div className="-mr-1 flex shrink-0 gap-0.5">
                  <EditButton onClick={() => (e.kind === 'op' ? setEditOp(e.op) : setEditFlow(e.flow))} label="Редактировать операцию" />
                  <DeleteButton onDelete={() => del(e)} label={`Удалить запись от ${fmtDateTime(ts)}`} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {editOp && <OpForm cycleId={editOp.cycleId} op={editOp} onClose={closeOp} />}
      {editFlow && <FlowForm cycleId={editFlow.cycleId} flow={editFlow} onClose={closeFlow} />}
    </>
  );
}

/** Подробности любого цикла: отчёт и все операции. */
export function CycleDetail({ cycleId, onClose }: { cycleId: string; onClose: () => void }) {
  const { view } = useLedger();
  const cv = view?.cycles.find((c) => c.cycle.id === cycleId);
  const [adding, setAdding] = useState(false);
  const closeAdd = useCallback(() => setAdding(false), []);
  if (!cv) return null;
  return (
    <Modal title={`Цикл №${cv.no}`} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="num text-xs text-muted">
          {fmtDateTime(cv.cycle.startTs)} — {cv.cycle.endTs != null ? fmtDateTime(cv.cycle.endTs) : 'идёт'} · {fmtDuration(cv.durationMs)} · начат с {ASSET_UNIT[cv.base]}
        </div>
        <CycleReport cv={cv} />
        <Panel
          title={`Операции · ${cv.events.length}`}
          bodyClass=""
          actions={
            <button type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} />
              Добавить
            </button>
          }
        >
          <EventList cv={cv} newestFirst={false} />
        </Panel>
      </div>
      {adding && <OpForm cycleId={cv.cycle.id} type={cv.stages[0].type} onClose={closeAdd} />}
    </Modal>
  );
}
