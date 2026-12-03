import { Browser } from './cdp.js';
import type { PluginContext, PluginEventLocation, PluginEventSourceResult, PluginRawEvent, ServerPlugin } from './sdk/server-api.js';
import { CALENDAR_URL, scrapeSmspCalendar } from './scraper.js';

interface Settings {
  browserUrl?: string;
  monthsAhead?: number;
  timeZone?: string;
}

const DEFAULT_BROWSER = 'http://127.0.0.1:9222';
const CACHE_MS = 6 * 3600_000;

interface Cached {
  at: number;
  events: PluginRawEvent[];
  key: string;
}

let cache: Cached | null = null;
let inFlight: Promise<PluginRawEvent[]> | null = null;

function browserUrlOf(conf: Settings): string {
  return conf.browserUrl?.trim() || DEFAULT_BROWSER;
}

async function read(conf: Settings): Promise<PluginRawEvent[]> {
  const key = `${browserUrlOf(conf)}|${conf.monthsAhead ?? 12}|${conf.timeZone ?? 'Australia/Sydney'}`;
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_MS) return cache.events;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const events = await scrapeSmspCalendar({
      browserUrl: browserUrlOf(conf),
      monthsAhead: conf.monthsAhead ?? 12,
      timeZone: conf.timeZone ?? 'Australia/Sydney',
    });
    cache = { at: Date.now(), key, events };
    return events;
  })().finally(() => { inFlight = null; });

  return inFlight;
}

const plugin: ServerPlugin = {
  activate(ctx: PluginContext) {
    const conf = (): Settings => ctx.settings.get() as Settings;

    ctx.events.registerSource({
      id: 'smsp-calendar',
      label: 'Sydney Motorsport Park calendar',
      description: 'Reads the SMSP event calendar through the stealth Chromium browser: track days, ride days, drift, race meetings and club events.',
      unofficial: true,
      async fetch(_area: PluginEventLocation): Promise<PluginEventSourceResult> {
        try {
          const events = await read(conf());
          ctx.log.info(`SMSP calendar: ${events.length} upcoming events`);
          return events;
        } catch (err) {
          throw new Error(`SMSP calendar: ${(err as Error).message}`);
        }
      },
    });

    ctx.events.registerImporter({
      id: 'smsp-calendar-link',
      label: 'SMSP calendar',
      match(url: string): boolean {
        return /sydneymotorsportpark\.com\.au\/(pages\/calendar|eventcalendar)/i.test(url);
      },
      async read(): Promise<readonly PluginRawEvent[] | null> {
        return read(conf());
      },
    });

    ctx.router.get('/status', async (_req, res) => {
      const settings = conf();
      try {
        const browser = await Browser.connect(browserUrlOf(settings));
        const version = await browser.getVersion();
        const events = await read(settings);
        res.json({
          ok: true,
          browserUrl: browserUrlOf(settings),
          browser: version.browser,
          events: events.length,
          next: events.slice(0, 5).map((e) => ({ title: e.title, startTime: e.startTime })),
        });
      } catch (err) {
        res.status(502).json({ ok: false, browserUrl: browserUrlOf(settings), error: (err as Error).message });
      }
    });

    ctx.router.post('/scrape-now', async (req, res) => {
      if (!ctx.auth.requireAdmin(req, res)) return;
      cache = null;
      try {
        const events = await read(conf());
        const stats = await ctx.events.ingest('smsp-calendar', events);
        res.json({ ok: true, found: events.length, ...stats });
      } catch (err) {
        res.status(502).json({ ok: false, error: (err as Error).message });
      }
    });

    ctx.log.info(`SMSP calendar source ready at ${CALENDAR_URL}`);
  },
};

export default plugin;
