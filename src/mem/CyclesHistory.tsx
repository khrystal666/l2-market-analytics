// История завершённых циклов: таблица с фильтрами по датам и результату, подробности цикла.

import { useCallback, useMemo, useState } from 'react';
import { CycleDetail, basisText } from './CycleReport';
import { fmtDate, fmtDuration, fmtPct, fmtShort, fromDateInput } from './format';
import { useLedger } from './LedgerContext';
import { ASSET_UNIT, type CycleView } from './ledger';
import type { Tab } from './MemApp';
import { Delta, amt, amtW } from './parts';
import { DAY } from './stats';
import { Panel, Segmented, cx, signTone, tone } from './ui';

type Period = 'all' | '7' | '30' | 'custom';
type ResFilter = 'all' | 'profit' | 'loss' | 'even';

export function CyclesHistory({ go }: { go: (t: Tab) => void }) {
  const { view } = useLedger();
  const [period, setPeriod] = useState<Period>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [res, setRes] = useState<ResFilter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const close = useCallback(() => setOpen(null), []);

  const done = useMemo(() => (view ? view.cycles.filter((c) => !c.active).reverse() : []), [view]);
  const rows = useMemo(() => {
    const now = Date.now();
    let lo = -Infinity;
    let hi = Infinity;
    if (period === '7') lo = now - 7 * DAY;
    if (period === '30') lo = now - 30 * DAY;
    if (period === 'custom') {
      lo = fromDateInput(from) ?? -Infinity;
      const t = fromDateInput(to);
      hi = t != null ? t + DAY - 1 : Infinity;
    }
    return done.filter((c) => {
      const end = c.cycle.endTs ?? c.cycle.startTs;
      if (end < lo || end > hi) return false;
      if (res !== 'all' && c.result?.status !== res) return false;
      return true;
    });
  }, [done, period, from, to, res]);

  if (!view)
    return (
      <main className="safe-main mx-auto max-w-[720px] p-3 sm:p-4">
        <Panel title="История циклов">
          <p className="py-6 text-center text-xs text-muted">
            Учёт ещё не начат.{' '}
            <button type="button" className="text-accent underline" onClick={() => go('cycle')}>
              Укажите начальный баланс
            </button>
            .
          </p>
        </Panel>
      </main>
    );

  const sum = rows.reduce(
    (s, c) => ({ mem: s.mem + c.trade.mem, realized: s.realized + (c.realized.profit ?? 0), hasRealized: s.hasRealized || c.realized.profit != null, fees: s.fees + c.fees }),
    { mem: 0, realized: 0, hasRealized: false, fees: 0 },
  );

  return (
    <main className="safe-main mx-auto max-w-[1280px] space-y-3 p-3 sm:p-4">
      {view.active && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-xs text-info">
          <span>
            Цикл №{view.active.no} идёт с {fmtShort(view.active.cycle.startTs)}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => go('cycle')}>
            Открыть
          </button>
        </div>
      )}

      {/* Фильтры — над всем, что они ограничивают */}
      <div className="flex flex-wrap items-end gap-2" data-testid="history-filters">
        <Segmented
          value={period}
          onChange={setPeriod}
          size="sm"
          label="Период"
          className="w-full sm:w-auto"
          options={[
            { value: 'all', label: 'Всё время' },
            { value: '7', label: '7 дней' },
            { value: '30', label: '30 дней' },
            { value: 'custom', label: 'Период' },
          ]}
        />
        {period === 'custom' && (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <input type="date" className="inp num h-8 w-full sm:w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="С даты" data-testid="filter-from" />
            <span className="text-muted">—</span>
            <input type="date" className="inp num h-8 w-full sm:w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="По дату" data-testid="filter-to" />
          </div>
        )}
        <Segmented
          value={res}
          onChange={setRes}
          size="sm"
          label="Результат"
          className="w-full sm:w-auto"
          options={[
            { value: 'all', label: 'Все' },
            { value: 'profit', label: 'Прибыль' },
            { value: 'loss', label: 'Убыток' },
            { value: 'even', label: 'В ноль' },
          ]}
        />
      </div>

      <Panel title={`Завершённые циклы · ${rows.length}${rows.length !== done.length ? ` из ${done.length}` : ''}`} bodyClass="">
        {rows.length > 0 && (
          <div className="grid grid-cols-2 gap-px border-b border-line bg-line text-xs sm:grid-cols-3">
            <div className="bg-panel px-3 py-2">
              <div className="lbl">Прирост MEM</div>
              <div className="mt-0.5 text-[15px] font-semibold">
                <Delta asset="mem" v={sum.mem} />
              </div>
            </div>
            <div className="bg-panel px-3 py-2">
              <div className="lbl leading-snug">Реализованная прибыль</div>
              <div className={cx('num mt-0.5 text-[15px] font-semibold [overflow-wrap:anywhere]', sum.hasRealized ? signTone(Math.round(sum.realized)) : 'text-muted')}>{sum.hasRealized ? amtW('aden', sum.realized, { plus: true }) : '—'}</div>
            </div>
            <div className="col-span-2 bg-panel px-3 py-2 sm:col-span-1">
              <div className="lbl">Комиссии</div>
              <div className="num mt-0.5 text-[15px] font-semibold [overflow-wrap:anywhere]">{amtW('aden', sum.fees)}</div>
            </div>
          </div>
        )}
        {!rows.length ? (
          <div className="px-3 py-8 text-center text-xs text-muted">{done.length ? 'Нет циклов, подходящих под фильтр.' : 'Завершённых циклов пока нет. Они появятся здесь после нажатия «Завершить цикл».'}</div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="tbl" data-testid="cycles-table">
                <thead>
                  <tr>
                    <th>№</th>
                    <th>Завершён</th>
                    <th className="text-right">Длит.</th>
                    <th className="text-right">MEM: начало → конец</th>
                    <th className="text-right">Прирост</th>
                    <th className="text-right">Остаток адены</th>
                    <th className="text-right">Реализ. прибыль</th>
                    <th className="text-right" title="Рентабельность: по реализованной прибыли; без себестоимости — по оценке капитала или приросту">
                      Рентаб.
                    </th>
                    <th className="text-right">Комиссии</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <Row key={c.cycle.id} c={c} onOpen={() => setOpen(c.cycle.id)} />
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line md:hidden" data-testid="cycles-cards">
              {rows.map((c) => (
                <Card key={c.cycle.id} c={c} onOpen={() => setOpen(c.cycle.id)} />
              ))}
            </ul>
          </>
        )}
      </Panel>
      <p className="px-1 text-center text-2xs text-muted">Нажмите на цикл, чтобы открыть все его операции. Правка и удаление операций пересчитывают балансы следующих циклов.</p>
      {open && <CycleDetail cycleId={open} onClose={close} />}
    </main>
  );
}

function Row({ c, onOpen }: { c: CycleView; onOpen: () => void }) {
  const t = tone(c.result?.status);
  return (
    <tr className="cursor-pointer" onClick={onOpen} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen()} data-testid="cycle-row">
      <td className="num font-semibold">
        <span className={cx('mr-2 inline-block h-1.5 w-1.5 rounded-full align-middle', t.dot)} />
        {c.no}
      </td>
      <td className="num">{fmtShort(c.cycle.endTs!)}</td>
      <td className="num text-right text-muted">{fmtDuration(c.durationMs)}</td>
      <td className="num text-right">
        {amt('mem', c.start.mem)} → {amt('mem', c.end.mem)}
      </td>
      <td className="num text-right">
        <Delta asset={c.base} v={c.baseGrowth} /> <span className={cx('text-2xs', signTone(c.baseGrowthPct))}>{fmtPct(c.baseGrowthPct, { plus: true })}</span>
      </td>
      <td className="num text-right">{amt('aden', c.end.aden)}</td>
      <td className={cx('num text-right font-semibold', c.realized.profit != null ? signTone(Math.round(c.realized.profit)) : 'text-muted')}>{c.realized.profit != null ? amt('aden', c.realized.profit, { plus: true }) : '—'}</td>
      <td className={cx('num text-right', t.text)} title={basisText(c)}>
        {fmtPct(c.result?.roiPct, { plus: true })}
        {c.result && c.result.basis !== 'realized' && <span className="text-muted">*</span>}
      </td>
      <td className="num text-right text-muted">{amt('aden', c.fees)}</td>
    </tr>
  );
}

function Card({ c, onOpen }: { c: CycleView; onOpen: () => void }) {
  const t = tone(c.result?.status);
  return (
    <li>
      <button type="button" className="block w-full px-3 py-2.5 text-left active:bg-panel2/60" onClick={onOpen} data-testid="cycle-card">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-semibold">
            <span className={cx('mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle', t.dot)} />
            Цикл №{c.no}
          </span>
          <span className="num text-2xs text-muted">
            {fmtDate(c.cycle.endTs!)} · {fmtDuration(c.durationMs)}
          </span>
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-2">
          <span className="num text-[16px] font-semibold">
            <Delta asset={c.base} v={c.baseGrowth} />
            <span className={cx('ml-1.5 text-xs', signTone(c.baseGrowthPct))}>{fmtPct(c.baseGrowthPct, { plus: true })}</span>
          </span>
          <span className={cx('num text-[13px] font-semibold', c.realized.profit != null ? signTone(Math.round(c.realized.profit)) : 'text-muted')}>{c.realized.profit != null ? amt('aden', c.realized.profit, { plus: true }) : 'прибыль —'}</span>
        </div>
        <div className="num mt-0.5 flex flex-wrap justify-between gap-x-3 text-2xs text-muted">
          <span>
            {ASSET_UNIT[c.base]}: {amt(c.base, c.baseCapital)} → {amt(c.base, c.end[c.base])}
          </span>
          <span>остаток {amt('aden', c.end.aden)}</span>
          <span>комиссии {amt('aden', c.fees)}</span>
        </div>
      </button>
    </li>
  );
}
