import { calculate } from '../analytics/calculator';
import { Field, PageHeader, Panel, Pct, PriceInput, Stat, cx } from '../components/ui';
import { fmtCompact, fmtInt, fmtPrice, parsePrice, priceToInput } from '../lib/price';
import { useLocalPref, useMarket } from '../state/hooks';
import { useStore } from '../state/store';

export function CalculatorPage() {
  const s = useStore((x) => x.settings);
  const snap = useMarket();
  const [f, setF] = useLocalPref('calc', { itemId: '', capital: '', buy: '', sell: '', avail: '', fee: '' });
  const v = (x: string) => {
    const r = parsePrice(x);
    return r.ok ? r.value : null;
  };
  const capital = v(f.capital) ?? s.capital;
  const fee = f.fee !== '' ? v(f.fee) ?? 0 : s.salesFeePct;
  const res = calculate({ capital: capital ?? 0, buyPrice: v(f.buy) ?? 0, sellPrice: v(f.sell) ?? 0, available: v(f.avail), feePct: fee });

  const prefill = (id: string) => {
    const r = snap.rows.find((x) => x.item.id === id);
    if (!r) return setF({ ...f, itemId: id });
    setF({
      ...f,
      itemId: id,
      buy: priceToInput(r.sig.price != null && r.a.maxBuy != null && r.sig.price <= r.a.maxBuy ? r.sig.price : r.a.typicalBuy ?? r.a.lastAsk?.price),
      sell: priceToInput(r.a.targetSell != null ? Math.round(r.a.targetSell) : null),
      avail: r.a.lastAsk?.qty != null ? String(r.a.lastAsk.qty) : '',
    });
  };

  return (
    <>
      <PageHeader title="Калькулятор прибыли" subtitle="Оценка сделки с учётом капитала, доступного объёма и комиссии. Не предполагает, что весь товар будет продан." />
      <div className="grid gap-3 lg:grid-cols-[360px_1fr]">
        <Panel title="Параметры">
          <div className="space-y-3">
            <Field label="Заполнить из аналитики товара" hint="Покупка — текущая цена (если выгодна) или типичная цена окна покупки; продажа — цель продажи.">
              <select className="inp" value={f.itemId} onChange={(e) => prefill(e.target.value)}>
                <option value="">— вручную —</option>
                {snap.rows.map((r) => (
                  <option key={r.item.id} value={r.item.id}>
                    {r.item.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Доступная адена" hint={!f.capital && s.capital ? `из настроек: ${fmtCompact(s.capital)}` : undefined}>
              <PriceInput value={f.capital} onChange={(x) => setF({ ...f, capital: x })} placeholder={s.capital ? priceToInput(s.capital) : '500kk'} keyboard={s.entryKeyboard} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Цена покупки">
                <PriceInput value={f.buy} onChange={(x) => setF({ ...f, buy: x })} keyboard={s.entryKeyboard} />
              </Field>
              <Field label="Цена продажи">
                <PriceInput value={f.sell} onChange={(x) => setF({ ...f, sell: x })} keyboard={s.entryKeyboard} />
              </Field>
              <Field label="Доступно на рынке, шт." hint="пусто — без ограничения">
                <PriceInput value={f.avail} onChange={(x) => setF({ ...f, avail: x })} keyboard={s.entryKeyboard} />
              </Field>
              <Field label="Комиссия, %" hint={f.fee === '' ? `из настроек: ${s.salesFeePct}%` : undefined}>
                <PriceInput value={f.fee} onChange={(x) => setF({ ...f, fee: x })} placeholder={String(s.salesFeePct)} keyboard="decimal" />
              </Field>
            </div>
          </div>
        </Panel>
        <div className="space-y-3">
          {res.error && !res.valid ? (
            <Panel>
              <div className="text-sm text-muted">{res.error}</div>
            </Panel>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Stat label="Макс. количество" value={fmtInt(res.maxQty)} sub={res.limitedBy === 'market' ? 'ограничено объёмом рынка' : 'ограничено капиталом'} />
                <Stat label="Стоимость закупки" value={fmtCompact(res.totalCost)} sub={fmtPrice(res.totalCost)} />
                <Stat label="Свободная адена" value={fmtCompact(res.freeAdena)} />
                <Stat label="Выручка (100%)" value={fmtCompact(res.revenue)} sub={`после комиссии ${fee}%`} />
                <Stat label="Чистая прибыль (100%)" value={fmtCompact(res.netProfit)} tone={res.netProfit >= 0 ? 'up' : 'down'} />
                <Stat label="Доходность" value={<Pct v={res.roiPct} />} sub={`безубыточность: ${fmtPrice(res.breakEvenSellPrice)}`} />
              </div>
              <Panel title="Сценарии продажи" subtitle="Денежный результат учитывает всю закупку: непроданный остаток остаётся в запасе по себестоимости." bodyClass="p-0">
                <div className="overflow-x-auto">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Продано</th>
                        <th className="text-right">Кол-во</th>
                        <th className="text-right">Выручка</th>
                        <th className="text-right">Комиссия</th>
                        <th className="text-right">Прибыль по проданному</th>
                        <th className="text-right">Денежный итог</th>
                        <th className="text-right">Остаток в запасе</th>
                      </tr>
                    </thead>
                    <tbody>
                      {res.scenarios.map((sc) => (
                        <tr key={sc.sharePct}>
                          <td className="font-medium">{sc.sharePct}%</td>
                          <td className="num text-right">{fmtInt(sc.soldQty)}</td>
                          <td className="num text-right">{fmtPrice(sc.revenue)}</td>
                          <td className="num text-right text-muted">{fmtPrice(sc.fee)}</td>
                          <td className={cx('num text-right', sc.pnlOnSold >= 0 ? 'text-up' : 'text-down')}>{fmtPrice(sc.pnlOnSold)}</td>
                          <td className={cx('num text-right', sc.cashPnl >= 0 ? 'text-up' : 'text-down')}>{fmtPrice(sc.cashPnl)}</td>
                          <td className="num text-right text-muted">
                            {fmtInt(sc.unsoldQty)} шт. ({fmtCompact(sc.unsoldCost)})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </>
          )}
        </div>
      </div>
    </>
  );
}
