import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { itemHourRow, makeLeveler, ratioLevel, weekdayHourMatrix } from '../analytics/heatmap';
import { HeatGrid, HeatLegend } from '../components/HeatGrid';
import { Empty, Field, PageHeader, Panel, Tabs } from '../components/ui';
import { fmtCompact, fmtPrice } from '../lib/price';
import { WEEKDAYS_FULL, WEEKDAYS_SHORT, fmtHour } from '../lib/time';
import { useLocalPref, useMarket } from '../state/hooks';
import { useStore } from '../state/store';

export function HeatmapPage() {
  const [tab, setTab] = useLocalPref<'item' | 'all'>('heatTab', 'item');
  return (
    <>
      <PageHeader
        title="Heatmap"
        subtitle="Зелёный — выгодно покупать (дёшево), красный — дорого. Часы — в выбранном часовом поясе."
        actions={<Tabs value={tab} onChange={setTab} options={[{ value: 'item', label: 'Товар: день × час' }, { value: 'all', label: 'Все товары × час' }]} />}
      />
      {tab === 'item' ? <ItemHeat /> : <AllHeat />}
    </>
  );
}

function ItemHeat() {
  const snap = useMarket({ includeInactive: false });
  const tz = useStore((s) => s.settings.timezone);
  const withData = snap.rows.filter((r) => r.a.askCount > 0);
  const [id, setId] = useLocalPref('heatItem', '');
  const [mode, setMode] = useLocalPref<'abs' | 'rel'>('heatMode', 'abs');
  const [showText, setShowText] = useLocalPref('heatText', false);
  const row = withData.find((r) => r.item.id === id) ?? withData[0];
  const matrix = useMemo(() => (row ? weekdayHourMatrix(row.a.askRatios) : []), [row]);
  if (!row) return <Panel><Empty title="Нет данных">Внесите цены отслеживаемых товаров.</Empty></Panel>;
  const vals = matrix.flat().map((c) => (mode === 'abs' ? c.median : c.ratio)).filter((v): v is number => v != null);
  const lvl = makeLeveler(vals);
  const grid = matrix.map((r) =>
    r.map((c) => {
      const v = mode === 'abs' ? c.median : c.ratio;
      return {
        level: lvl(v),
        text: v == null ? '' : mode === 'abs' ? fmtCompact(v) : ((v - 1) * 100).toFixed(0),
        tip: (
          <div>
            <div className="font-semibold">
              {WEEKDAYS_FULL[c.row]}, {fmtHour(c.hour)}–{fmtHour(c.hour + 1)}
            </div>
            {c.n ? (
              <>
                <div>Медиана: <span className="num">{fmtPrice(c.median)}</span></div>
                <div>Диапазон: <span className="num">{fmtPrice(c.min)} … {fmtPrice(c.max)}</span></div>
                <div>Отн. уровня: <span className="num">{c.ratio != null ? ((c.ratio - 1) * 100).toFixed(1) + '%' : '—'}</span></div>
                <div className="text-muted">Наблюдений: {c.n}</div>
              </>
            ) : (
              <div className="text-muted">Нет данных</div>
            )}
          </div>
        ),
      };
    }),
  );
  return (
    <Panel
      title={row.item.name}
      subtitle={`Медианная цена продажи в каждой ячейке · ${row.a.askCount} наблюдений · пояс ${tz}`}
      actions={
        <>
          <Field label="">
            <select className="inp h-7 w-56" value={row.item.id} onChange={(e) => setId(e.target.value)}>
              {withData.map((r) => (
                <option key={r.item.id} value={r.item.id}>
                  {r.item.name}
                </option>
              ))}
            </select>
          </Field>
          <Tabs size="sm" value={mode} onChange={setMode} options={[{ value: 'abs', label: 'Цены' }, { value: 'rel', label: 'Детренд' }]} />
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={showText} onChange={(e) => setShowText(e.target.checked)} /> Значения
          </label>
        </>
      }
    >
      <HeatGrid rows={grid} rowLabels={WEEKDAYS_SHORT} showText={showText} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <HeatLegend />
        <span className="text-2xs text-muted">
          Цвет — квинтиль внутри этой карты. «Детренд» убирает влияние общего роста/падения цены между неделями.
        </span>
      </div>
    </Panel>
  );
}

function AllHeat() {
  const snap = useMarket();
  const nav = useNavigate();
  const [step, setStep] = useLocalPref('heatStep', 2);
  const [showText, setShowText] = useLocalPref('heatAllText', false);
  const rows = snap.rows.filter((r) => r.a.askRatios.some((p) => p.ratio != null));
  if (!rows.length) return <Panel><Empty title="Недостаточно данных">Для относительной карты нужно хотя бы 3 наблюдения в пределах суток по товару.</Empty></Panel>;
  const grid = rows.map((r) =>
    itemHourRow(r.a.askRatios).map((c) => ({
      level: ratioLevel(c.ratio, step),
      text: c.ratio != null ? ((c.ratio - 1) * 100).toFixed(0) : '',
      tip: (
        <div>
          <div className="font-semibold">
            {r.item.name}, {fmtHour(c.hour)}
          </div>
          {c.n ? (
            <>
              <div>Отн. обычной цены: <span className="num">{c.ratio != null ? ((c.ratio - 1) * 100).toFixed(1) + '%' : '—'}</span></div>
              <div>Медиана: <span className="num">{fmtPrice(c.median)}</span></div>
              <div>Диапазон: <span className="num">{fmtPrice(c.min)} … {fmtPrice(c.max)}</span></div>
              <div className="text-muted">Наблюдений: {c.n}</div>
            </>
          ) : (
            <div className="text-muted">Нет данных</div>
          )}
        </div>
      ),
    })),
  );
  return (
    <Panel
      title="Относительная дешевизна по часам"
      subtitle="Цвет — отклонение медианной цены часа от уровня рынка того же цикла (детренд). Сравнимо между товарами с разной ценой."
      actions={
        <>
          <label className="flex items-center gap-1.5 text-xs text-muted">
            шаг шкалы
            <select className="inp h-7 w-20" value={step} onChange={(e) => setStep(Number(e.target.value))}>
              {[1, 2, 3, 5].map((v) => (
                <option key={v} value={v}>
                  {v}%
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={showText} onChange={(e) => setShowText(e.target.checked)} /> Значения
          </label>
        </>
      }
    >
      <HeatGrid rows={grid} rowLabels={rows.map((r) => r.item.name)} onRowClick={(i) => nav('/item/' + rows[i].item.id)} showText={showText} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <HeatLegend />
        <span className="text-2xs text-muted">
          Пороги: ≤ −{2 * step}% тёмно-зелёный, ≤ −{step / 2}% светло-зелёный, ±{step / 2}% жёлтый, ≥ +{step / 2}% оранжевый, ≥ +{2 * step}% красный.
        </span>
      </div>
    </Panel>
  );
}
