import { useState, type ReactNode } from 'react';
import type { HeatLevel } from '../analytics/heatmap';
import { cx } from './ui';

// Цветовая шкала по ТЗ: тёмно-зелёный (дёшево) → светло-зелёный → жёлтый → оранжевый → красный (дорого); серый — нет данных.
export const HEAT_COLORS = ['#166534', '#4ade80', '#facc15', '#fb923c', '#dc2626'];
const TEXT = ['#ffffff', '#052e16', '#3f3200', '#431407', '#ffffff'];
export const HEAT_LABELS = ['самая низкая', 'ниже обычной', 'средняя', 'повышенная', 'самая высокая'];

export interface GridCell {
  level: HeatLevel;
  text?: string;
  tip: ReactNode;
}

export function HeatGrid({ rows, rowLabels, onRowClick, showText }: { rows: GridCell[][]; rowLabels: ReactNode[]; onRowClick?: (i: number) => void; showText?: boolean }) {
  const [tip, setTip] = useState<{ x: number; y: number; c: ReactNode } | null>(null);
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-separate" style={{ borderSpacing: 2 }}>
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-panel" />
            {Array.from({ length: 24 }, (_, h) => (
              <th key={h} className="num min-w-[26px] text-center text-2xs font-normal text-muted">
                {String(h).padStart(2, '0')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri}>
              <td onClick={() => onRowClick?.(ri)} className={cx('sticky left-0 z-10 max-w-[180px] truncate bg-panel pr-2 text-xs', onRowClick && 'cursor-pointer hover:text-accent')}>
                {rowLabels[ri]}
              </td>
              {row.map((c, h) => (
                <td
                  key={h}
                  className="num h-7 rounded-[3px] text-center text-[9px] leading-none"
                  style={c.level == null ? { background: 'rgb(var(--panel2))', backgroundImage: 'repeating-linear-gradient(45deg, transparent 0 3px, rgb(var(--line)) 3px 4px)' } : { background: HEAT_COLORS[c.level], color: TEXT[c.level] }}
                  onMouseEnter={(e) => {
                    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    const host = (e.currentTarget.closest('.relative') as HTMLElement).getBoundingClientRect();
                    setTip({ x: r.left - host.left + r.width / 2, y: r.top - host.top, c: c.tip });
                  }}
                  onMouseLeave={() => setTip(null)}
                >
                  {showText && c.text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {tip && (
        <div className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-md border border-line bg-panel px-2 py-1.5 text-xs shadow-xl" style={{ left: tip.x, top: tip.y - 4 }}>
          {tip.c}
        </div>
      )}
    </div>
  );
}

export function HeatLegend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-2xs text-muted">
      {HEAT_COLORS.map((c, i) => (
        <span key={c} className="flex items-center gap-1">
          <span className="inline-block h-3 w-4 rounded-sm" style={{ background: c }} />
          {HEAT_LABELS[i]}
        </span>
      ))}
      <span className="flex items-center gap-1">
        <span className="inline-block h-3 w-4 rounded-sm" style={{ background: 'rgb(var(--panel2))', backgroundImage: 'repeating-linear-gradient(45deg, transparent 0 3px, rgb(var(--line)) 3px 4px)' }} />
        нет данных
      </span>
    </div>
  );
}
