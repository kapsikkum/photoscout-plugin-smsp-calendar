import type { PluginContext, PluginEventLocation, PluginEventSourceResult, PluginRawEvent, ServerPlugin } from './sdk/server-api.js';
import { fetchSmspCalendar } from './scraper.js';

interface Settings {
  monthsAhead?: number;
}

const CACHE_MS = 6 * 3600_000;

interface Cached {
  at: number;
  events: PluginRawEvent[];
  key: string;
}

let cache: Cached | null = null;
let inFlight: Promise<PluginRawEvent[]> | null = null;

async function read(conf: Settings): Promise<PluginRawEvent[]> {
  const key = String(conf.monthsAhead ?? 12);
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_MS) return cache.events;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const events = await fetchSmspCalendar({ monthsAhead: conf.monthsAhead ?? 12 });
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
      description: 'Track days, ride days, drift nights, race meetings and club events from the SMSP Salesforce calendar, read directly from its Aura action.',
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
      try {
        const events = await read(conf());
        res.json({
          ok: true,
          events: events.length,
          next: events.slice(0, 5).map((e) => ({ title: e.title, startTime: e.startTime, venue: e.venueName })),
        });
      } catch (err) {
        res.status(502).json({ ok: false, error: (err as Error).message });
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

    ctx.log.info('SMSP calendar source ready (Salesforce Aura)');
  },
};

export default plugin;
