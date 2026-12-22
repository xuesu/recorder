const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const recurringSource = fs.readFileSync(
  path.join(__dirname, '../../codebase/sources/ext/dhtmlxscheduler_recurring.js'),
  'utf8'
);

function makeScheduler() {
  const scheduler = {
    config: { lightbox: {}, multi_day: true },
    form_blocks: {},
    date: {
      add(date, count) {
        const next = new Date(date);
        next.setDate(next.getDate() + count);
        return next;
      }
    },
    _events: {},
    _min_date: new Date('2020-01-01T00:00:00Z'),
    _max_date: new Date('2020-01-04T00:00:00Z'),
    _copy_event(event) { return { ...event }; },
    isOneDayEvent() { return true; },
    get_visible_events() { return Object.values(this._events); },
    getEvent(id) { return this._events[id]; },
    addEvent(event) {
      this._events[event.id] = event;
      return event.id;
    },
    attachEvent() {},
    updateEvent() {},
    showLightbox() {}
  };
  vm.runInNewContext(recurringSource, {
    Scheduler: { plugin: install => install(scheduler) },
    Date,
    Math
  });
  return scheduler;
}

function addSeriesAndChild(scheduler, overrides = {}) {
  const series = {
    id: 'series',
    start_date: new Date('2020-01-01T11:00:00Z'),
    end_date: new Date('2020-01-04T00:00:00Z'),
    event_length: 3600,
    rec_type: overrides.rec_type || 'day_1___#no',
    text: 'series'
  };
  scheduler.addEvent(series);

  const child = {
    id: 'child',
    event_pid: series.id,
    event_length: Date.parse('2020-01-02T09:00:00Z') / 1000,
    start_date: new Date(overrides.start_date || '2020-01-02T09:00:00Z'),
    end_date: new Date(overrides.end_date || '2020-01-02T10:00:00Z'),
    is_finished: overrides.is_finished ?? 'true',
    rec_type: ''
  };
  scheduler.addEvent(child);
  return { series, child };
}

function renderedOccurrences(scheduler, series) {
  const occurrences = [];
  scheduler.repeat_date(series, occurrences, false);
  return occurrences;
}

test('finished past child suppresses rescheduled virtual occurrence on the same UTC day', () => {
  const scheduler = makeScheduler();
  const { series, child } = addSeriesAndChild(scheduler);
  const occurrences = renderedOccurrences(scheduler, series);

  assert.equal(occurrences.some(event => event.start_date.getUTCDate() === 2), false);
  assert.equal(occurrences.some(event => event.start_date.getUTCDate() === 1), true);
  assert.equal(scheduler.getEvent(child.id), child);
  const visible = scheduler.get_visible_events();
  assert.equal(visible.filter(event => event.id === child.id).length, 1);
  assert.equal(visible.some(event => event.event_pid === series.id && event.id !== child.id && event.start_date.getUTCDate() === 2), false);
  assert.equal(child._pid_time, child.event_length * 1000);
});

test('unfinished child and disabled option retain the virtual occurrence', () => {
  for (const overrides of [{ is_finished: 'false' }, {}]) {
    const scheduler = makeScheduler();
    const { series } = addSeriesAndChild(scheduler, overrides);
    if (overrides.is_finished !== 'false') {
      scheduler.config.alow_ignoring_daily_reschedule = false;
    }
    assert.equal(renderedOccurrences(scheduler, series).some(event => event.start_date.getUTCDate() === 2), true);
  }
});

test('non-daily series does not get a UTC-day marker', () => {
  const scheduler = makeScheduler();
  const { child } = addSeriesAndChild(scheduler, { rec_type: 'month_1___#no' });
  assert.equal(scheduler._get_rec_marker(Date.parse('2020-01-02T00:00:00Z'), 'series'), undefined);
  assert.equal(scheduler._get_rec_marker(child.event_length * 1000, 'series'), child);
});

test('future child start does not get a UTC-day marker', () => {
  const scheduler = makeScheduler();
  addSeriesAndChild(scheduler, {
    start_date: '2100-01-02T09:00:00Z',
    end_date: '2100-01-02T10:00:00Z'
  });
  assert.equal(scheduler._get_rec_marker(Date.parse('2020-01-02T00:00:00Z'), 'series'), undefined);
});

test('past child start gets a marker even when its end is in the future', () => {
  const scheduler = makeScheduler();
  const { child } = addSeriesAndChild(scheduler, { end_date: '2100-01-02T10:00:00Z' });
  assert.equal(scheduler._get_rec_marker(Date.parse('2020-01-02T00:00:00Z'), 'series'), child);
});

test('child loaded before its parent gets a marker when the parent arrives', () => {
  const scheduler = makeScheduler();
  const child = {
    id: 'child',
    event_pid: 'series',
    event_length: Date.parse('2020-01-02T09:00:00Z') / 1000,
    start_date: new Date('2020-01-02T09:00:00Z'),
    end_date: new Date('2020-01-02T10:00:00Z'),
    is_finished: 'true',
    rec_type: ''
  };
  scheduler.addEvent(child);
  assert.equal(scheduler._get_rec_marker(Date.parse('2020-01-02T00:00:00Z'), 'series'), undefined);

  scheduler.addEvent({
    id: 'series',
    start_date: new Date('2020-01-01T11:00:00Z'),
    end_date: new Date('2020-01-04T00:00:00Z'),
    event_length: 3600,
    rec_type: 'day_1___#no'
  });
  assert.equal(scheduler._get_rec_marker(Date.parse('2020-01-02T00:00:00Z'), 'series'), child);
});
