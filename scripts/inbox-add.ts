/**
 * Добавляет партию цен (распознанных со скриншотов рынка) в public/inbox.json.
 *
 *   npx vite-node scripts/inbox-add.ts -- batch.json [--dry]
 *
 * batch.json:
 * {
 *   "date": "2026-12-01", "time": "21:30", "tz": "Europe/Rome", "note": "скриншоты рынка",
 *   "rows": [ { "item": "Coin of Luck (COL)", "sellMin": "1.2kk", "buyMax": "1.1kk", "sellQty": 5, "offers": 3 } ]
 * }
 * Название ищется в стартовом каталоге без учёта регистра; можно указать "itemId" явно.
 * Неизвестное название — ошибка (или новый товар, если в строке "allowNew": true).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDefaultItems } from '../src/domain/catalog';
import { parsePrice, parseQty, fmtPrice } from '../src/lib/price';
import { fromDateTimeInputs } from '../src/lib/time';
import { parseInbox, type InboxBatch, type InboxFile } from '../src/storage/inbox';

interface Row {
  item: string;
  itemId?: string;
  allowNew?: boolean;
  sellMin?: string | number | null;
  buyMax?: string | number | null;
  sellQty?: string | number | null;
  buyQty?: string | number | null;
  offers?: string | number | null;
  comment?: string;
}
interface Input {
  date: string;
  time: string;
  tz?: string;
  note?: string;
  rows: Row[];
}

const args = process.argv.slice(2).filter((a) => a !== '--');
const dry = args.includes('--dry');
const inputPath = args.find((a) => !a.startsWith('--'));
if (!inputPath) {
  console.error('Usage: npx vite-node scripts/inbox-add.ts -- batch.json [--dry]');
  process.exit(1);
}
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as Input;
const tz = input.tz ?? 'Europe/Rome';
const ts = fromDateTimeInputs(input.date, input.time, tz);
if (ts == null) throw new Error(`Неверные дата/время: ${input.date} ${input.time}`);

const catalog = buildDefaultItems(0);
const byName = new Map(catalog.map((i) => [i.name.toLowerCase(), i]));
const byId = new Map(catalog.map((i) => [i.id, i]));
const slug = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const num = (v: string | number | null | undefined, qty: boolean, field: string, row: string): number | null => {
  if (v == null || v === '') return null;
  const r = (qty ? parseQty : parsePrice)(String(v));
  if (!r.ok) throw new Error(`${row}: ${field} — ${r.error} (${v})`);
  return r.value;
};

const errors: string[] = [];
const batchId = `b-${input.date}-${input.time.replace(':', '')}-${Math.random().toString(36).slice(2, 7)}`;
const observations: InboxBatch['observations'] = [];
input.rows.forEach((r, i) => {
  try {
    const item = (r.itemId && byId.get(r.itemId)) || byName.get(r.item.trim().toLowerCase());
    if (!item && !r.allowNew) throw new Error(`«${r.item}» нет в каталоге (укажите itemId или allowNew)`);
    const itemId = item?.id ?? r.itemId ?? 'itm-' + slug(r.item);
    const o = {
      id: `${batchId}-${i}`,
      itemId,
      itemName: item?.name ?? r.item.trim(),
      ts,
      sellMin: num(r.sellMin, false, 'sellMin', r.item),
      buyMax: num(r.buyMax, false, 'buyMax', r.item),
      sellQty: num(r.sellQty, true, 'sellQty', r.item),
      buyQty: num(r.buyQty, true, 'buyQty', r.item),
      offers: num(r.offers, true, 'offers', r.item),
      comment: r.comment,
    };
    if (o.sellMin == null && o.buyMax == null) throw new Error(`«${r.item}»: нет ни одной цены`);
    if (observations.some((x) => x.itemId === itemId)) throw new Error(`«${r.item}»: товар повторяется в партии`);
    observations.push(o);
  } catch (e) {
    errors.push(String((e as Error).message));
  }
});

console.log(`Партия ${batchId}: ${input.date} ${input.time} (${tz}) = ${new Date(ts).toISOString()}`);
for (const o of observations) {
  console.log(`  ${o.itemName.padEnd(44)} продажа ${fmtPrice(o.sellMin).padStart(14)}  скупка ${fmtPrice(o.buyMax).padStart(14)}  кол-во ${o.sellQty ?? '—'}/${o.buyQty ?? '—'}`);
}
if (errors.length) {
  console.error('\nОШИБКИ:\n  ' + errors.join('\n  '));
  process.exit(2);
}
if (dry) {
  console.log('\n--dry: файл не изменён');
  process.exit(0);
}
const file = resolve('public/inbox.json');
const cur: InboxFile = parseInbox(JSON.parse(readFileSync(file, 'utf8'))) ?? { version: 1, batches: [] };
cur.batches.push({ id: batchId, createdAt: Date.now(), note: input.note, observations });
writeFileSync(file, JSON.stringify(cur, null, 1) + '\n');
console.log(`\nДобавлено в public/inbox.json: ${observations.length} наблюдений (всего партий: ${cur.batches.length})`);
