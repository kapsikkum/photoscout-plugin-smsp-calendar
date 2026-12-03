# Sydney Motorsport Park Calendar for PhotoScout

A PhotoScout event source for [Sydney Motorsport Park](https://www.sydneymotorsportpark.com.au/pages/calendar). It reads the circuit's full event calendar — track days, ride days, drift nights, race meetings and club events — and adds them to the Events page.

## Why a plugin

The SMSP page embeds a Salesforce Experience Cloud calendar that renders client-side inside a shadow root. A normal HTTP fetch and the crawler only see a loading shell. This plugin drives the same stealth Chromium that PhotoScout's Facebook reader uses, walks the calendar forward month by month, and reads the event blocks from the rendered DOM.

## Requirements

- PhotoScout 1.3 or newer.
- A Chromium with the DevTools protocol reachable at `http://127.0.0.1:9222`.
  - Docker Compose: `docker compose up -d chromium` (the core stack includes it).
  - NixOS: `services.photoscout.chromium.enable = true`, or run Chromium yourself.
  - Check: `curl http://127.0.0.1:9222/json/version`.

No cookie is needed. The calendar is public.

## Install

```bash
npm install
npm run check
```

Upload `dist/events.24thframe.smsp-calendar-1.0.0.zip` under **Settings → Manage plugins → Upload**, or publish it through the plugin registry.

Then enable it. It appears under **Settings → Events → Sources** as **Sydney Motorsport Park calendar**. The default reads 12 months ahead; raise it to 24 in the plugin settings if wanted.

## What it adds

- An event source, run once per events refresh. Results are cached for six hours, so several active areas do not scrape the calendar repeatedly.
- A link importer: pasting `https://www.sydneymotorsportpark.com.au/pages/calendar` into **Add from a link** reads the same calendar.
- `GET /api/plugins/events.24thframe.smsp-calendar/status` for a connection check and the next few events.
- `POST /api/plugins/events.24thframe.smsp-calendar/scrape-now` for admins to refresh and ingest immediately.

Each event gets the circuit's address and coordinates, so normal area culling applies. Add a Sydney area in **Settings → Areas** if you want SMSP events alongside a Bathurst-only feed.

## Development

```bash
npm run typecheck
npm test
npm run build
```

The calendar DOM is FullCalendar 4 inside a shadow root. `src/scraper.ts` finds the host with `td[data-date]`, matches each event's bounding box to the day cell behind it, and reads the `fc-title` and `fc-time` labels. `src/cdp.ts` is a small CDP client; it has no dependency on PhotoScout internals.

## Known limits

- It reads what the calendar renders. If SMSP changes the calendar component or hides months behind different navigation, the extractor needs updating.
- Venue is fixed to Sydney Motorsport Park; the popover's finer location (e.g. "Gardner (GP)") is not read.
- Event links point at the calendar, because the Salesforce event id has no public detail URL.
