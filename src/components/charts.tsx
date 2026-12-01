import { useMemo } from 'react';
import {
  Area,
  Bar,
  BarChart,
  Brush,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ProfileBucket, Window } from '../analytics/cycle';
import type { MarketEvent } from '../domain/types';
import { fmtCompact, fmtPrice } from '../lib/price';
import { fmtDateTime, fmtHour, fmtTime } from '../lib/time';
import { useStore } from '../state/store';

export function useChartColors() {
  const theme = useStore((s) => s.settings.theme);
  return useMemo(() => {
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string) => cs.getPropertyValue(n).trim();
    const rgb = (n: string) => `rgb(${v(n).split(' ').join(',')})`;
    return {
      series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v('--s' + i)),
      grid: v('--grid'),
      axis: v('--axis'),
      up: rgb('--up'),
      down: rgb('--down'),
      muted: rgb('--muted'),
      fg: rgb('--fg'),
      panel: rgb('--panel'),
      line: rgb('--line'),
      info: rgb('--info'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);
}

const tooltipStyle = (c: ReturnType<typeof useChartColors>) => ({
  contentStyle: { background: c.panel, border: `1px solid ${c.line}`, borderRadius: 6, fontSize: 12, color: c.fg, padding: '6px 8px' },
  labelStyle: { color: c.muted, marginBottom: 2 },
  itemStyle: { padding: 0, color: c.fg },
});

/** Окна с переходом через полночь разбиваются на два прямоугольника. */
function windowAreas(w: Window | undefined | null): [number, number][] {
  if (!w) return [];
  const end = w.start + w.len;
  return end <= 24 ? [[w.start, end]] : [[w.start, 24], [0, end - 24]];
}

// ───────────────────────── История цен ─────────────────────────

export interface HistoryPoint {
  ts: number;
  ask?: number | null;
  bid?: number | null;
}

export function PriceHistoryChart({ data, events, tz, height = 300 }: { data: HistoryPoint[]; events: MarketEvent[]; tz: string; height?: number }) {
  const c = useChartColors();
  if (!data.length) return <div className="flex h-40 items-center justify-center text-xs text-muted">Нет наблюдений за выбранный период</div>;
  const t0 = data[0].ts;
  const t1 = data[data.length - 1].ts;
  const span = t1 - t0;
  const fmtX = (ts: number) => (span <= 36 * 3_600_000 ? fmtTime(ts, tz) : fmtDateTime(ts, tz).split(' ')[0]);
  const evs = events.filter((e) => e.ts >= t0 && e.ts <= t1);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 16, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="ts" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={fmtX} minTickGap={40} />
        <YAxis tickFormatter={(v) => fmtCompact(v)} width={56} domain={['auto', 'auto']} />
        <Tooltip {...tooltipStyle(c)} labelFormatter={(ts) => fmtDateTime(Number(ts), tz, true)} formatter={(v: number, n: string) => [fmtPrice(v), n]} />
        <Legend wrapperStyle={{ fontSize: 12 }} iconType="plainline" />
        {evs.map((e) => (
          <ReferenceLine key={e.id} x={e.ts} stroke={e.stageBoundary ? c.down : c.muted} strokeDasharray="4 3" label={{ value: e.name, position: 'insideTopLeft', fill: c.muted, fontSize: 10 }} />
        ))}
        <Line name="Мин. цена продажи" dataKey="ask" stroke={c.series[0]} strokeWidth={2} dot={data.length < 60 ? { r: 2.5 } : false} activeDot={{ r: 4 }} connectNulls isAnimationActive={false} />
        <Line name="Макс. цена скупки" dataKey="bid" stroke={c.series[1]} strokeWidth={2} dot={data.length < 60 ? { r: 2.5 } : false} activeDot={{ r: 4 }} connectNulls isAnimationActive={false} />
        {data.length > 20 && <Brush dataKey="ts" height={22} stroke={c.axis} fill={c.panel} tickFormatter={fmtX} travellerWidth={8} />}
      </LineChart>
    </ResponsiveContainer>
  );
}

// ───────────────────────── Суточный цикл ─────────────────────────

export function DailyCycleChart({ buckets, mode, buy, sell, height = 300, primeBands }: {
  buckets: ProfileBucket[];
  mode: 'abs' | 'rel';
  buy?: Window | null;
  sell?: Window | null;
  height?: number;
  primeBands?: { label: string; from: number; to: number }[];
}) {
  const c = useChartColors();
  const data = buckets.map((b) => {
    const x = b.start + b.size / 2;
    if (mode === 'rel')
      return {
        x,
        median: b.ratioMedian != null ? (b.ratioMedian - 1) * 100 : null,
        mean: b.ratioMean != null ? (b.ratioMean - 1) * 100 : null,
        range: null,
        n: b.n,
        days: b.days,
        b,
      };
    return { x, median: b.median, mean: b.mean, range: b.min != null && b.max != null ? [b.min, b.max] : null, n: b.n, days: b.days, b };
  });
  const fmtV = (v: number) => (mode === 'rel' ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : fmtPrice(v));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 16, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="x" type="number" domain={[0, 24]} ticks={[0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]} tickFormatter={(h) => fmtHour(h).slice(0, 2)} />
        <YAxis tickFormatter={(v) => (mode === 'rel' ? `${v}%` : fmtCompact(v))} width={56} domain={['auto', 'auto']} />
        {primeBands?.flatMap((p) =>
          (p.from <= p.to ? [[p.from, p.to]] : [[p.from, 24], [0, p.to]]).map(([a, b2], i) => (
            <ReferenceArea key={p.label + i} x1={a} x2={b2} fill={c.info} fillOpacity={0.05} ifOverflow="hidden" label={i === 0 ? { value: p.label, position: 'insideBottom', fill: c.muted, fontSize: 10 } : undefined} />
          )),
        )}
        {windowAreas(buy).map(([a, b2], i) => (
          <ReferenceArea key={'b' + i} x1={a} x2={b2} fill={c.up} fillOpacity={0.12} stroke={c.up} strokeOpacity={0.4} label={i === 0 ? { value: 'покупка', position: 'insideTop', fill: c.up, fontSize: 10 } : undefined} />
        ))}
        {windowAreas(sell).map(([a, b2], i) => (
          <ReferenceArea key={'s' + i} x1={a} x2={b2} fill={c.down} fillOpacity={0.12} stroke={c.down} strokeOpacity={0.4} label={i === 0 ? { value: 'продажа', position: 'insideTop', fill: c.down, fontSize: 10 } : undefined} />
        ))}
        {mode === 'rel' && <ReferenceLine y={0} stroke={c.axis} strokeDasharray="3 3" />}
        <Tooltip
          {...tooltipStyle(c)}
          labelFormatter={(_x, p) => {
            const b = (p?.[0]?.payload as { b: ProfileBucket } | undefined)?.b;
            return b ? `${fmtHour(b.start)}–${fmtHour(b.start + b.size)} · ${b.n} набл., ${b.days} дн.` : '';
          }}
          formatter={(v: number | number[], n: string) => [Array.isArray(v) ? `${fmtPrice(v[0])} … ${fmtPrice(v[1])}` : fmtV(v), n]}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {mode === 'abs' && <Area name="Мин–макс" dataKey="range" stroke="none" fill={c.series[0]} fillOpacity={0.12} connectNulls={false} isAnimationActive={false} />}
        <Line name="Медиана" dataKey="median" stroke={c.series[0]} strokeWidth={2} dot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
        <Line name="Среднее" dataKey="mean" stroke={c.series[1]} strokeWidth={2} strokeDasharray="5 3" dot={false} connectNulls={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function CountChart({ buckets, height = 70 }: { buckets: ProfileBucket[]; height?: number }) {
  const c = useChartColors();
  const data = buckets.map((b) => ({ x: b.start + b.size / 2, n: b.n || null, b }));
  const w = buckets[0]?.size ?? 1;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 4, right: 12, bottom: 0, left: 0 }} barCategoryGap={2}>
        <XAxis dataKey="x" type="number" domain={[0, 24]} hide />
        <YAxis width={56} allowDecimals={false} tickCount={3} />
        <Tooltip {...tooltipStyle(c)} cursor={{ fill: c.line, fillOpacity: 0.3 }} labelFormatter={(x) => `${fmtHour(Number(x) - w / 2)}–${fmtHour(Number(x) + w / 2)}`} formatter={(v: number) => [v, 'Наблюдений']} />
        <Bar dataKey="n" fill={c.muted} fillOpacity={0.5} radius={[3, 3, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ───────────────────────── Наложение дней ─────────────────────────

export function DayOverlayChart({ series, height = 280, normalized }: { series: { key: string; label: string; points: { x: number; price: number }[] }[]; height?: number; normalized: boolean }) {
  const c = useChartColors();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="x" type="number" domain={[0, 24]} ticks={[0, 3, 6, 9, 12, 15, 18, 21, 24]} tickFormatter={(h) => fmtHour(h).slice(0, 2)} allowDuplicatedCategory={false} />
        <YAxis tickFormatter={(v) => (normalized ? `${v}%` : fmtCompact(v))} width={56} domain={['auto', 'auto']} />
        <Tooltip {...tooltipStyle(c)} labelFormatter={(x) => `${String(Math.floor(Number(x))).padStart(2, '0')}:${String(Math.round((Number(x) % 1) * 60)).padStart(2, '0')}`} formatter={(v: number, n: string) => [normalized ? `${v.toFixed(1)}%` : fmtPrice(v), n]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {normalized && <ReferenceLine y={100} stroke={c.axis} strokeDasharray="3 3" />}
        {series.map((s, i) => (
          <Line key={s.key} name={s.label} data={s.points} dataKey="price" stroke={c.series[i % 8]} strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

// ───────────────────────── Сравнение товаров ─────────────────────────

export function CompareChart({ rows, names, height = 340, normalized }: { rows: Record<string, number | null | string>[]; names: { key: string; label: string; colorIdx: number }[]; height?: number; normalized: boolean }) {
  const c = useChartColors();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={rows} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="x" type="number" domain={[0, 24]} ticks={[0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]} tickFormatter={(h) => fmtHour(h).slice(0, 2)} />
        <YAxis tickFormatter={(v) => (normalized ? `${v}%` : fmtCompact(v))} width={56} domain={['auto', 'auto']} />
        {normalized && <ReferenceLine y={100} stroke={c.axis} strokeDasharray="3 3" />}
        <Tooltip {...tooltipStyle(c)} labelFormatter={(x) => `${fmtHour(Math.floor(Number(x)))}`} formatter={(v: number, n: string) => [normalized ? `${v.toFixed(1)}%` : fmtPrice(v), n]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {names.map((n) => (
          <Line key={n.key} name={n.label} dataKey={n.key} stroke={c.series[n.colorIdx % 8]} strokeWidth={2} dot={{ r: 2.5 }} connectNulls={false} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function WeekdayChart({ data, height = 200 }: { data: { label: string; median: number | null; n: number }[]; height?: number }) {
  const c = useChartColors();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" />
        <YAxis tickFormatter={(v) => `${v}%`} width={48} domain={['auto', 'auto']} />
        <ReferenceLine y={0} stroke={c.axis} />
        <Tooltip {...tooltipStyle(c)} cursor={{ fill: c.line, fillOpacity: 0.3 }} formatter={(v: number, _n, p) => [`${v > 0 ? '+' : ''}${v.toFixed(2)}% · ${(p.payload as { n: number }).n} набл.`, 'Медиана отн. уровня']} />
        <Bar dataKey="median" fill={c.series[0]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}
