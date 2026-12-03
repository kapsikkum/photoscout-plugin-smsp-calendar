import { Browser, type Page } from './cdp.js';
import type { PluginRawEvent } from './sdk/server-api.js';

export const CALENDAR_URL = 'https://events.sydneymotorsportpark.com.au/eventcalendar/s/';

export interface ScrapeOptions {
  browserUrl: string;
  /** How many months after the current one to read. 12 covers a year. */
  monthsAhead?: number;
  timeZone?: string;
}

interface CalendarCard {
  id: string;
  title: string;
  date: string;
  time: string;
}

interface MonthData {
  head: string;
  events: CalendarCard[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Calendar labels use "8:30a", "2p", "6:30p". */
export function parseClock(label: string): { hour: number; minute: number } | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m?\b/i.exec(label.trim());
  if (!m) return null;
  let hour = Number(m[1]);
  if (hour < 1 || hour > 12) return null;
  if (m[3].toLowerCase() === 'p' && hour < 12) hour += 12;
  if (m[3].toLowerCase() === 'a' && hour === 12) hour = 0;
  return { hour, minute: Number(m[2] ?? 0) };
}

/** Offset of a zone from UTC at an instant, in milliseconds. */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(utcMs));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const hour = get('hour') === 24 ? 0 : get('hour');
  return Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second')) - utcMs;
}

/** A calendar wall-clock time in `timeZone` as a UTC ISO string. */
export function wallClockToUtc(
  year: number, monthIndex: number, day: number, hour: number, minute: number, timeZone: string
): string {
  const asUtc = Date.UTC(year, monthIndex, day, hour, minute);
  let guess = asUtc - zoneOffsetMs(asUtc, timeZone);
  guess = asUtc - zoneOffsetMs(guess, timeZone);
  return new Date(guess).toISOString();
}

/** "2026-12-05" and "8:30a" to a start time; a date alone becomes a date-only all-day start. */
export function startOf(date: string, time: string, timeZone = 'Australia/Sydney'): { startTime: string; dateOnly: boolean } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Unexpected calendar date: ${date}`);
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const day = Number(m[3]);
  const clock = parseClock(time);
  if (!clock) return { startTime: wallClockToUtc(year, monthIndex, day, 0, 0, timeZone), dateOnly: true };
  return { startTime: wallClockToUtc(year, monthIndex, day, clock.hour, clock.minute, timeZone), dateOnly: false };
}

/** Runs inside the page: the visible month and every event card on it. */
export function extractCalendarMonth(): MonthData {
  const host = Array.from(document.querySelectorAll('*')).find((el) => {
    const root = (el as HTMLElement).shadowRoot;
    return Boolean(root?.querySelector('td[data-date]'));
  }) as HTMLElement | undefined;
  const root = host?.shadowRoot;
  if (!root) return { head: '', events: [] };

  const head = (root.querySelector('.fc-center')?.textContent ?? '').trim();
  const days = Array.from(root.querySelectorAll('td[data-date]')).map((td) => ({
    date: td.getAttribute('data-date') ?? '',
    rect: td.getBoundingClientRect(),
  }));

  const events: CalendarCard[] = [];
  for (const anchor of Array.from(root.querySelectorAll('a.fc-event'))) {
    const rect = anchor.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const day = days.find((d) => x >= d.rect.left && x <= d.rect.right && y >= d.rect.top && y <= d.rect.bottom);
    if (!day?.date) continue;
    const title = (anchor.querySelector('.fc-title')?.textContent ?? anchor.textContent ?? '').trim();
    if (!title) continue;
    const time = (anchor.querySelector('.fc-time')?.textContent ?? '').trim();
    const id = anchor.getAttribute('data-event-id') ?? `${day.date}:${title}`;
    events.push({ id, title, date: day.date, time });
  }
  return { head, events };
}

/** Runs inside the page: return the calendar to the current month. */
export function clickToday(): boolean {
  const host = Array.from(document.querySelectorAll('*')).find((el) => {
    const root = (el as HTMLElement).shadowRoot;
    return Boolean(root?.querySelector('td[data-date]'));
  }) as HTMLElement | undefined;
  const button = host?.shadowRoot?.querySelector('.fc-today-button') as HTMLElement | null;
  if (!button) return false;
  button.click();
  return true;
}

/** Runs inside the page: show the next month. */
export function clickNextMonth(): boolean {
  const host = Array.from(document.querySelectorAll('*')).find((el) => {
    const root = (el as HTMLElement).shadowRoot;
    return Boolean(root?.querySelector('td[data-date]'));
  }) as HTMLElement | undefined;
  const button = host?.shadowRoot?.querySelector('.fc-next-button') as HTMLElement | null;
  if (!button) return false;
  button.click();
  return true;
}

/** Runs inside the page: true once the calendar component has painted a month. */
export function calendarReady(): boolean {
  return Array.from(document.querySelectorAll('*')).some((el) => Boolean((el as HTMLElement).shadowRoot?.querySelector('td[data-date]')));
}

async function waitFor(page: Page, check: () => Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await check()) return;
    await sleep(400);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/**
 * Read the Salesforce calendar behind Sydney Motorsport Park's /pages/calendar.
 *
 * The page is an Aura app that renders a FullCalendar inside a shadow root, so
 * neither HTML fetching nor the normal crawler sees its events. This drives the
 * same Chromium the Facebook reader uses, walks forward month by month, and
 * reads the event blocks by matching their boxes to the day cells behind them.
 */
export async function scrapeSmspCalendar(opts: ScrapeOptions): Promise<PluginRawEvent[]> {
  const months = Math.max(1, Math.min(24, Math.round(opts.monthsAhead ?? 12)));
  const timeZone = opts.timeZone?.trim() || 'Australia/Sydney';
  const browser = await Browser.connect(opts.browserUrl);
  const page = await browser.newPage();

  try {
    await page.goto(CALENDAR_URL, { waitMs: 5000, timeoutMs: 25_000 });
    await waitFor(page, () => page.evaluate<boolean>(calendarReady), 20_000, 'the SMSP calendar');

    await page.evaluate<boolean>(clickToday);
    await sleep(800);

    const found = new Map<string, CalendarCard>();
    const seenMonths = new Set<string>();
    for (let i = 0; i < months; i++) {
      const month = await page.evaluate<MonthData>(extractCalendarMonth);
      if (!month.head) break;
      if (seenMonths.has(month.head)) break;
      seenMonths.add(month.head);
      for (const card of month.events) found.set(`${card.date}:${card.id}`, card);
      if (i === months - 1) break;

      const before = month.head;
      if (!(await page.evaluate<boolean>(clickNextMonth))) break;
      await waitFor(
        page,
        async () => (await page.evaluate<MonthData>(extractCalendarMonth)).head !== before,
        10_000,
        `the month after ${before}`
      );
    }

    const now = Date.now() - 36 * 3600_000;
    const out: PluginRawEvent[] = [];
    for (const card of found.values()) {
      const { startTime, dateOnly } = startOf(card.date, card.time, timeZone);
      if (Date.parse(startTime) < now) continue;
      out.push({
        sourceId: `smsp:${card.date}:${card.id}`,
        title: card.title,
        description: 'Sydney Motorsport Park event.',
        startTime,
        dateOnly,
        venueName: 'Sydney Motorsport Park',
        address: 'Ferrers Road, Eastern Creek NSW 2766',
        lat: -33.8064,
        lng: 150.8686,
        url: CALENDAR_URL,
        category: 'Motorsport',
      });
    }
    out.sort((a, b) => a.startTime.localeCompare(b.startTime));
    return out;
  } finally {
    await page.close();
  }
}
