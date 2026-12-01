import { useEffect, useState } from 'react';
import type { Observation } from '../domain/types';
import { parsePrice, parseQty, priceToInput } from '../lib/price';
import { fromDateTimeInputs, toDateInput, toTimeInput } from '../lib/time';
import { useStore } from '../state/store';
import { Field, Modal, PriceInput, confirmDialog } from './ui';

/** Редактирование/удаление ошибочной записи наблюдения. */
export function ObservationEditor({ obs, onClose }: { obs: Observation | null; onClose: () => void }) {
  const s = useStore((x) => x.settings);
  const items = useStore((x) => x.items);
  const upsert = useStore((x) => x.upsert);
  const remove = useStore((x) => x.remove);
  const toast = useStore((x) => x.toast);
  const tz = s.timezone;
  const [f, setF] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!obs) return;
    setF({
      itemId: obs.itemId,
      date: toDateInput(obs.ts, tz),
      time: toTimeInput(obs.ts, tz),
      sellMin: priceToInput(obs.sellMin),
      buyMax: priceToInput(obs.buyMax),
      sellAvg: priceToInput(obs.sellAvg),
      sellQty: obs.sellQty != null ? String(obs.sellQty) : '',
      buyQty: obs.buyQty != null ? String(obs.buyQty) : '',
      offers: obs.offers != null ? String(obs.offers) : '',
      comment: obs.comment ?? '',
    });
  }, [obs, tz]);
  if (!obs) return null;
  const set = (k: string) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const parsed = {
    sellMin: parsePrice(f.sellMin),
    buyMax: parsePrice(f.buyMax),
    sellAvg: parsePrice(f.sellAvg),
    sellQty: parseQty(f.sellQty),
    buyQty: parseQty(f.buyQty),
    offers: parseQty(f.offers),
  };
  const ts = fromDateTimeInputs(f.date ?? '', f.time ?? '', tz);
  const allOk = Object.values(parsed).every((p) => p.ok) && ts != null;
  const val = (k: keyof typeof parsed) => (parsed[k].ok ? (parsed[k] as { value: number | null }).value : null);
  const hasPrice = val('sellMin') != null || val('buyMax') != null;

  const save = async () => {
    if (!allOk || !hasPrice) return;
    await upsert('observations', [
      { ...obs, itemId: f.itemId, ts: ts!, sellMin: val('sellMin'), buyMax: val('buyMax'), sellAvg: val('sellAvg'), sellQty: val('sellQty'), buyQty: val('buyQty'), offers: val('offers'), comment: f.comment || undefined },
    ]);
    toast('Запись обновлена');
    onClose();
  };
  const del = async () => {
    if (await confirmDialog({ title: 'Удалить запись?', text: 'Наблюдение будет удалено без возможности восстановления.', danger: true, confirmLabel: 'Удалить' })) {
      await remove('observations', [obs.id]);
      toast('Запись удалена');
      onClose();
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Редактирование наблюдения"
      footer={
        <>
          <button className="btn btn-danger mr-auto" onClick={del}>
            Удалить
          </button>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" disabled={!allOk || !hasPrice} onClick={save}>
            Сохранить
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Товар" className="col-span-2">
          <select className="inp" value={f.itemId} onChange={(e) => set('itemId')(e.target.value)}>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Дата (${tz})`}>
          <input type="date" className="inp" value={f.date ?? ''} onChange={(e) => set('date')(e.target.value)} />
        </Field>
        <Field label="Время">
          <input type="time" className="inp" value={f.time ?? ''} onChange={(e) => set('time')(e.target.value)} />
        </Field>
        <Field label="Мин. цена продажи">
          <PriceInput value={f.sellMin ?? ''} onChange={set('sellMin')} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Макс. цена скупки">
          <PriceInput value={f.buyMax ?? ''} onChange={set('buyMax')} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Средняя цена продажи">
          <PriceInput value={f.sellAvg ?? ''} onChange={set('sellAvg')} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Кол-во предложений">
          <PriceInput value={f.offers ?? ''} onChange={set('offers')} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Кол-во по мин. цене">
          <PriceInput value={f.sellQty ?? ''} onChange={set('sellQty')} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Кол-во в скупке">
          <PriceInput value={f.buyQty ?? ''} onChange={set('buyQty')} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Комментарий" className="col-span-2">
          <input className="inp" value={f.comment ?? ''} onChange={(e) => set('comment')(e.target.value)} />
        </Field>
      </div>
      {!hasPrice && <div className="mt-2 text-xs text-down">Нужна хотя бы одна цена.</div>}
    </Modal>
  );
}
