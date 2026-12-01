import { useMemo } from 'react';
import { dailyProfile } from '../analytics/cycle';
import { CompareChart } from '../components/charts';
import { Empty, PageHeader, Panel, Pct, Tabs, cx } from '../components/ui';
import { fmtHourWindow } from '../lib/time';
import { useLocalPref, useMarket } from '../state/hooks';

export function ComparePage() {
  const snap = useMarket();
  const rows = snap.rows.filter((r) => r.a.askCount > 0);
  const [sel, setSel] = useLocalPref<string[]>('compareSel', []);
  const [norm, setNorm] = useLocalPref<'norm' | 'abs'>('compareNorm', 'norm');
  const [agg, setAgg] = useLocalPref<'1' | '2' | '4'>('compareAgg', '1');
  const chosen = sel.filter((id) => rows.some((r) => r.item.id === id));
  const active = chosen.length ? chosen : rows.slice(0, 3).map((r) => r.item.id);
  // цвет закреплён за товаром (по порядку выбора), а не за рангом
  const names = active.map((id, i) => ({ key: id, label: rows.find((r) => r.item.id === id)!.item.name, colorIdx: i }));

  const data = useMemo(() => {
    const size = Number(agg);
    const out: Record<string, number | null | string>[] = Array.from({ length: 24 / size }, (_, b) => ({ x: b * size + size / 2 }));
    for (const id of active) {
      const r = rows.find((x) => x.item.id === id);
      if (!r) continue;
      const prof = dailyProfile(r.a.askRatios, size);
      prof.forEach((b, i) => {
        out[i][id] = norm === 'norm' ? (b.ratioMedian != null ? b.ratioMedian * 100 : null) : b.median;
      });
    }
    return out;
  }, [active.join(','), norm, agg, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rows.length) return (
    <>
      <PageHeader title="Сравнение товаров" />
      <Panel><Empty title="Нет данных для сравнения" /></Panel>
    </>
  );

  const toggle = (id: string) => {
    const cur = chosen.length ? chosen : active;
    setSel(cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= 8 ? cur : [...cur, id]);
  };

  return (
    <>
      <PageHeader title="Сравнение товаров" subtitle="Суточные циклы нескольких товаров на одном графике. В нормализованном режиме уровень рынка каждого товара = 100%." />
      <Panel className="mb-3" title="Выбор товаров (до 8)">
        <div className="flex flex-wrap gap-1.5">
          {rows.map((r) => {
            const idx = active.indexOf(r.item.id);
            return (
              <button key={r.item.id} onClick={() => toggle(r.item.id)} className={cx('chip h-6 ring-1', idx >= 0 ? 'bg-panel2 text-fg ring-muted/50' : 'text-muted ring-line hover:text-fg')}>
                {idx >= 0 && <span className="inline-block h-2 w-2 rounded-full" style={{ background: `var(--s${(idx % 8) + 1})` }} />}
                {r.item.name}
              </button>
            );
          })}
        </div>
      </Panel>
      <Panel
        title="Суточные циклы"
        subtitle={norm === 'norm' ? 'Медиана цены часа относительно уровня рынка в том же цикле (детренд), 100% = обычная цена' : 'Медианные абсолютные цены (несопоставимы между товарами с разной стоимостью)'}
        actions={
          <>
            <Tabs size="sm" value={norm} onChange={setNorm} options={[{ value: 'norm', label: 'Нормализовано' }, { value: 'abs', label: 'Цены' }]} />
            <Tabs size="sm" value={agg} onChange={setAgg} options={[{ value: '1', label: '1ч' }, { value: '2', label: '2ч' }, { value: '4', label: '4ч' }]} />
          </>
        }
      >
        <CompareChart rows={data} names={names} normalized={norm === 'norm'} />
      </Panel>
      <Panel className="mt-3" title="Сводка" bodyClass="p-0">
        <table className="tbl">
          <thead>
            <tr>
              <th>Товар</th>
              <th>Окно покупки</th>
              <th>Окно продажи</th>
              <th className="text-right">Наценка</th>
              <th className="text-right">%/ч</th>
              <th className="text-right">Амплитуда суток</th>
              <th className="text-right">Стабильность</th>
              <th className="text-right">Надёжность</th>
            </tr>
          </thead>
          <tbody>
            {names.map((n) => {
              const r = rows.find((x) => x.item.id === n.key)!;
              return (
                <tr key={n.key}>
                  <td>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: `var(--s${(n.colorIdx % 8) + 1})` }} />
                    {n.label}
                  </td>
                  <td className="text-up">{r.a.best ? fmtHourWindow(r.a.best.buy.start, r.a.best.buy.len) : '—'}</td>
                  <td className="text-down">{r.a.best ? fmtHourWindow(r.a.best.sell.start, r.a.best.sell.len) : '—'}</td>
                  <td className="text-right"><Pct v={r.a.medianMarkupPct} /></td>
                  <td className="num text-right">{r.cap.pctPerHour?.toFixed(2) ?? '—'}</td>
                  <td className="num text-right">{r.a.profileSpreadPct != null ? r.a.profileSpreadPct.toFixed(1) + '%' : '—'}</td>
                  <td className="num text-right">{r.a.stability != null ? Math.round(r.a.stability) + '%' : '—'}</td>
                  <td className="num text-right">{r.a.reliability.score}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
