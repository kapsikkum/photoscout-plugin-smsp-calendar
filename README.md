# Sydney Motorsport Park Calendar for PhotoScout

A PhotoScout event source for [Sydney Motorsport Park](https://www.sydneymotorsportpark.com.au/pages/calendar). It reads track days, ride days, drift nights, race meetings and club events from the circuit's Salesforce calendar and adds them to the Events page.

## How it reads the calendar

The SMSP page is a Salesforce Experience Cloud site. The calendar component calls:

```
cccalendarController.getEventsWithFrequency
```

through Salesforce's Aura endpoint. Replaying that action returns every event for the requested range in one JSON response, with UTC start/end times, subject and circuit location. No browser, cookie, Aura token or HTML scraping is involved.

The only value that changes is `fwuid`, which the plugin reads from the public calendar page on each fetch.

## Requirements

- PhotoScout 1.3 or newer.
- Outbound HTTPS to `events.sydneymotorsportpark.com.au`.

No Chromium and no Facebook cookie.

## Install

```bash
npm install
npm run check
```

Upload `dist/events.24thframe.smsp-calendar-1.1.1.zip` under **Settings → Manage plugins → Upload**, or install it from the registry.

Then enable it. It appears under **Settings → Events → Sources** as **Sydney Motorsport Park calendar**. The default asks for 12 months ahead; raise it to 24 in the plugin settings if wanted.

## What it adds

- An event source, run once per events refresh. Results are cached for six hours, so several active areas do not call Salesforce repeatedly.
- A link importer: pasting `https://www.sydneymotorsportpark.com.au/pages/calendar` into **Add from a link** reads the same calendar.
- `GET /api/plugins/events.24thframe.smsp-calendar/status` for the next few events.
- `POST /api/plugins/events.24thframe.smsp-calendar/scrape-now` for admins to refresh and ingest immediately.

Each event gets the circuit's address and coordinates, so normal area culling applies. Add a Sydney area in **Settings → Areas** if you want SMSP events alongside a Bathurst-only feed.

## Development

```bash
npm run typecheck
npm test
npm run build
```

## Known limits

- It depends on the public `cccalendarController` Aura action. If SMSP changes calendar vendor or action, the plugin needs updating.
- Venue includes the circuit location (`Gardner (GP)`, `Skid Pan`, `Skid Circuit`, …), but not the finer popover description.
- Event links point at the calendar, because Salesforce event ids have no public detail URL.
