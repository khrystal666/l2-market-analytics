// Аналитика торговли: показатели по завершённым циклам, прибыль по периодам, текущий капитал, графики.

import { useMemo, useState } from 'react';
import { BarChart, ChartCard, LineChart, type Point } from './charts';
import { basisText } from './CycleReport';
import { fmtAden, fmtDate, fmtDecimal, fmtDuration, fmtPct } from './format';
import { useLedger } from './LedgerContext';
import { ASSETS, ASSET_UNIT } from './ledger';
import type { Tab } from './MemApp';
import { AssetDot, Delta, Tile, amt, amtW } from './parts';
import { cycleSeries, ledgerStats, type PeriodStat } from './stats';
import { Panel, cx, signTone, useNow } from './ui';

const pctAxis = (v: number) => `${fmtDecimal(v, 2)}%`;

export function StatsScreen({ go }: { go: (t: Tab) => void }) {
  const { ledger, view } = useLedger();
  const now = useNow(60000);
  const [table, setTable] = useState(false);
  const stats = useMemo(() => (view && ledger ? ledgerStats(view, ledger.settings.ref, now) : null), [view, ledger, now]);
  const series = useMemo(() => (view ? cycleSeries(view) : []), [view]);

  if (!view || !ledger || !stats)
    return (
      <main className="safe-main mx-auto max-w-[720px] p-3 sm:p-4">
        <Panel title="Статистика">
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

  const s = stats;
  const first = view.cycles[0];
  const memPoints: Point[] = [{ label: 'Старт', sub: fmtDate(first.cycle.startTs), y: first.start.mem }, ...series.map((p) => ({ label: `№${p.no}`, sub: fmtDate(p.ts), y: p.mem }))];
  const anyRealized = series.some((p) => view.cycles[p.no - 1].realized.profit != null);
  const profitPoints: Point[] = [{ label: 'Старт', y: 0 }, ...series.map((p) => ({ label: `№${p.no}`, sub: fmtDate(p.ts), y: p.cumRealized }))];
  const valuePoints: Point[] = series.filter((p) => p.value != null).map((p) => ({ label: `№${p.no}`, sub: fmtDate(p.ts), y: p.value }));
  const anyDirect = series.some((p) => p.memAden != null);
  const pt = (k: 'buyWithFee' | 'memCol' | 'memAden' | 'colGross'): Point[] => series.map((p) => ({ label: `№${p.no}`, sub: fmtDate(p.ts), y: p[k] }));
  const bars = series.map((p) => {
    const c = view.cycles[p.no - 1];
    return { label: `№${p.no}`, sub: fmtDate(p.ts), value: p.roiPct, tone: (c.result?.status === 'profit' ? 'up' : c.result?.status === 'loss' ? 'down' : 'even') as 'up' | 'down' | 'even', note: c.result ? basisText(c) : undefined };
  });
  const roiNote = s.roiBases.length > 1 || (s.roiBases[0] && s.roiBases[0] !== 'realized') ? 'часть циклов — без известной себестоимости (по оценке или приросту)' : 'по реализованной прибыли';

  return (
    <main className="safe-main mx-auto max-w-[1280px] space-y-3 p-3 sm:p-4">
      <section className="panel overflow-hidden" data-testid="stats-kpi">
        <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-3 lg:grid-cols-5">
          <Tile label="Завершено циклов" testId="st-completed" sub={s.completed ? <><span className="text-up">{s.profitable} приб.</span> · <span className="text-down">{s.losing} убыт.</span>{s.even ? ` · ${s.even} в ноль` : ''}</> : 'пока нет'}>
            <span className="num">{s.completed}</span>
          </Tile>
          <Tile label="Прибыльных циклов" testId="st-profitable-pct">
            <span className="num">{fmtPct(s.profitablePct)}</span>
          </Tile>
          <Tile label="Общий прирост MEM" testId="st-mem-growth" sub="от торговли, без пополнений">
            <Delta asset="mem" v={s.memGrowth} />
          </Tile>
          <Tile label="Реализованная прибыль" testId="st-realized" sub={
              s.colUnknown > 0 || s.memUnknown > 0
                ? `без ${[s.colUnknown > 0 ? amtW('col', s.colUnknown) : '', s.memUnknown > 0 ? amtW('mem', s.memUnknown) : ''].filter(Boolean).join(' и ')} с неизвестной себестоимостью`
                : 'по всем продажам за адену'
            }>
            <span className={cx('num', s.hasRealized ? signTone(Math.round(s.realized)) : 'text-muted')}>{s.hasRealized ? amtW('aden', s.realized, { plus: true }) : '—'}</span>
          </Tile>
          <Tile label="Уплачено комиссий" testId="st-fees">
            <span className="num">{amtW('aden', s.fees)}</span>
          </Tile>
          <Tile label="Средняя рентабельность" testId="st-avg-roi" sub={s.avgRoiPct != null ? roiNote : 'нет завершённых циклов'}>
            <span className={cx('num', signTone(s.avgRoiPct))}>{fmtPct(s.avgRoiPct, { plus: true })}</span>
          </Tile>
          <Tile label="Средний прирост за цикл" testId="st-avg-growth" sub="базового актива цикла">
            <span className={cx('num', signTone(s.avgBaseGrowthPct))}>{fmtPct(s.avgBaseGrowthPct, { plus: true })}</span>
          </Tile>
          <Tile label="Средняя длительность" testId="st-avg-duration">
            <span className="num">{fmtDuration(s.avgDurationMs)}</span>
          </Tile>
          <Tile label="Торговый оборот" testId="st-turnover" sub={`MEM: продано ${fmtAden(s.memSold + s.memSoldDirect)}${s.memSoldDirect ? ` (напрямую ${fmtAden(s.memSoldDirect)})` : ''}, куплено ${fmtAden(s.memBought)}`}>
            <span className="num">{amtW('aden', s.turnover)}</span>
          </Tile>
          <Tile label="Самый прибыльный цикл" testId="st-best" sub={s.best?.result ? basisText(s.best) : undefined}>
            {s.best?.result ? (
              <span className="num">
                №{s.best.no} · <span className={signTone(s.best.result.value)}>{s.best.result.basis === 'base' ? amtW(s.best.base, s.best.result.value, { plus: true }) : amtW('aden', s.best.result.value, { plus: true })}</span>
              </span>
            ) : (
              <span className="text-muted">—</span>
            )}
          </Tile>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Panel title="Прибыль по периодам" bodyClass="">
          <div className="overflow-x-auto">
          <table className="tbl" data-testid="periods">
            <thead>
              <tr>
                <th>Период</th>
                <th className="text-right">Прибыль, аден</th>
                <th className="text-right">Прирост MEM</th>
                <th className="text-right">Циклов</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['Сегодня', s.periods.day],
                  ['7 дней', s.periods.week],
                  ['30 дней', s.periods.month],
                  ['Всё время', s.periods.all],
                ] as [string, PeriodStat][]
              ).map(([k, p]) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td className={cx('num text-right font-semibold', p.hasRealized ? signTone(Math.round(p.realized)) : 'text-muted')}>{p.hasRealized ? fmtAden(p.realized, { plus: true }) : '—'}</td>
                  <td className="num text-right">
                    <Delta asset="mem" v={p.memGrowth} bare />
                  </td>
                  <td className="num text-right text-muted">{p.cycles}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <p className="px-3 py-2 text-2xs text-muted">Реализованная прибыль — по дате продажи CoL (включая текущий цикл); прирост MEM — по циклам, завершённым в периоде.</p>
        </Panel>

        <Panel title="Текущий торговый капитал" bodyClass="">
          <div className="grid grid-cols-1 gap-px bg-line sm:grid-cols-3">
            {ASSETS.map((a) => (
              <div key={a} className="flex min-w-0 items-baseline justify-between gap-3 bg-panel px-3 py-2 sm:block sm:py-2.5">
                <div className="lbl inline-flex items-center gap-1.5">
                  <AssetDot asset={a} />
                  {a === 'aden' ? 'Адена' : ASSET_UNIT[a]}
                </div>
                <div className="num text-[15px] font-semibold [overflow-wrap:anywhere] sm:mt-1" data-testid={`st-bal-${a}`}>
                  {amtW(a, s.balance[a])}
                </div>
              </div>
            ))}
          </div>
          <dl className="space-y-0.5 border-t border-line px-3 py-2 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">По справочным ценам</dt>
              <dd className="num font-semibold" data-testid="st-value">
                {s.value != null ? amt('aden', s.value) : '—'}
              </dd>
            </div>
            {ASSETS.some((a) => s.deposits[a] || s.withdrawals[a]) ? (
              <>
                {ASSETS.filter((a) => s.deposits[a]).map((a) => (
                  <div key={`d${a}`} className="flex justify-between gap-3">
                    <dt className="text-muted">Пополнено {a === 'aden' ? 'адены' : ASSET_UNIT[a]}</dt>
                    <dd className="num">{amt(a, s.deposits[a], { plus: true })}</dd>
                  </div>
                ))}
                {ASSETS.filter((a) => s.withdrawals[a]).map((a) => (
                  <div key={`w${a}`} className="flex justify-between gap-3">
                    <dt className="text-muted">Выведено {a === 'aden' ? 'адены' : ASSET_UNIT[a]}</dt>
                    <dd className="num">{amt(a, -s.withdrawals[a])}</dd>
                  </div>
                ))}
              </>
            ) : (
              <div className="text-2xs text-muted">Пополнений и выводов не было.</div>
            )}
            {s.value == null && (
              <div className="pt-1 text-2xs text-muted">
                Справочные цены задаются при завершении цикла или во вкладке{' '}
                <button type="button" className="text-accent underline" onClick={() => go('data')}>
                  «Данные»
                </button>
                .
              </div>
            )}
          </dl>
        </Panel>
      </div>

      {series.length === 0 ? (
        <Panel title="Графики">
          <p className="py-4 text-center text-xs text-muted">Графики появятся после завершения первого цикла.</p>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-testid="charts">
            <ChartCard title="Количество MEM" sub="на конец каждого цикла">
              <LineChart points={memPoints} fmt={(v) => fmtAden(v)} integer ariaLabel="Количество MEM по циклам" testId="chart-mem" />
            </ChartCard>
            <ChartCard title="Накопленная прибыль, аден" sub="реализованная, при известной себестоимости">
              {anyRealized ? (
                <LineChart points={profitPoints} fmt={(v) => fmtAden(v)} zero area integer ariaLabel="Накопленная реализованная прибыль" testId="chart-profit" />
              ) : (
                <p className="py-8 text-center text-xs text-muted" data-testid="chart-profit-empty">
                  В завершённых циклах нет реализованной прибыли: себестоимость проданных CoL неизвестна. Укажите среднюю цену покупки MEM в начальном балансе — или смотрите прирост MEM и стоимость капитала.
                </p>
              )}
            </ChartCard>
            <ChartCard title="Стоимость капитала, аден" sub="по справочным ценам на момент завершения цикла">
              {valuePoints.length ? (
                <LineChart points={valuePoints} fmt={(v) => fmtAden(v)} integer ariaLabel="Стоимость капитала по справочным ценам" testId="chart-value" />
              ) : (
                <p className="py-8 text-center text-xs text-muted">Укажите справочные цены MEM и CoL при завершении цикла.</p>
              )}
            </ChartCard>
            <ChartCard title="Рентабельность циклов" sub="по реализованной прибыли; без себестоимости — по оценке или приросту">
              <BarChart bars={bars} fmt={pctAxis} ariaLabel="Рентабельность каждого цикла" testId="chart-roi" />
            </ChartCard>
          </div>
          <ChartCard title="Средние цены по циклам">
            <div className={cx('grid grid-cols-1 gap-x-4 gap-y-2', anyDirect ? 'md:grid-cols-2 xl:grid-cols-4' : 'md:grid-cols-3')}>
              <div>
                <div className="text-2xs text-muted">Покупка MEM с комиссией, аден</div>
                <LineChart points={pt('buyWithFee')} fmt={(v) => fmtAden(v)} integer height={130} ariaLabel="Средняя цена покупки MEM" testId="chart-buy" />
              </div>
              <div>
                <div className="text-2xs text-muted">Продажа MEM, CoL</div>
                <LineChart points={pt('memCol')} fmt={(v) => fmtDecimal(v, 2)} height={130} ariaLabel="Средняя цена продажи MEM в CoL" testId="chart-memcol" />
              </div>
              {anyDirect && (
                <div>
                  <div className="text-2xs text-muted">Прямая продажа MEM, аден</div>
                  <LineChart points={pt('memAden')} fmt={(v) => fmtAden(v)} integer height={130} ariaLabel="Средняя цена прямой продажи MEM" testId="chart-direct" />
                </div>
              )}
              <div>
                <div className="text-2xs text-muted">Продажа CoL, аден</div>
                <LineChart points={pt('colGross')} fmt={(v) => fmtAden(v)} integer height={130} ariaLabel="Средняя цена продажи CoL" testId="chart-col" />
              </div>
            </div>
          </ChartCard>
          <div className="text-center">
            <button type="button" className="btn btn-sm" onClick={() => setTable((x) => !x)} aria-expanded={table} data-testid="toggle-table">
              {table ? 'Скрыть таблицу' : 'Данные графиков таблицей'}
            </button>
          </div>
          {table && (
            <Panel title="Данные графиков" bodyClass="overflow-x-auto">
              <table className="tbl" data-testid="chart-table">
                <thead>
                  <tr>
                    <th>Цикл</th>
                    <th>Завершён</th>
                    <th className="text-right">MEM</th>
                    <th className="text-right">Прирост MEM</th>
                    <th className="text-right">Накопл. прибыль</th>
                    <th className="text-right">Капитал</th>
                    <th className="text-right">Покупка MEM</th>
                    <th className="text-right">MEM, CoL</th>
                    <th className="text-right">CoL, аден</th>
                    {anyDirect && <th className="text-right">MEM напрямую</th>}
                    <th className="text-right">Рентаб.</th>
                  </tr>
                </thead>
                <tbody>
                  {series.map((p) => (
                    <tr key={p.no}>
                      <td className="num">№{p.no}</td>
                      <td className="num">{fmtDate(p.ts)}</td>
                      <td className="num text-right">{fmtAden(p.mem)}</td>
                      <td className="num text-right">{fmtAden(p.memGrowth, { plus: true })}</td>
                      <td className="num text-right">{fmtAden(p.cumRealized, { plus: true })}</td>
                      <td className="num text-right">{fmtAden(p.value)}</td>
                      <td className="num text-right">{fmtAden(p.buyWithFee)}</td>
                      <td className="num text-right">{fmtDecimal(p.memCol, 4)}</td>
                      <td className="num text-right">{fmtAden(p.colGross)}</td>
                      {anyDirect && <td className="num text-right">{fmtAden(p.memAden)}</td>}
                      <td className="num text-right">{fmtPct(p.roiPct, { plus: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
        </>
      )}
    </main>
  );
}
