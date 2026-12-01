import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Observation } from '../domain/types';
import { findDuplicateObservations, importObservationsCsv, makeBackup, observationsToCsv, parseCsv, validateBackup } from './backup';
import { IndexedDbRepository } from './indexedDb';

const obs = (id: string, ts: number, sellMin: number | null, itemId = 'itm-ancient-adena'): Observation => ({ id, itemId, ts, sellMin, buyMax: null, createdAt: Number(id.replace(/\D/g, '')) || 0 });

describe('IndexedDB repository', () => {
  it('seeds catalog once, persists records and settings', async () => {
    const repo = new IndexedDbRepository('test-db-1');
    const first = await repo.loadAll();
    expect(first.items.length).toBeGreaterThan(50);
    expect(first.items.every((i) => !i.active)).toBe(true);
    await repo.put('observations', [obs('o1', 1000, 3.5)]);
    await repo.saveSettings({ ...first.settings, salesFeePct: 5 });
    const again = await new IndexedDbRepository('test-db-1').loadAll();
    expect(again.observations).toHaveLength(1);
    expect(again.observations[0].sellMin).toBe(3.5);
    expect(again.settings.salesFeePct).toBe(5);
    expect(again.items.length).toBe(first.items.length);
    await repo.remove('observations', ['o1']);
    expect((await repo.loadAll()).observations).toHaveLength(0);
  });

  it('backup round-trip through replaceAll', async () => {
    const repo = new IndexedDbRepository('test-db-2');
    const data = await repo.loadAll();
    data.observations = [obs('o1', 1000, 10), obs('o2', 2000, null)];
    data.observations[1].buyMax = 9;
    const file = JSON.parse(JSON.stringify(makeBackup(data)));
    const rep = validateBackup(file);
    expect(rep.ok).toBe(true);
    await repo.replaceAll(rep.data!);
    const loaded = await repo.loadAll();
    expect(loaded.observations).toHaveLength(2);
    // пустое поле остаётся null, не превращается в 0
    expect(loaded.observations.find((o) => o.id === 'o2')!.sellMin).toBeNull();
  });
});

describe('backup validation', () => {
  it('rejects foreign files and filters broken records', () => {
    expect(validateBackup({ foo: 1 }).ok).toBe(false);
    const rep = validateBackup({
      app: 'l2-market-analytics',
      schemaVersion: 1,
      data: {
        items: [{ id: 'a', name: 'A' }],
        observations: [obs('o1', 1, 5, 'a'), { id: 'bad', itemId: 'a', ts: 'x' }, obs('o3', 2, 5, 'missing')],
      },
    });
    expect(rep.ok).toBe(true);
    expect(rep.data!.observations).toHaveLength(1);
    expect(rep.warnings.join(' ')).toMatch(/некорректных/);
  });

  it('detects duplicates by item + minute', () => {
    const d = findDuplicateObservations([obs('o1', 60_000, 1), obs('o2', 60_500, 2), obs('o3', 120_000, 3)]);
    expect(d.map((x) => x.id)).toEqual(['o2']);
  });
});

describe('CSV', () => {
  const items = [{ id: 'itm-ancient-adena', name: 'Ancient Adena', categoryId: 'c', active: true, favorite: false, archived: false, sortOrder: 0, createdAt: 0 }];
  it('parses quoted fields and semicolons', () => {
    expect(parseCsv('a;b\n"x;1";"he said ""hi"""\n')).toEqual([['a', 'b'], ['x;1', 'he said "hi"']]);
  });
  it('round-trips observations and skips duplicates', () => {
    const o = [obs('o1', Date.UTC(2026, 5, 1, 12), 3.25)];
    const csv = observationsToCsv(o, items, 'Europe/Rome');
    const r = importObservationsCsv(csv, items, [], 'Europe/Rome');
    expect(r.errors).toEqual([]);
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0].ts).toBe(o[0].ts);
    expect(r.observations[0].sellMin).toBe(3.25);
    const r2 = importObservationsCsv(csv, items, o, 'Europe/Rome');
    expect(r2.duplicates).toBe(1);
    expect(r2.observations).toHaveLength(0);
  });
  it('accepts local date/time, k-suffixes and reports bad rows', () => {
    const csv = 'item,local_date,local_time,sell_min,buy_max\nAncient Adena,2026-07-02,00:30,1.5k,\nAncient Adena,2026-07-02,01:30,abc,\nUnknown,2026-07-02,01:30,5,\n';
    const r = importObservationsCsv(csv, items, [], 'Europe/Rome');
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0].sellMin).toBe(1500);
    expect(r.observations[0].buyMax).toBeNull();
    expect(r.observations[0].ts).toBe(Date.UTC(2026, 6, 1, 22, 30));
    expect(r.errors.length).toBe(1);
    expect(r.unknownItems).toEqual(['Unknown']);
  });
});
