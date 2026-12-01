import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { dailyProfile, weekdayProfile, weekdayWeekend } from '../analytics/cycle';
import { toSeries } from '../analytics/series';
import { median } from '../analytics/stats';
import { CountChart, DailyCycleChart, DayOverlayChart, PriceHistoryChart, WeekdayChart } from '../components/charts';
import { Icon } from '../components/icons';
import { LastPrice, LiquidityText, WindowCell } from '../components/MarketBits';
import { ObservationEditor } from '../components/ObservationEditor';
import { Badge, Empty, Field, ItemIcon, PageHeader, Panel, Pct, ReliabilityBar, SignalBadge, Stat, Tabs, cx } from '../components/ui';
import type { Observation } from '../domain/types';
import { fmtCompact, fmtInt, fmtPrice } from '../lib/price';
import { DAY, WEEKDAYS_SHORT, dayKey, fmtDateTime, fmtDuration, fmtHourWindow, zonedHourFloat } from '../lib/time';
import { useAppData, useLocalPref, useMarket, useNow } from '../state/hooks';
import { useStore } from '../state/store';

const PERIODS = [
  { value: '1', label: '24ч' },
  { value: '3', label: '3д' },
  { value: '7', label: '7д' },
  { value: '14', label: '14д' },
  { value: '30', label: '30д' },
  { value: '0', label: 'Всё' },
];

export function ItemDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const data = useAppData();
  const snap = useMarket({ includeInactive: true });
  const now = useNow();
  const s = data.settings;
  const tz = s.timezone;
  const upsert = useStore((x) => x.upsert);
  const row = snap.rows.find((r) => r.item.id === id);
  const item = data.items.find((i) => i.id === id);
  const [period, setPeriod] = useLocalPref('histPeriod', '7');
  const [agg, setAgg] = useLocalPref<'1' | '2' | '4'>('cycleAgg', '1');
  const [cycleMode, setCycleMode] = useLocalPref<'abs' | 'rel'>('cycleMode', 'rel');
  const [edit, setEdit] = useState<Observation | null>(null);

  const itemObs = useMemo(() => data.observations.filter((o) => o.itemId === id).sort((a, b) => a.ts - b.ts), [data.observations, id]);
  const history = useMemo(() => {
    const from = Number(period) ? now - Number(period) * DAY : -Infinity;
    return itemObs.filter((o) => o.ts >= from).map((o) => ({ ts: o.ts, ask: o.sellMin, bid: o.buyMax }));
  }, [itemObs, period, now]);

  if (!item) return <Empty title="Товар не найден" />;
  if (!row) return <Empty title="Товар в архиве">Верните его из архива в разделе «Товары», чтобы увидеть аналитику.</Empty>;
  const a = row.a;
  const buckets = dailyProfile(a.askRatios, Number(agg));
  const scoreTitle = a.reliability.parts.map((p) => `${p.label}: ${Math.round(p.value * p.weight)}/${p.weight}`).join('\n');

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => nav(-1)} aria-label="Назад">
              <Icon name="back" />
            </button>
            <ItemIcon icon={item.icon} size={22} />
            {item.name}
            <button onClick={() => upsert('items', [{ ...item, favorite: !item.favorite }])} className={item.favorite ? 'text-warn' : 'text-muted'} title="Избранное">
              <Icon name="star" />
            </button>
            <SignalBadge signal={row.sig.signal} />
            {!item.active && <Badge tone="warn">не отслеживается</Badge>}
          </span>
        }
        subtitle={
          <>
            Анализ: {snap.scope.stageName ? `стадия «${snap.scope.stageName}»` : 'все данные'} · {a.askCount} цен продажи, {a.bidCount} скупки за {a.days} дн. · ID {item.id}
          </>
        }
        actions={
          <Link to="/entry" className="btn btn-primary">
            <Icon name="entry" /> Внести цены
          </Link>
        }
      />

      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Последняя цена" value={<LastPrice row={row} now={now} compact />} sub={a.lastAsk ? fmtDateTime(a.lastAsk.ts, tz) : '—'} />
        <Stat label="Макс. закупка" value={fmtCompact(a.maxBuy)} sub={a.best ? `окно ${fmtHourWindow(a.best.buy.start, a.best.buy.len)}` : 'нет цикла'} tone="up" />
        <Stat label="Цель продажи" value={fmtCompact(a.targetSell)} sub={a.best ? `окно ${fmtHourWindow(a.best.sell.start, a.best.sell.len)}` : '—'} tone="down" />
        <Stat label="Медианная наценка" value={<Pct v={a.medianMarkupPct} />} sub={a.best?.backtest ? `${a.best.backtest.n} циклов, ср. ${a.meanMarkupPct?.toFixed(1)}%` : '—'} />
        <Stat label="Удержание" value={fmtDuration(a.holdH)} sub={row.cap.pctPerHour != null ? `${row.cap.pctPerHour.toFixed(2)}% за час` : '—'} />
        <Stat label="Надёжность" value={<ReliabilityBar value={a.reliability.score} title={scoreTitle} />} sub={a.sufficient ? 'статистики достаточно' : 'мало данных'} tone={a.sufficient ? undefined : 'warn'} />
      </div>

      <div className="grid gap-3 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-3">
          <Panel title="История цен" subtitle="Вертикальные линии — рыночные события (красные — смена стадии). Выделите область внизу для масштабирования." actions={<Tabs size="sm" value={period} onChange={setPeriod} options={PERIODS} />}>
            <PriceHistoryChart data={history} events={data.events} tz={tz} />
          </Panel>

          <Panel
            title="Средний суточный цикл"
            subtitle={cycleMode === 'rel' ? 'Отклонение от уровня рынка в том же цикле (детренд ±12 ч). Пропуски — нет данных.' : 'Абсолютные цены по всем дням. Пропуски — нет данных.'}
            actions={
              <>
                <Tabs size="sm" value={cycleMode} onChange={setCycleMode} options={[{ value: 'rel', label: 'Относит.' }, { value: 'abs', label: 'Цены' }]} />
                <Tabs size="sm" value={agg} onChange={setAgg} options={[{ value: '1', label: '1ч' }, { value: '2', label: '2ч' }, { value: '4', label: '4ч' }]} />
              </>
            }
          >
            {a.askCount ? (
              <>
                <DailyCycleChart
                  buckets={buckets}
                  mode={cycleMode}
                  buy={a.best?.buy}
                  sell={a.best?.sell}
                  primeBands={primeBandsLocal(s.primeTimes, tz, now)}
                />
                <div className="mt-1 text-2xs text-muted">Количество наблюдений по интервалам</div>
                <CountChart buckets={buckets} />
              </>
            ) : (
              <Empty title="Нет наблюдений" />
            )}
          </Panel>

          <DayCompare obs={itemObs} tz={tz} />

          <div className="grid gap-3 lg:grid-cols-2">
            <WeekdayPanel row={row} />
            <EventImpact obs={itemObs} />
          </div>

          <CyclesPanel row={row} />

          <Panel title={`Наблюдения (${itemObs.length})`} bodyClass="p-0">
            <div className="max-h-80 overflow-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Время</th>
                    <th className="text-right">Мин. продажа</th>
                    <th className="text-right">Макс. скупка</th>
                    <th className="text-right">Кол-во</th>
                    <th>Комментарий</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {[...itemObs].reverse().slice(0, 300).map((o) => (
                    <tr key={o.id}>
                      <td className="num">{fmtDateTime(o.ts, tz)}</td>
                      <td className="num text-right">{fmtPrice(o.sellMin)}</td>
                      <td className="num text-right">{fmtPrice(o.buyMax)}</td>
                      <td className="num text-right text-muted">{o.sellQty ?? '—'}</td>
                      <td className="max-w-[200px] truncate text-muted">{o.comment}</td>
                      <td>
                        <button className="btn btn-ghost btn-sm" onClick={() => setEdit(o)}>
                          <Icon name="edit" size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        <div className="min-w-0 space-y-3">
          <Panel title="Почему такой сигнал">
            <SignalBadge signal={row.sig.signal} />
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[13px]">
              {row.sig.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
            <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              <span className="text-muted">Окно покупки</span>
              <WindowCell w={a.best?.buy} hoursTo={row.sig.hoursToBuy} kind="buy" />
              <span className="text-muted">Окно продажи</span>
              <WindowCell w={a.best?.sell} hoursTo={row.sig.hoursToSell} kind="sell" />
              <span className="text-muted">Наценка от текущей</span>
              <Pct v={row.sig.markupFromNowPct} />
              <span className="text-muted">Откл. от медианы</span>
              <Pct v={row.sig.deviationFromMedianPct} colored={false} />
              <span className="text-muted">Продажа в скупку</span>
              <span>{a.bidBacktest?.n ? <Pct v={a.bidBacktest.medianPct} /> : <span className="text-muted">нет данных</span>}</span>
              <span className="text-muted">Цель в скупке</span>
              <span className="num">{fmtPrice(a.targetSellBid)}</span>
              <span className="text-muted">В запасе</span>
              <span className="num">{fmtInt(row.holdingQty)}</span>
              <span className="text-muted">Ликвидность</span>
              <LiquidityText row={row} />
              <span className="text-muted">Объём по мин. цене</span>
              <span className="num">{a.lastAsk?.qty != null ? fmtInt(a.lastAsk.qty) : '—'} {a.typicalAskQty != null && <span className="text-muted">(обычно {fmtInt(a.typicalAskQty)})</span>}</span>
              {s.capital > 0 && (
                <>
                  <span className="text-muted">Капитал → единиц</span>
                  <span className="num">
                    {row.cap.units != null ? fmtInt(row.cap.units) : '—'} {row.cap.limitedBy === 'market' && <span className="text-warn">(ограничено рынком)</span>}
                  </span>
                  <span className="text-muted">Прибыль за цикл</span>
                  <span className="num">{fmtCompact(row.cap.profitPerCycle)}</span>
                </>
              )}
            </div>
          </Panel>

          <Panel title="Как получены рекомендации">
            <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-muted">
              {a.explanation.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ol>
          </Panel>

          <Panel title={`Надёжность ${a.reliability.score}/100`} subtitle="Прозрачная эвристика, не вероятность успеха">
            <div className="space-y-2">
              {a.reliability.parts.map((p) => (
                <div key={p.key}>
                  <div className="flex justify-between text-xs">
                    <span>{p.label}</span>
                    <span className="num text-muted">
                      {Math.round(p.value * p.weight)} / {p.weight}
                    </span>
                  </div>
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-panel2">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${p.value * 100}%` }} />
                  </div>
                  <div className="mt-0.5 text-2xs text-muted">{p.detail}</div>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="Статистика цены продажи">
            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              <span className="text-muted">Средняя</span>
              <span className="num">{fmtPrice(a.ask.mean)}</span>
              <span className="text-muted">Медиана</span>
              <span className="num">{fmtPrice(a.ask.median)}</span>
              <span className="text-muted">Мин / макс</span>
              <span className="num">
                {fmtCompact(a.ask.min)} / {fmtCompact(a.ask.max)}
              </span>
              <span className="text-muted">Стд. отклонение</span>
              <span className="num">{fmtPrice(a.ask.std)}</span>
              <span className="text-muted">Волатильность (CV)</span>
              <span className="num">{a.ask.cvPct != null ? a.ask.cvPct.toFixed(1) + '%' : '—'}</span>
              <span className="text-muted">Уровень рынка (24ч)</span>
              <span className="num">{fmtPrice(a.level)}</span>
              <span className="text-muted">Суточная амплитуда</span>
              <span className="num">{a.dailyAmplitudePct != null ? a.dailyAmplitudePct.toFixed(1) + '%' : '—'}</span>
              <span className="text-muted">Дешёвый↔дорогой час</span>
              <span className="num">{a.profileSpreadPct != null ? a.profileSpreadPct.toFixed(1) + '%' : '—'}</span>
              <span className="text-muted">Дешёвые часы</span>
              <span className="num text-up">{a.cheapestHours.map((h) => String(h).padStart(2, '0')).join(', ') || '—'}</span>
              <span className="text-muted">Дорогие часы</span>
              <span className="num text-down">{a.expensiveHours.map((h) => String(h).padStart(2, '0')).join(', ') || '—'}</span>
              <span className="text-muted" title="Средняя корреляция формы каждого дня с профилем остальных дней">
                Повторяемость формы
              </span>
              <span className="num">{a.repeatability != null ? `${Math.round(Math.max(0, a.repeatability) * 100)}% (${a.repeatabilityDays} дн.)` : 'мало дней'}</span>
              <span className="text-muted">Стабильность цикла</span>
              <span className="num">{a.stability != null ? `${Math.round(a.stability)}% прибыльных` : '—'}</span>
            </div>
          </Panel>

          <HypothesisPanel row={row} />
        </div>
      </div>
      <ObservationEditor obs={edit} onClose={() => setEdit(null)} />
    </>
  );
}

/** Прайм-тайм EU/BR в выбранном поясе (для подложки графика; на рекомендации не влияет). */
function primeBandsLocal(pt: { eu: [number, number]; br: [number, number] }, tz: string, now: number) {
  const shift = (zone: string) => Math.round(zonedHourFloat(now, tz) - zonedHourFloat(now, zone) + 48) % 24;
  const sEU = shift('Europe/Rome');
  const sBR = shift('America/Sao_Paulo');
  return [
    { label: 'EU prime', from: (pt.eu[0] + sEU) % 24, to: (pt.eu[1] + sEU) % 24 },
    { label: 'BR prime', from: (pt.br[0] + sBR) % 24, to: (pt.br[1] + sBR) % 24 },
  ];
}

function DayCompare({ obs, tz }: { obs: Observation[]; tz: string }) {
  const [norm, setNorm] = useLocalPref('overlayNorm', true);
  const days = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of obs) if (o.sellMin != null) m.set(dayKey(o.ts, tz), (m.get(dayKey(o.ts, tz)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [obs, tz]);
  const [sel, setSel] = useState<string[] | null>(null);
  const chosen = sel ?? days.filter(([, n]) => n >= 3).slice(0, 5).map(([d]) => d);
  const pts = toSeries(obs, 'sellMin');
  const series = chosen.map((d) => {
    const ps = pts.filter((p) => dayKey(p.ts, tz) === d).map((p) => ({ x: zonedHourFloat(p.ts, tz), price: p.price }));
    const med = median(ps.map((p) => p.price)) ?? 1;
    return { key: d, label: d.slice(5).split('-').reverse().join('.'), points: norm ? ps.map((p) => ({ x: p.x, price: (p.price / med) * 100 })) : ps };
  });
  return (
    <Panel
      title="Сравнение отдельных дней"
      subtitle="Повторяется ли форма цикла изо дня в день? В нормализованном режиме медиана дня = 100%."
      actions={
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" checked={norm} onChange={(e) => setNorm(e.target.checked)} /> Нормализовать
        </label>
      }
    >
      {days.length ? (
        <>
          <div className="mb-2 flex flex-wrap gap-1">
            {days.slice(0, 21).map(([d, n]) => {
              const on = chosen.includes(d);
              return (
                <button
                  key={d}
                  onClick={() => setSel(on ? chosen.filter((x) => x !== d) : [...chosen, d].slice(-8))}
                  className={cx('chip ring-1', on ? 'bg-accent/15 text-accent ring-accent/40' : 'text-muted ring-line hover:text-fg')}
                  title={`${n} наблюдений`}
                >
                  {d.slice(5).split('-').reverse().join('.')} <span className="opacity-60">{n}</span>
                </button>
              );
            })}
          </div>
          {series.length ? <DayOverlayChart series={series} normalized={norm} /> : <div className="text-xs text-muted">Выберите дни (до 8)</div>}
        </>
      ) : (
        <Empty title="Нет данных" />
      )}
    </Panel>
  );
}

function WeekdayPanel({ row }: { row: ReturnType<typeof useMarket>['rows'][number] }) {
  const wp = weekdayProfile(row.a.askRatios);
  const ww = weekdayWeekend(row.a.askRatios);
  return (
    <Panel title="Дни недели" subtitle="Медиана относительно уровня рынка (детренд) — сравнимо между неделями">
      <WeekdayChart data={wp.map((w) => ({ label: WEEKDAYS_SHORT[w.weekday], median: w.ratioMedian != null ? (w.ratioMedian - 1) * 100 : null, n: w.n }))} />
      <table className="tbl mt-2">
        <thead>
          <tr>
            <th />
            {WEEKDAYS_SHORT.map((d) => (
              <th key={d} className="text-right">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="text-muted">Медиана</td>
            {wp.map((w) => (
              <td key={w.weekday} className="num text-right">
                {fmtCompact(w.median)}
              </td>
            ))}
          </tr>
          <tr>
            <td className="text-muted">Среднее</td>
            {wp.map((w) => (
              <td key={w.weekday} className="num text-right">
                {fmtCompact(w.mean)}
              </td>
            ))}
          </tr>
          <tr>
            <td className="text-muted">Набл.</td>
            {wp.map((w) => (
              <td key={w.weekday} className="num text-right text-muted">
                {w.n}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded border border-line p-2">
          <div className="lbl">Будни</div>
          <div className="num">медиана {fmtPrice(ww.weekdays.median)}</div>
          <div className="text-muted">
            отн. <Pct v={ww.weekdays.ratioMedian != null ? (ww.weekdays.ratioMedian - 1) * 100 : null} digits={2} /> · {ww.weekdays.n} набл.
          </div>
        </div>
        <div className="rounded border border-line p-2">
          <div className="lbl">Выходные</div>
          <div className="num">медиана {fmtPrice(ww.weekend.median)}</div>
          <div className="text-muted">
            отн. <Pct v={ww.weekend.ratioMedian != null ? (ww.weekend.ratioMedian - 1) * 100 : null} digits={2} /> · {ww.weekend.n} набл.
          </div>
        </div>
      </div>
    </Panel>
  );
}

function EventImpact({ obs }: { obs: Observation[] }) {
  const data = useAppData();
  const tz = data.settings.timezone;
  const events = [...data.events].sort((a, b) => b.ts - a.ts);
  const [evId, setEvId] = useState(events[0]?.id ?? '');
  const [days, setDays] = useState(3);
  const ev = events.find((e) => e.id === evId);
  let res: { before: number | null; after: number | null; nb: number; na: number } | null = null;
  if (ev) {
    const b = obs.filter((o) => o.sellMin != null && o.ts < ev.ts && o.ts >= ev.ts - days * DAY).map((o) => o.sellMin!);
    const a = obs.filter((o) => o.sellMin != null && o.ts >= ev.ts && o.ts <= ev.ts + days * DAY).map((o) => o.sellMin!);
    res = { before: median(b), after: median(a), nb: b.length, na: a.length };
  }
  return (
    <Panel title="Цены до и после события">
      {!events.length ? (
        <Empty title="Нет событий">
          Добавьте события в разделе <Link to="/events" className="text-accent underline">«Рыночные события»</Link>.
        </Empty>
      ) : (
        <>
          <div className="grid grid-cols-[1fr_90px] gap-2">
            <Field label="Событие">
              <select className="inp" value={evId} onChange={(e) => setEvId(e.target.value)}>
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {fmtDateTime(e.ts, tz)} — {e.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Окно, дней">
              <input className="inp" type="number" min={1} max={60} value={days} onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))} />
            </Field>
          </div>
          {res && (
            <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
              <div className="rounded border border-line p-2">
                <div className="lbl">До ({res.nb})</div>
                <div className="num text-sm font-semibold">{fmtPrice(res.before)}</div>
              </div>
              <div className="rounded border border-line p-2">
                <div className="lbl">После ({res.na})</div>
                <div className="num text-sm font-semibold">{fmtPrice(res.after)}</div>
              </div>
              <div className="rounded border border-line p-2">
                <div className="lbl">Изменение</div>
                <div className="text-sm font-semibold">
                  <Pct v={res.before && res.after ? ((res.after - res.before) / res.before) * 100 : null} />
                </div>
              </div>
            </div>
          )}
          <div className="mt-2 text-2xs text-muted">Медианы цены продажи за {days} дн. до и после события. Учитываются все данные товара, вне зависимости от стадии.</div>
        </>
      )}
    </Panel>
  );
}

function CyclesPanel({ row }: { row: ReturnType<typeof useMarket>['rows'][number] }) {
  const tz = useStore((s) => s.settings.timezone);
  const a = row.a;
  const bt = a.best?.backtest;
  return (
    <Panel title="Проверка на реальных циклах" subtitle="Каждая строка — покупка в окне покупки конкретного дня и продажа в ближайшем СЛЕДУЮЩЕМ окне продажи" bodyClass="p-0">
      {!bt || !bt.n ? (
        <Empty title="Нет завершённых циклов">Нужны наблюдения и в окне покупки, и в следующем за ним окне продажи.</Empty>
      ) : (
        <div className="grid gap-0 lg:grid-cols-[1fr_300px]">
          <div className="max-h-72 overflow-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Покупка</th>
                  <th>Продажа</th>
                  <th className="text-right">Цена пок.</th>
                  <th className="text-right">Цена прод.</th>
                  <th className="text-right">Чистая наценка</th>
                </tr>
              </thead>
              <tbody>
                {[...bt.cycles].reverse().map((c) => (
                  <tr key={c.buyTs}>
                    <td className="num">{fmtDateTime(c.buyTs, tz)}</td>
                    <td className="num">{fmtDateTime(c.sellTs, tz)}</td>
                    <td className="num text-right">{fmtPrice(c.buyPrice)}</td>
                    <td className="num text-right">{fmtPrice(c.sellPrice)}</td>
                    <td className="text-right">
                      <Pct v={c.markupPct} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-line p-3 lg:border-l lg:border-t-0">
            <div className="lbl mb-1">Альтернативные окна</div>
            {a.alternatives.length ? (
              <table className="tbl">
                <tbody>
                  {a.alternatives.map((p, i) => (
                    <tr key={i}>
                      <td className="text-up">{fmtHourWindow(p.buy.start, p.buy.len)}</td>
                      <td className="text-down">{fmtHourWindow(p.sell.start, p.sell.len)}</td>
                      <td className="text-right">
                        <Pct v={p.backtest?.medianPct} />
                      </td>
                      <td className="num text-right text-muted">{p.backtest?.n}ц</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="text-xs text-muted">нет</div>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

function HypothesisPanel({ row }: { row: ReturnType<typeof useMarket>['rows'][number] }) {
  const h = useStore((s) => s.settings.hypothesis);
  const bt = row.a.hypothesis;
  const verdict = !bt || bt.n < 3 ? 'недостаточно данных' : (bt.medianPct ?? 0) > 0 && (bt.winRate ?? 0) >= 0.6 ? 'подтверждается' : 'не подтверждается';
  return (
    <Panel title="Проверка гипотезы" subtitle="Только для сравнения — на сигналы не влияет">
      <div className="text-xs">
        Покупка в {String(h.buyHour).padStart(2, '0')}:00, продажа {String(h.sellFrom).padStart(2, '0')}:00–{String(h.sellTo).padStart(2, '0')}:59 следующей ночи.
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <span className="text-muted">Циклов</span>
        <span className="num">{bt?.n ?? 0}</span>
        <span className="text-muted">Медианная наценка</span>
        <Pct v={bt?.medianPct} />
        <span className="text-muted">Прибыльных</span>
        <span className="num">{bt?.winRate != null ? Math.round(bt.winRate * 100) + '%' : '—'}</span>
        <span className="text-muted">Вывод</span>
        <span className={cx('font-semibold', verdict === 'подтверждается' ? 'text-up' : verdict === 'не подтверждается' ? 'text-down' : 'text-muted')}>{verdict}</span>
      </div>
      {row.a.best?.backtest?.medianPct != null && (
        <div className="mt-2 text-2xs text-muted">
          Найденная по данным пара: {fmtHourWindow(row.a.best.buy.start, row.a.best.buy.len)} → {fmtHourWindow(row.a.best.sell.start, row.a.best.sell.len)} ({row.a.best.backtest.medianPct.toFixed(1)}%). Часы гипотезы меняются в настройках.
        </div>
      )}
    </Panel>
  );
}
