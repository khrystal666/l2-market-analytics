import {
  SCHEMA_VERSION,
  type AppData,
  type BackupFile,
  type Item,
  type Observation,
  type Trade,
} from '../domain/types';
import { newId } from '../lib/id';
import { parsePrice } from '../lib/price';
import { fmtDateTime, fromDateTimeInputs } from '../lib/time';
import { mergeSettings } from './indexedDb';

// ───────────── JSON ─────────────

export function makeBackup(data: AppData): BackupFile {
  return { app: 'l2-market-analytics', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), data };
}

export interface ValidationReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  data?: AppData;
  counts?: Record<string, number>;
}

const isNum = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
const isNumOrNull = (x: unknown) => x == null || isNum(x);

/** Проверка резервной копии перед импортом. */
export function validateBackup(raw: unknown): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const f = raw as Partial<BackupFile>;
  if (!f || typeof f !== 'object' || f.app !== 'l2-market-analytics' || !f.data) {
    return { ok: false, errors: ['Файл не является резервной копией L2 Market Analytics'], warnings };
  }
  if ((f.schemaVersion ?? 0) > SCHEMA_VERSION) warnings.push('Файл создан более новой версией приложения');
  const d = f.data as Partial<AppData>;
  const arr = <T,>(x: T[] | undefined, name: string): T[] => {
    if (x == null) {
      warnings.push(`Нет раздела «${name}» — будет пустым`);
      return [];
    }
    if (!Array.isArray(x)) {
      errors.push(`Раздел «${name}» повреждён`);
      return [];
    }
    return x;
  };
  const categories = arr(d.categories, 'категории').filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string');
  const items = arr(d.items, 'товары').filter((i) => i && typeof i.id === 'string' && typeof i.name === 'string');
  const itemIds = new Set(items.map((i) => i.id));
  let badObs = 0;
  let orphan = 0;
  const observations = arr(d.observations, 'наблюдения').filter((o) => {
    const ok = o && typeof o.id === 'string' && isNum(o.ts) && isNumOrNull(o.sellMin) && isNumOrNull(o.buyMax) && (o.sellMin != null || o.buyMax != null);
    if (!ok) badObs++;
    else if (!itemIds.has(o.itemId)) orphan++;
    return ok && itemIds.has(o.itemId);
  });
  const trades = arr(d.trades, 'сделки').filter((t) => t && typeof t.id === 'string' && isNum(t.ts) && isNum(t.qty) && isNum(t.price) && itemIds.has(t.itemId));
  const listings = arr(d.listings, 'лоты').filter((l) => l && typeof l.id === 'string' && isNum(l.listedAt) && itemIds.has(l.itemId));
  const events = arr(d.events, 'события').filter((e) => e && typeof e.id === 'string' && isNum(e.ts));
  if (badObs) warnings.push(`${badObs} некорректных наблюдений пропущено`);
  if (orphan) warnings.push(`${orphan} наблюдений без товара пропущено`);
  const dup = findDuplicateObservations(observations).length;
  if (dup) warnings.push(`${dup} возможных дублей наблюдений (тот же товар и минута)`);
  const data: AppData = { categories, items, observations, trades, listings, events, settings: mergeSettings(d.settings) };
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    data,
    counts: {
      categories: categories.length,
      items: items.length,
      observations: observations.length,
      trades: trades.length,
      listings: listings.length,
      events: events.length,
    },
  };
}

/** Ключ дубля: товар + минута. */
export function obsKey(o: Pick<Observation, 'itemId' | 'ts'>): string {
  return o.itemId + '@' + Math.floor(o.ts / 60000);
}

export function findDuplicateObservations(obs: Observation[]): Observation[] {
  const seen = new Set<string>();
  const dups: Observation[] = [];
  for (const o of [...obs].sort((a, b) => a.createdAt - b.createdAt)) {
    const k = obsKey(o);
    if (seen.has(k)) dups.push(o);
    else seen.add(k);
  }
  return dups;
}

// ───────────── CSV ─────────────

function csvEscape(v: unknown): string {
  if (v == null) return '';
  const s = String(v);
  return /[",;\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(rows: unknown[][]): string {
  return '﻿' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
}

export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const firstLine = t.split(/\r?\n/, 1)[0] ?? '';
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) {
      row.push(cur);
      cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += c;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export const OBS_CSV_HEADER = ['item', 'datetime_utc', 'local_date', 'local_time', 'sell_min', 'buy_max', 'sell_avg', 'sell_qty', 'buy_qty', 'offers', 'comment'];

export function observationsToCsv(obs: Observation[], items: Item[], tz: string): string {
  const name = new Map(items.map((i) => [i.id, i.name]));
  const sorted = [...obs].sort((a, b) => a.ts - b.ts);
  return toCsv([
    OBS_CSV_HEADER,
    ...sorted.map((o) => {
      const [d, t] = fmtDateTime(o.ts, tz, true).split(' ');
      const [dd, mm, yy] = d.split('.');
      return [name.get(o.itemId) ?? o.itemId, new Date(o.ts).toISOString(), `${yy}-${mm}-${dd}`, t, o.sellMin, o.buyMax, o.sellAvg, o.sellQty, o.buyQty, o.offers, o.comment];
    }),
  ]);
}

export function tradesToCsv(trades: Trade[], items: Item[], tz: string): string {
  const name = new Map(items.map((i) => [i.id, i.name]));
  return toCsv([
    ['item', 'datetime_utc', 'local_datetime', 'side', 'qty', 'price', 'total', 'fee', 'note'],
    ...[...trades]
      .sort((a, b) => a.ts - b.ts)
      .map((t) => [name.get(t.itemId) ?? t.itemId, new Date(t.ts).toISOString(), fmtDateTime(t.ts, tz, true), t.side, t.qty, t.price, t.qty * t.price, t.fee, t.note]),
  ]);
}

export interface CsvImportResult {
  observations: Observation[];
  errors: string[];
  duplicates: number;
  unknownItems: string[];
}

/**
 * Импорт наблюдений из CSV. Колонки: item, datetime_utc ИЛИ (local_date + local_time), sell_min, buy_max,
 * необяз.: sell_avg, sell_qty, buy_qty, offers, comment. Поддерживаются сокращения k/kk.
 */
export function importObservationsCsv(text: string, items: Item[], existing: Observation[], tz: string): CsvImportResult {
  const rows = parseCsv(text);
  const errors: string[] = [];
  const unknown = new Set<string>();
  if (rows.length < 2) return { observations: [], errors: ['Файл пуст или без данных'], duplicates: 0, unknownItems: [] };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (n: string) => header.indexOf(n);
  const ci = { item: col('item'), utc: col('datetime_utc'), date: col('local_date'), time: col('local_time'), sell: col('sell_min'), buy: col('buy_max'), avg: col('sell_avg'), sq: col('sell_qty'), bq: col('buy_qty'), off: col('offers'), com: col('comment') };
  if (ci.item < 0 || (ci.utc < 0 && (ci.date < 0 || ci.time < 0)) || (ci.sell < 0 && ci.buy < 0)) {
    return { observations: [], errors: ['Нужны колонки: item, datetime_utc (или local_date + local_time), sell_min и/или buy_max'], duplicates: 0, unknownItems: [] };
  }
  const byName = new Map(items.map((i) => [i.name.trim().toLowerCase(), i]));
  const byId = new Map(items.map((i) => [i.id, i]));
  const keys = new Set(existing.map(obsKey));
  let duplicates = 0;
  const out: Observation[] = [];
  const num = (r: string[], i: number, line: number, field: string): number | null | undefined => {
    if (i < 0) return null;
    const p = parsePrice(r[i]);
    if (!p.ok) {
      errors.push(`Строка ${line}: ${field} — ${p.error}`);
      return undefined;
    }
    return p.value;
  };
  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    const nm = (r[ci.item] ?? '').trim();
    const item = byName.get(nm.toLowerCase()) ?? byId.get(nm);
    if (!item) {
      unknown.add(nm);
      return;
    }
    let ts: number | null = null;
    if (ci.utc >= 0 && r[ci.utc]?.trim()) {
      const t = Date.parse(r[ci.utc].trim());
      ts = Number.isFinite(t) ? t : null;
    } else if (ci.date >= 0) {
      ts = fromDateTimeInputs((r[ci.date] ?? '').trim(), (r[ci.time] ?? '').trim(), tz);
    }
    if (ts == null) {
      errors.push(`Строка ${line}: неверная дата/время`);
      return;
    }
    const sellMin = num(r, ci.sell, line, 'sell_min');
    const buyMax = num(r, ci.buy, line, 'buy_max');
    const sellAvg = num(r, ci.avg, line, 'sell_avg');
    const sellQty = num(r, ci.sq, line, 'sell_qty');
    const buyQty = num(r, ci.bq, line, 'buy_qty');
    const offers = num(r, ci.off, line, 'offers');
    if ([sellMin, buyMax, sellAvg, sellQty, buyQty, offers].some((x) => x === undefined)) return;
    if (sellMin == null && buyMax == null) {
      errors.push(`Строка ${line}: нет ни одной цены`);
      return;
    }
    const o: Observation = {
      id: newId('o'),
      itemId: item.id,
      ts,
      sellMin: sellMin ?? null,
      buyMax: buyMax ?? null,
      sellAvg: sellAvg ?? null,
      sellQty: sellQty ?? null,
      buyQty: buyQty ?? null,
      offers: offers ?? null,
      comment: ci.com >= 0 ? r[ci.com] || undefined : undefined,
      createdAt: Date.now(),
    };
    const k = obsKey(o);
    if (keys.has(k)) {
      duplicates++;
      return;
    }
    keys.add(k);
    out.push(o);
  });
  return { observations: out, errors, duplicates, unknownItems: [...unknown].filter(Boolean) };
}

export function downloadText(filename: string, text: string, mime = 'application/json') {
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function fileStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
