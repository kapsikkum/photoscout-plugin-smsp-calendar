import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auraBody, frameworkId, parseAuraResponse, toRawEvent } from '../src/scraper.js';

test('the Aura framework id is read from the page bootstrap URL', () => {
  const html = '<script src="/s/sfsites/l/%7B%22mode%22%3A%22PROD%22%2C%22fwuid%22%3A%22ABC123xyz%22%7D/app.js"></script>';
  assert.equal(frameworkId(html), 'ABC123xyz');
  assert.equal(frameworkId('{"fwuid":"plain-value"}'), 'plain-value');
  assert.equal(frameworkId('<html></html>'), null);
});

test('the action body asks for the configured month range', () => {
  const body = new URLSearchParams(auraBody(12, 'FW'));
  const message = JSON.parse(body.get('message') ?? '{}');
  const context = JSON.parse(body.get('aura.context') ?? '{}');
  assert.equal(message.actions[0].params.namespace, 'cccalendar');
  assert.equal(message.actions[0].params.classname, 'cccalendarController');
  assert.equal(message.actions[0].params.method, 'getEventsWithFrequency');
  assert.equal(message.actions[0].params.params.futureMonths, 12);
  assert.equal(message.actions[0].params.params.eventLimit, 2000);
  assert.equal(context.fwuid, 'FW');
});

test('the doubly wrapped Aura payload yields events', () => {
  const inner = JSON.stringify({
    siteUrl: 'https://events.sydneymotorsportpark.com.au/eventcalendar',
    eventsMap: {
      a: { Id: 'a', Subject: 'SMSP Track Day', StartDateTime: '2026-12-18T21:30:00.000+0000', EndDateTime: '2026-12-19T05:30:00.000+0000', Location: 'Gardner (GP)' },
    },
  });
  const events = parseAuraResponse({ actions: [{ state: 'SUCCESS', returnValue: { returnValue: inner } }] });
  assert.equal(events.length, 1);
  assert.equal(events[0].Subject, 'SMSP Track Day');
});

test('a Salesforce event becomes a PhotoScout event in UTC', () => {
  const event = toRawEvent({
    Id: '00U123',
    Subject: '  SMSP Night Sprint ',
    StartDateTime: '2026-12-18T07:30:00.000+0000',
    EndDateTime: '2026-12-18T11:30:00.000+0000',
    Location: 'Gardner (GP)',
    IsAllDayEvent: false,
  });
  assert.ok(event);
  assert.equal(event.sourceId, 'smsp:00U123');
  assert.equal(event.title, 'SMSP Night Sprint');
  assert.equal(event.startTime, '2026-12-18T07:30:00.000Z');
  assert.equal(event.endTime, '2026-12-18T11:30:00.000Z');
  assert.equal(event.dateOnly, false);
  assert.equal(event.venueName, 'Sydney Motorsport Park — Gardner (GP)');
  assert.equal(event.category, 'Motorsport');
  assert.match(event.imageUrl ?? '', /^https:\/\/cdn\.shopify\.com\//);
});

test('an all-day event uses its calendar date and is marked date-only', () => {
  const event = toRawEvent({ Id: 'b', Subject: 'Track day', ActivityDate: '2026-12-05', IsAllDayEvent: true });
  assert.ok(event);
  assert.equal(event.dateOnly, true);
  assert.equal(event.startTime, '2026-12-04T13:00:00.000Z');
});
