import type { PluginRawEvent } from './sdk/server-api.js';

export const CALENDAR_PAGE = 'https://events.sydneymotorsportpark.com.au/eventcalendar/s/';
export const AURA_URL = 'https://events.sydneymotorsportpark.com.au/eventcalendar/s/sfsites/aura?r=5&aura.ApexAction.execute=1';

/** A track photograph from SMSP's own product page, used as the default flyer. */
export const HERO_IMAGE = 'https://cdn.shopify.com/s/files/1/2158/7953/products/smsp-track-days-458698.jpg?v=1742863529&width=1200&height=675&crop=center';

export interface ScrapeOptions {
  /** How many months after the current one to ask for. 12 covers a year. */
  monthsAhead?: number;
}

interface AuraEvent {
  Id?: string;
  Subject?: string;
  StartDateTime?: string;
  EndDateTime?: string;
  ActivityDate?: string;
  Location?: string;
  IsAllDayEvent?: boolean;
}

interface AuraResponse {
  actions?: {
    state?: string;
    returnValue?: { returnValue?: string };
    message?: string;
  }[];
}

/** The framework id the Aura endpoint wants, from the page's bootstrap URL. */
export function frameworkId(html: string): string | null {
  const encoded = /fwuid%22%3A%22([^%"]+)/.exec(html)?.[1];
  if (encoded) return decodeURIComponent(encoded);
  return /"fwuid"\s*:\s*"([^"]+)"/.exec(html)?.[1] ?? null;
}

/** The action body Salesforce's own calendar component posts. */
export function auraBody(monthsAhead: number, fwuid: string): string {
  const message = {
    actions: [{
      id: '110;a',
      descriptor: 'aura://ApexActionController/ACTION$execute',
      callingDescriptor: 'UNKNOWN',
      params: {
        namespace: 'cccalendar',
        classname: 'cccalendarController',
        method: 'getEventsWithFrequency',
        params: {
          pastMonths: 1,
          futureMonths: Math.max(1, Math.min(24, Math.round(monthsAhead))),
          rangeFrequency: 'MONTH',
          eventLimit: 2000,
          whatId: '',
          whoId: '',
          ownerId: '',
        },
        cacheable: false,
        isContinuation: false,
      },
    }],
  };
  const context = { mode: 'PROD', fwuid, app: 'siteforce:communityApp' };
  return new URLSearchParams({
    message: JSON.stringify(message),
    'aura.context': JSON.stringify(context),
    'aura.pageURI': '/eventcalendar/s/',
    'aura.token': 'null',
  }).toString();
}

/** Salesforce wraps the calendar payload in one more JSON string. */
export function parseAuraResponse(payload: unknown): AuraEvent[] {
  const outer = payload as AuraResponse;
  const action = outer.actions?.[0];
  if (!action) throw new Error('Salesforce returned no action');
  if (action.state !== 'SUCCESS') throw new Error(action.message || `Salesforce action ${action.state ?? 'failed'}`);
  const inner = action.returnValue?.returnValue;
  if (!inner) throw new Error('Salesforce returned no calendar data');
  const data = JSON.parse(inner) as { eventsMap?: Record<string, AuraEvent> };
  return Object.values(data.eventsMap ?? {});
}

function iso(value: string | undefined): string | null {
  if (!value) return null;
  const at = new Date(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** One Salesforce Event as the event engine's raw shape. */
export function toRawEvent(ev: AuraEvent): PluginRawEvent | null {
  if (!ev.Id || !ev.Subject) return null;
  const start = iso(ev.StartDateTime);
  const allDayDate = ev.ActivityDate ? `${ev.ActivityDate}T00:00:00+11:00` : null;
  const startTime = start ?? (allDayDate ? iso(allDayDate) : null);
  if (!startTime) return null;
  const endTime = iso(ev.EndDateTime) ?? undefined;
  const location = ev.Location?.trim();
  return {
    sourceId: `smsp:${ev.Id}`,
    title: ev.Subject.trim(),
    description: location ? `Sydney Motorsport Park event. Location: ${location}.` : 'Sydney Motorsport Park event.',
    startTime,
    ...(endTime ? { endTime } : {}),
    dateOnly: ev.IsAllDayEvent === true || !start,
    venueName: location ? `Sydney Motorsport Park — ${location}` : 'Sydney Motorsport Park',
    address: 'Ferrers Road, Eastern Creek NSW 2766',
    lat: -33.8064,
    lng: 150.8686,
    url: CALENDAR_PAGE,
    imageUrl: HERO_IMAGE,
    category: 'Motorsport',
  };
}

/**
 * Read SMSP's calendar straight from the Salesforce Aura action behind it.
 *
 * The rendered page uses `cccalendarController.getEventsWithFrequency` with
 * `futureMonths` set to 12; replaying that action returns every event for the
 * range in one 700 KB response, with UTC start/end times and the circuit
 * location. No browser, cookies or Aura token are required. The only value
 * that changes is `fwuid`, which is read from the public calendar page.
 */
export async function fetchSmspCalendar(opts: ScrapeOptions = {}): Promise<PluginRawEvent[]> {
  const page = await fetch(CALENDAR_PAGE, {
    headers: { accept: 'text/html', 'user-agent': 'PhotoScout/1.0 (+https://github.com/kapsikkum/photoscout)' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!page.ok) throw new Error(`HTTP ${page.status} from the SMSP calendar page`);
  const html = await page.text();
  const fwuid = frameworkId(html);
  if (!fwuid) throw new Error('Could not find the Aura framework id on the SMSP calendar page');

  const response = await fetch(AURA_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      accept: 'application/json',
      origin: 'https://events.sydneymotorsportpark.com.au',
      referer: CALENDAR_PAGE,
      'user-agent': 'PhotoScout/1.0 (+https://github.com/kapsikkum/photoscout)',
    },
    body: auraBody(opts.monthsAhead ?? 12, fwuid),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} from the SMSP Aura action`);

  const now = Date.now() - 36 * 3600_000;
  const out: PluginRawEvent[] = [];
  const seen = new Set<string>();
  for (const raw of parseAuraResponse(await response.json())) {
    const event = toRawEvent(raw);
    if (!event || seen.has(event.sourceId)) continue;
    if (Date.parse(event.startTime) < now) continue;
    seen.add(event.sourceId);
    out.push(event);
  }
  out.sort((a, b) => a.startTime.localeCompare(b.startTime));
  return out;
}
