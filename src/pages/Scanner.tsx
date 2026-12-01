import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MarketRow } from '../analytics/market';
import { SIGNAL_ORDER } from '../analytics/signals';
import { LastPrice, LiquidityText, WindowCell } from '../components/MarketBits';
import { DataTable, Empty, Field, ItemIcon, PageHeader, Panel, Pct, ReliabilityBar, SignalBadge, Tabs, Toggle, type Column } from '../components/ui';
import { fmtCompact, fmtPrice } from '../lib/price';
import { useLocalPref, useMarket, useNow } from '../state/hooks';
import { useStore } from '../state/store';

interface Filters {
  minMarkup: number;
  minObs: number;
  minDays: number;
  minRel: number;
  cat: string;
  period: string;
  onlyFresh: boolean;
  anomalyPct: number;
}
const DEF: Filters = { minMarkup: 0, minObs: 0, minDays: 0, minRel: 0, cat: '', period: 'scope', onlyFresh: false, anomalyPct: 10 };

export function ScannerPage() {
  const [f, setF] = useLocalPref<Filters>('scanner', DEF);
  const ff = { ...DEF, ...f };
  const snap = useMarket({ periodDays: ff.period === 'scope' ? null : Number(ff.period) });
  const now = useNow();
  const nav = useNavigate();
  const cats = useStore((s) => s.categories);
  const set = (p: Partial<Filters>) => setF({ ...ff, ...p });

  const rows = useMemo(
    () =>
      snap.rows.filter(
        (r) =>
          (r.a.medianMarkupPct ?? -Infinity) >= ff.minMarkup &&
          r.a.askCount >= ff.minObs &&
          r.a.days >= ff.minDays &&
          r.a.reliability.score >= ff.minRel &&
          (!ff.cat || r.item.categoryId === ff.cat) &&
          (!ff.onlyFresh || r.sig.price != null),
      ),
    [snap.rows, ff.minMarkup, ff.minObs, ff.minDays, ff.minRel, ff.cat, ff.onlyFresh],
  );
  const anomalies = snap.rows
    .filter((r) => r.sig.price != null && r.sig.deviationFromMedianPct != null && r.sig.deviationFromMedianPct <= -ff.anomalyPct)
    .sort((a, b) => a.sig.deviationFromMedianPct! - b.sig.deviationFromMedianPct!);

  const cols: Column<MarketRow>[] = [
    {
      key: 'name',
      label: 'Товар',
      sort: (r) => r.item.name,
      render: (r) => (
        <span className="flex max-w-[220px] items-center gap-1.5">
          <ItemIcon icon={r.item.icon} size={16} />
          <span className="truncate font-medium">{r.item.name}</span>
        </span>
      ),
    },
    { key: 'sig', label: 'Сигнал', sort: (r) => SIGNAL_ORDER[r.sig.signal], render: (r) => <SignalBadge signal={r.sig.signal} title={r.sig.reasons.join('\n')} /> },
    { key: 'last', label: 'Цена', align: 'right', sort: (r) => r.a.lastAsk?.price, render: (r) => <LastPrice row={r} now={now} /> },
    { key: 'dev', label: 'Откл. от медианы', align: 'right', title: 'Отклонение актуальной цены от исторической медианы периода', sort: (r) => r.sig.deviationFromMedianPct, render: (r) => <Pct v={r.sig.deviationFromMedianPct} colored={false} /> },
    { key: 'markup', label: 'Наценка', align: 'right', title: 'Медианная чистая наценка по циклам', sort: (r) => r.a.medianMarkupPct, render: (r) => <Pct v={r.a.medianMarkupPct} /> },
    { key: 'profit', label: 'Прибыль/цикл', align: 'right', title: 'Потенциальная чистая прибыль за 1 цикл при вашем капитале и объёме (без экстраполяции)', sort: (r) => r.cap.profitPerCycle, render: (r) => (r.cap.profitPerCycle != null ? fmtCompact(r.cap.profitPerCycle) : '—') },
    { key: 'eff', label: '%/ч', align: 'right', title: 'Наценка за час удержания — эффективность оборота капитала', sort: (r) => r.cap.pctPerHour, render: (r) => (r.cap.pctPerHour != null ? r.cap.pctPerHour.toFixed(2) : '—') },
    { key: 'stab', label: 'Стабильн.', align: 'right', title: 'Доля прибыльных циклов', sort: (r) => r.a.stability, render: (r) => (r.a.stability != null ? Math.round(r.a.stability) + '%' : '—') },
    { key: 'rel', label: 'Надёжн.', sort: (r) => r.a.reliability.score, render: (r) => <ReliabilityBar value={r.a.reliability.score} /> },
    { key: 'tobuy', label: 'До покупки', sort: (r) => r.sig.hoursToBuy, render: (r) => <WindowCell w={r.a.best?.buy} hoursTo={r.sig.hoursToBuy} kind="buy" /> },
    { key: 'tosell', label: 'До продажи', sort: (r) => r.sig.hoursToSell, render: (r) => <WindowCell w={r.a.best?.sell} hoursTo={r.sig.hoursToSell} kind="sell" /> },
    { key: 'liq', label: 'Ликвидность', render: (r) => <LiquidityText row={r} /> },
    { key: 'n', label: 'Набл./дни', align: 'right', sort: (r) => r.a.askCount, render: (r) => `${r.a.askCount} / ${r.a.days}` },
  ];

  return (
    <>
      <PageHeader title="Market Scanner" subtitle="Ранжирование всех отслеживаемых товаров. Кликните заголовок столбца для сортировки." />
      <Panel className="mb-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          <Field label="Мин. наценка, %">
            <input className="inp" type="number" step="0.5" value={ff.minMarkup} onChange={(e) => set({ minMarkup: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Мин. наблюдений">
            <input className="inp" type="number" value={ff.minObs} onChange={(e) => set({ minObs: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Мин. дней">
            <input className="inp" type="number" value={ff.minDays} onChange={(e) => set({ minDays: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Мин. надёжность">
            <input className="inp" type="number" min={0} max={100} value={ff.minRel} onChange={(e) => set({ minRel: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Категория">
            <select className="inp" value={ff.cat} onChange={(e) => set({ cat: e.target.value })}>
              <option value="">Все</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Период анализа" className="col-span-2">
            <Tabs size="sm" value={ff.period} onChange={(v) => set({ period: v })} options={[{ value: 'scope', label: 'Настройки' }, { value: '7', label: '7д' }, { value: '14', label: '14д' }, { value: '30', label: '30д' }]} />
          </Field>
          <div className="flex items-end pb-1.5">
            <Toggle checked={ff.onlyFresh} onChange={(v) => set({ onlyFresh: v })} label="Только актуальные" />
          </div>
        </div>
        {snap.scope.clippedByStage && <div className="mt-2 text-2xs text-warn">Период ограничен началом текущей стадии («{snap.scope.stageName}»). Смешивание стадий можно разрешить в настройках.</div>}
      </Panel>

      <Panel
        className="mb-3"
        title="Аномально дешёвые предложения"
        subtitle="Актуальная цена существенно ниже исторической медианы. Проверьте объём и причину (новая стадия, событие) перед покупкой."
        actions={
          <label className="flex items-center gap-1.5 text-xs text-muted">
            порог −
            <input className="inp h-7 w-14" type="number" value={ff.anomalyPct} onChange={(e) => set({ anomalyPct: Math.max(1, Number(e.target.value) || 1) })} />%
          </label>
        }
      >
        {anomalies.length ? (
          <div className="flex flex-wrap gap-2">
            {anomalies.map((r) => (
              <button key={r.item.id} onClick={() => nav('/item/' + r.item.id)} className="rounded-md border border-up/40 bg-up/5 px-3 py-2 text-left hover:border-up">
                <div className="text-[13px] font-medium">{r.item.name}</div>
                <div className="text-xs">
                  <span className="num">{fmtPrice(r.sig.price)}</span> <span className="text-muted">vs медиана {fmtPrice(r.a.ask.median)}</span> <Pct v={r.sig.deviationFromMedianPct} />
                  {r.a.lastAsk?.qty != null && <span className="text-muted"> · {r.a.lastAsk.qty} шт.</span>}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="text-xs text-muted">Сейчас нет актуальных цен ниже медианы более чем на {ff.anomalyPct}%.</div>
        )}
      </Panel>

      <Panel bodyClass="p-0" title={`Результаты: ${rows.length} из ${snap.rows.length}`}>
        <DataTable rows={rows} cols={cols} rowKey={(r) => r.item.id} initialSort={{ key: 'markup', dir: -1 }} onRowClick={(r) => nav('/item/' + r.item.id)} empty={<Empty title="Нет товаров, удовлетворяющих фильтрам" />} maxHeight="65vh" />
      </Panel>
    </>
  );
}
