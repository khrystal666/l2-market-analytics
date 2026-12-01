// Работа с часовыми поясами через Intl (корректный учёт летнего/зимнего времени).
// Все хранимые метки — UTC ms. Отображение и группировка по часам — в выбранном поясе.

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  second: number;
  /** 0 = понедельник … 6 = воскресенье */
  weekday: number;
}

const partsFmt = new Map<string, Intl.DateTimeFormat>();
function getPartsFmt(tz: string): Intl.DateTimeFormat {
  let f = partsFmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partsFmt.set(tz, f);
  }
  return f;
}

const WD: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

// Небольшой кэш: аналитика многократно запрашивает части одних и тех же меток.
const partsCache = new Map<string, ZonedParts>();

export function zonedParts(ts: number, tz: string): ZonedParts {
  const key = tz + '|' + ts;
  const cached = partsCache.get(key);
  if (cached) return cached;
  const out: Partial<ZonedParts> = {};
  for (const p of getPartsFmt(tz).formatToParts(new Date(ts))) {
    switch (p.type) {
      case 'year': out.year = +p.value; break;
      case 'month': out.month = +p.value; break;
      case 'day': out.day = +p.value; break;
      case 'hour': out.hour = +p.value % 24; break;
      case 'minute': out.minute = +p.value; break;
      case 'second': out.second = +p.value; break;
      case 'weekday': out.weekday = WD[p.value]; break;
    }
  }
  const res = out as ZonedParts;
  if (partsCache.size > 50_000) partsCache.clear();
  partsCache.set(key, res);
  return res;
}

/** Смещение пояса относительно UTC в мс для момента ts. */
export function tzOffset(ts: number, tz: string): number {
  const p = zonedParts(ts, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/**
 * Локальное время в поясе tz → UTC ms.
 * Для несуществующего времени (переход на летнее) возвращает момент после перехода,
 * для неоднозначного (переход на зимнее) — первый из двух моментов.
 */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, tz: string): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  // кандидаты по смещениям до и после возможного перехода
  const cands = [...new Set([guess - 14 * HOUR, guess, guess + 14 * HOUR].map((p) => guess - tzOffset(p, tz)))];
  const matching = cands.filter((ts) => {
    const p = zonedParts(ts, tz);
    return p.year === year && p.month === month && p.day === day && p.hour === hour && p.minute === minute;
  });
  // неоднозначное время → более ранний момент; несуществующее (разрыв) → более поздний
  return matching.length ? Math.min(...matching) : Math.max(...cands);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function dayKey(ts: number, tz: string): string {
  const p = zonedParts(ts, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Значения для <input type="date"> и <input type="time">. */
export function toDateInput(ts: number, tz: string): string {
  return dayKey(ts, tz);
}
export function toTimeInput(ts: number, tz: string): string {
  const p = zonedParts(ts, tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

export function fromDateTimeInputs(date: string, time: string, tz: string): number | null {
  const dm = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const tm = time.match(/^(\d{1,2}):(\d{2})/);
  if (!dm || !tm) return null;
  const h = +tm[1];
  const mi = +tm[2];
  if (h > 23 || mi > 59) return null;
  return zonedToUtc(+dm[1], +dm[2], +dm[3], h, mi, tz);
}

/** Начало локальных суток (00:00) для момента ts. */
export function startOfZonedDay(ts: number, tz: string): number {
  const p = zonedParts(ts, tz);
  return zonedToUtc(p.year, p.month, p.day, 0, 0, tz);
}

/** Локальный час с дробной частью (14.5 = 14:30). */
export function zonedHourFloat(ts: number, tz: string): number {
  const p = zonedParts(ts, tz);
  return p.hour + p.minute / 60;
}

export const WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const WEEKDAYS_FULL = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];

export function fmtDateTime(ts: number | null | undefined, tz: string, withYear = false): string {
  if (ts == null) return '—';
  const p = zonedParts(ts, tz);
  return `${pad(p.day)}.${pad(p.month)}${withYear ? '.' + p.year : ''} ${pad(p.hour)}:${pad(p.minute)}`;
}
export function fmtDate(ts: number, tz: string): string {
  const p = zonedParts(ts, tz);
  return `${pad(p.day)}.${pad(p.month)}`;
}
export function fmtTime(ts: number, tz: string): string {
  const p = zonedParts(ts, tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}
export function fmtHour(h: number): string {
  const hh = ((Math.round(h) % 24) + 24) % 24;
  return `${pad(hh)}:00`;
}
/** Окно часов «14:00–16:00» с учётом перехода через полночь. */
export function fmtHourWindow(start: number, len: number): string {
  return `${fmtHour(start)}–${fmtHour((start + len) % 24)}`;
}

export function fmtAge(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  if (ms < 0) ms = 0;
  const min = Math.round(ms / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин`;
  const h = ms / HOUR;
  if (h < 24) return `${h < 10 ? h.toFixed(1).replace('.0', '') : Math.round(h)} ч`;
  const d = ms / DAY;
  return `${d < 10 ? d.toFixed(1).replace('.0', '') : Math.round(d)} дн`;
}

export function fmtDuration(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return '—';
  if (hours < 1) return `${Math.round(hours * 60)} мин`;
  if (hours < 48) return `${hours.toFixed(hours < 10 ? 1 : 0).replace('.0', '')} ч`;
  return `${(hours / 24).toFixed(1).replace('.0', '')} дн`;
}

/** Часы от h1 до h2 вперёд по кругу (0..24). */
export function forwardHours(from: number, to: number): number {
  return (((to - from) % 24) + 24) % 24;
}
