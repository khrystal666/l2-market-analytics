// Лёгкие SVG-графики для статистики: линия и столбцы с подсказкой при наведении или касании.
// Без сторонних библиотек — калькулятор открывается быстро и работает без интернета.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './ui';

export interface Point {
  /** Подпись по оси X (например, «№3»). */
  label: string;
  /** Дополнительная строка подсказки (дата). */
  sub?: string;
  y: number | null;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(320);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setW(Math.max(200, Math.round(el.getBoundingClientRect().width)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** «Круглые» деления оси: 0 / 2 / 4 / 6… */
export function niceTicks(min: number, max: number, count = 4, minStep = 0): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = Math.max(minStep, (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return out;
}

const TICK_CHAR = 6.4; // ширина символа подписи оси (11px, цифры)

function Tooltip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  const left = Math.min(Math.max(x, 70), w - 70);
  return (
    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border border-line bg-panel px-2 py-1 text-xs shadow-lg" style={{ left, top: y - 8 }}>
      {children}
    </div>
  );
}

function TipBody({ value, label, sub, color }: { value: string; label: string; sub?: string; color?: string }) {
  return (
    <div className="whitespace-nowrap">
      <div className="flex items-center gap-1.5">
        {color && <span className="inline-block h-0.5 w-3 rounded" style={{ background: color }} />}
        <span className="num font-semibold text-fg">{value}</span>
      </div>
      <div className="text-2xs text-muted">
        {label}
        {sub ? ` · ${sub}` : ''}
      </div>
    </div>
  );
}

/** Подписи оси X без наложения: каждая k-я. */
function xLabelStep(n: number, plotW: number) {
  return Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 44))));
}

export function LineChart({ points, fmt, color = 'var(--s1)', height = 168, zero = false, area = false, integer = false, testId, ariaLabel }: {
  points: Point[];
  fmt: (v: number) => string;
  /** Целые значения (MEM, адена): шаг оси не меньше 1. */
  integer?: boolean;
  color?: string;
  height?: number;
  zero?: boolean;
  area?: boolean;
  testId?: string;
  ariaLabel: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const ys = points.map((p) => p.y).filter((v): v is number => v != null);
  if (!ys.length) return <div className="flex h-24 items-center justify-center text-xs text-muted">Нет данных</div>;
  let min = Math.min(...ys);
  let max = Math.max(...ys);
  if (zero) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  const ticks = niceTicks(min, max, 4, integer ? 1 : 0);
  const t0 = ticks[0];
  const t1 = ticks[ticks.length - 1];
  const padL = Math.max(...ticks.map((t) => fmt(t).length)) * TICK_CHAR + 10;
  const padR = 14;
  const padT = 18;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = height - padT - padB;
  const n = points.length;
  const X = (i: number) => padL + (n === 1 ? plotW / 2 : (i * plotW) / (n - 1));
  const Y = (v: number) => padT + plotH - ((v - t0) / (t1 - t0 || 1)) * plotH;

  // линия по соседним точкам с данными
  let d = '';
  let pen = false;
  points.forEach((p, i) => {
    if (p.y == null) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`;
    pen = true;
  });
  const valid = points.map((p, i) => ({ p, i })).filter((x) => x.p.y != null);
  const baseY = Y(Math.min(Math.max(0, t0), t1));
  const areaD = area && valid.length > 1 ? `${d}L${X(valid[valid.length - 1].i)},${baseY}L${X(valid[0].i)},${baseY}Z` : '';
  const step = xLabelStep(n, plotW);
  const last = valid[valid.length - 1];
  const showDots = n <= 40;

  const onMove = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const x = clientX - rect.left;
    const i = n === 1 ? 0 : Math.round(((x - padL) / plotW) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const hp = hover != null ? points[hover] : null;

  return (
    <div ref={ref} className="relative select-none" data-testid={testId}>
      <svg
        width={w}
        height={height}
        role="img"
        aria-label={ariaLabel}
        className="block touch-pan-y"
        onPointerMove={(e) => onMove(e.clientX)}
        onPointerDown={(e) => onMove(e.clientX)}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={w - padR} y1={Y(t)} y2={Y(t)} stroke="var(--grid)" strokeWidth={1} shapeRendering="crispEdges" />
            <text x={padL - 6} y={Y(t)} dy="0.32em" textAnchor="end" className="num" fontSize={11} fill="var(--axis)">
              {fmt(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % step === 0 || i === n - 1 ? (
            <text key={i} x={X(i)} y={height - 6} textAnchor={n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fontSize={11} fill="var(--axis)">
              {p.label}
            </text>
          ) : null,
        )}
        {areaD && <path d={areaD} fill={color} opacity={0.1} />}
        <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {hp && hp.y != null && <line x1={X(hover!)} x2={X(hover!)} y1={padT} y2={padT + plotH} stroke="rgb(var(--muted))" strokeWidth={1} shapeRendering="crispEdges" />}
        {valid.map(({ p, i }) =>
          showDots || i === last.i || i === hover ? <circle key={i} cx={X(i)} cy={Y(p.y!)} r={i === hover ? 5 : 4} fill={color} stroke="rgb(var(--panel))" strokeWidth={2} /> : null,
        )}
        {last && hover == null && (
          <text x={Math.min(X(last.i), w - padR)} y={Y(last.p.y!) - 9} textAnchor={valid.length > 1 ? 'end' : 'middle'} fontSize={11} fontWeight={600} fill="rgb(var(--fg))" className="num">
            {fmt(last.p.y!)}
          </text>
        )}
      </svg>
      {hp && hp.y != null && (
        <Tooltip x={X(hover!)} y={Y(hp.y)} w={w}>
          <TipBody value={fmt(hp.y)} label={hp.label} sub={hp.sub} color={color} />
        </Tooltip>
      )}
    </div>
  );
}

export interface Bar {
  label: string;
  sub?: string;
  value: number | null;
  tone: 'up' | 'down' | 'even';
  note?: string;
}

/** Столбцы от нулевой линии: зелёные — рост, красные — снижение. */
export function BarChart({ bars, fmt, height = 168, testId, ariaLabel }: { bars: Bar[]; fmt: (v: number) => string; height?: number; testId?: string; ariaLabel: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const vs = bars.map((b) => b.value).filter((v): v is number => v != null);
  if (!vs.length) return <div className="flex h-24 items-center justify-center text-xs text-muted">Нет данных</div>;
  const ticks = niceTicks(Math.min(0, ...vs), Math.max(0, ...vs));
  const t0 = ticks[0];
  const t1 = ticks[ticks.length - 1];
  const padL = Math.max(...ticks.map((t) => fmt(t).length)) * TICK_CHAR + 10;
  const padR = 8;
  const padT = 12;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = height - padT - padB;
  const n = bars.length;
  const band = plotW / n;
  const bw = Math.max(2, Math.min(24, band - 2));
  const Y = (v: number) => padT + plotH - ((v - t0) / (t1 - t0 || 1)) * plotH;
  const y0 = Y(0);
  const step = xLabelStep(n, plotW);
  const fill = (t: Bar['tone']) => (t === 'up' ? 'rgb(var(--up))' : t === 'down' ? 'rgb(var(--down))' : 'rgb(var(--muted))');

  /** Столбец со скруглённым концом (4px) и прямым основанием. */
  const barPath = (x: number, v: number) => {
    const top = Y(v);
    const h = Math.abs(top - y0);
    const r = Math.min(4, h, bw / 2);
    if (h < 0.5) return `M${x},${y0}h${bw}`;
    if (v >= 0) return `M${x},${y0}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${y0}Z`;
    return `M${x},${y0}V${top - r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top - r}V${y0}Z`;
  };
  const hb = hover != null ? bars[hover] : null;

  return (
    <div ref={ref} className="relative select-none" data-testid={testId}>
      <svg width={w} height={height} role="img" aria-label={ariaLabel} className="block touch-pan-y" onPointerLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={w - padR} y1={Y(t)} y2={Y(t)} stroke="var(--grid)" strokeWidth={1} shapeRendering="crispEdges" />
            <text x={padL - 6} y={Y(t)} dy="0.32em" textAnchor="end" className="num" fontSize={11} fill="var(--axis)">
              {fmt(t)}
            </text>
          </g>
        ))}
        <line x1={padL} x2={w - padR} y1={y0} y2={y0} stroke="rgb(var(--muted))" strokeWidth={1} shapeRendering="crispEdges" />
        {bars.map((b, i) => {
          const cxBand = padL + band * i;
          const x = cxBand + (band - bw) / 2;
          return (
            <g key={i}>
              {b.value != null && <path d={barPath(x, b.value)} fill={fill(b.tone)} opacity={hover == null || hover === i ? 1 : 0.55} />}
              {/* зона наведения — вся полоса, больше самого столбца */}
              <rect x={cxBand} y={padT} width={band} height={plotH} fill="transparent" onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)} />
              {(i % step === 0 || i === n - 1) && (
                <text x={cxBand + band / 2} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--axis)">
                  {b.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hb && hb.value != null && (
        <Tooltip x={padL + band * hover! + band / 2} y={Math.min(Y(hb.value), y0)} w={w}>
          <TipBody value={fmt(hb.value)} label={hb.label} sub={[hb.sub, hb.note].filter(Boolean).join(' · ')} />
        </Tooltip>
      )}
    </div>
  );
}

export function ChartCard({ title, sub, children, className }: { title: string; sub?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('panel min-w-0 px-3 pb-2 pt-2.5', className)}>
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {sub && <div className="mt-0.5 text-2xs text-muted">{sub}</div>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

export interface Series {
  name: string;
  color: string;
}

export interface Group {
  label: string;
  sub?: string;
  /** Значения по сериям, в порядке series. */
  values: (number | null)[];
}

/** Легенда: цветная метка + название (текст — обычного цвета). */
export function Legend({ series, className }: { series: Series[]; className?: string }) {
  return (
    <div className={cx('flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted', className)}>
      {series.map((s) => (
        <span key={s.name} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

/** Сгруппированные столбцы от нулевой линии: по одному на серию в каждой группе. */
export function GroupedBarChart({ groups, series, fmt, height = 180, testId, ariaLabel }: { groups: Group[]; series: Series[]; fmt: (v: number) => string; height?: number; testId?: string; ariaLabel: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const vs = groups.flatMap((g) => g.values).filter((v): v is number => v != null);
  if (!vs.length) return <div className="flex h-24 items-center justify-center text-xs text-muted">Нет данных</div>;
  const ticks = niceTicks(Math.min(0, ...vs), Math.max(0, ...vs));
  const t0 = ticks[0];
  const t1 = ticks[ticks.length - 1];
  const padL = Math.max(...ticks.map((t) => fmt(t).length)) * TICK_CHAR + 10;
  const padR = 8;
  const padT = 12;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = height - padT - padB;
  const n = groups.length;
  const k = series.length;
  const band = plotW / n;
  const gap = 2;
  // столбец не шире 16px, между столбцами группы — 2px фона
  const bw = Math.max(2, Math.min(16, (band - 8 - gap * (k - 1)) / k));
  const groupW = bw * k + gap * (k - 1);
  const Y = (v: number) => padT + plotH - ((v - t0) / (t1 - t0 || 1)) * plotH;
  const y0 = Y(0);
  const step = xLabelStep(n, plotW);

  const barPath = (x: number, v: number) => {
    const top = Y(v);
    const h = Math.abs(top - y0);
    const r = Math.min(4, h, bw / 2);
    if (h < 0.5) return `M${x},${y0}h${bw}`;
    if (v >= 0) return `M${x},${y0}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${y0}Z`;
    return `M${x},${y0}V${top - r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top - r}V${y0}Z`;
  };
  const hg = hover != null ? groups[hover] : null;
  const hgTop = hg ? Math.min(y0, ...hg.values.filter((v): v is number => v != null).map(Y)) : 0;

  return (
    <div ref={ref} className="relative select-none" data-testid={testId}>
      <svg width={w} height={height} role="img" aria-label={ariaLabel} className="block touch-pan-y" onPointerLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={w - padR} y1={Y(t)} y2={Y(t)} stroke="var(--grid)" strokeWidth={1} shapeRendering="crispEdges" />
            <text x={padL - 6} y={Y(t)} dy="0.32em" textAnchor="end" className="num" fontSize={11} fill="var(--axis)">
              {fmt(t)}
            </text>
          </g>
        ))}
        <line x1={padL} x2={w - padR} y1={y0} y2={y0} stroke="rgb(var(--muted))" strokeWidth={1} shapeRendering="crispEdges" />
        {groups.map((g, i) => {
          const x0 = padL + band * i;
          const gx = x0 + (band - groupW) / 2;
          return (
            <g key={i}>
              {g.values.map((v, j) => (v != null ? <path key={j} d={barPath(gx + j * (bw + gap), v)} fill={series[j].color} opacity={hover == null || hover === i ? 1 : 0.55} /> : null))}
              <rect x={x0} y={padT} width={band} height={plotH} fill="transparent" onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)} />
              {(i % step === 0 || i === n - 1) && (
                <text x={x0 + band / 2} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--axis)">
                  {g.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hg && (
        <Tooltip x={padL + band * hover! + band / 2} y={hgTop} w={w}>
          <div className="whitespace-nowrap">
            {series.map((s, j) => (
              <div key={s.name} className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-sm" style={{ background: s.color }} />
                <span className="text-2xs text-muted">{s.name}</span>
                <span className="num ml-auto pl-2 font-semibold text-fg">{hg.values[j] != null ? fmt(hg.values[j]!) : '—'}</span>
              </div>
            ))}
            <div className="text-2xs text-muted">
              {hg.label}
              {hg.sub ? ` · ${hg.sub}` : ''}
            </div>
          </div>
        </Tooltip>
      )}
    </div>
  );
}
