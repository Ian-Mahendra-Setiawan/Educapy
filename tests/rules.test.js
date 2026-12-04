process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const r = require('../src/rules/scheduleRules');

test('slot valid: Senin-Jumat 08:00-19:00 (selesai maks 20:00)', () => {
  assert.equal(r.validateSlot({ day_of_week: 1, start_time: '08:00' }).ok, true);
  assert.equal(r.validateSlot({ day_of_week: 5, start_time: '19:00' }).ok, true);
  assert.equal(r.slotEnd('19:00'), '20:00');
  assert.equal(r.slotEnd('08:00'), '09:00');
});

test('slot ditolak di luar jam atau hari kerja', () => {
  assert.equal(r.validateSlot({ day_of_week: 6, start_time: '09:00' }).ok, false, 'Sabtu');
  assert.equal(r.validateSlot({ day_of_week: 7, start_time: '09:00' }).ok, false, 'Minggu');
  assert.equal(r.validateSlot({ day_of_week: 0, start_time: '09:00' }).ok, false);
  assert.equal(r.validateSlot({ day_of_week: 1, start_time: '07:00' }).ok, false, 'sebelum 08:00');
  assert.equal(r.validateSlot({ day_of_week: 1, start_time: '20:00' }).ok, false, 'selesai 21:00');
  assert.equal(r.validateSlot({ day_of_week: 1, start_time: '09:30' }).ok, false, 'bukan jam bulat');
  assert.equal(r.validateSlot({ day_of_week: 1, start_time: 'abc' }).ok, false);
});

test('tanggal dan hari dalam seminggu', () => {
  assert.equal(r.isValidDate('2026-11-24'), true);
  assert.equal(r.isValidDate('2026-02-30'), false);
  assert.equal(r.isValidDate('24-11-2026'), false);
  assert.equal(r.weekdayOf('2026-11-23'), 1, 'Senin');
  assert.equal(r.weekdayOf('2026-11-27'), 5, 'Jumat');
  assert.equal(r.weekdayOf('2026-11-29'), 7, 'Minggu');
});

test('addDays dan daysBetween', () => {
  assert.equal(r.addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(r.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(r.daysBetween('2026-11-19', '2026-12-07'), 18);
});

test('todayWIB memakai UTC+7', () => {
  assert.equal(r.todayWIB(new Date('2026-11-19T20:00:00Z')), '2026-11-20');
  assert.equal(r.todayWIB(new Date('2026-11-19T10:00:00Z')), '2026-11-19');
});
