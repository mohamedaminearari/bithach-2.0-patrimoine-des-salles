import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { calendarImportSchema, inventoryNumberSchema, type RuleSettings } from '@r13/shared';
import { effectivePriority, typeCompatible } from '../src/modules/bookings/bookings.rules';
import { toCsv } from '../src/modules/exports/document';
import { parseCsv } from '../src/modules/kit/kit.import';
import { validateCalendar } from '../src/modules/university/calendar.import';
import { addDaysToDate, localParts, weekdayOf, zonedInstant } from '../src/shared/utils/time';

/** Pure business rules and kit parsers (no database). */
const KIT = path.resolve(__dirname, '../../../database/kit');
const settings = { largeRoomMinCapacity: 80 } as RuleSettings;

describe('RG-06 — room type compatible with the usage', () => {
  it.each([
    ['cm', { type: 'lecture_hall', capacity: 200 }, [], true],
    ['cm', { type: 'tutorial_room', capacity: 90 }, [], true],
    ['cm', { type: 'tutorial_room', capacity: 40 }, [], false],
    ['td', { type: 'tutorial_room', capacity: 40 }, [], true],
    ['td', { type: 'lecture_hall', capacity: 200 }, [], false],
    ['tp', { type: 'teaching_lab', capacity: 24 }, [], true],
    ['tp', { type: 'laboratory', capacity: 12 }, [], true],
    ['tp', { type: 'tutorial_room', capacity: 40 }, [], false],
    ['visio', { type: 'videoconference_room', capacity: 20 }, [], true],
    ['visio', { type: 'meeting_room', capacity: 20 }, ['videoconference'], true],
    ['visio', { type: 'meeting_room', capacity: 20 }, ['projector'], false],
  ] as const)('%s in %o (equipment %o) → %s', (kind, room, equipment, expected) => {
    expect(typeCompatible(room, kind, [...equipment], settings)).toBe(expected);
  });

  it('no declared usage → no type constraint', () => {
    expect(typeCompatible({ type: 'meeting_room', capacity: 10 }, null, [], settings)).toBe(true);
  });
});

describe('RG-08 — priorities inverted during exam periods', () => {
  const course = { priority: 1, examPeriodPriority: 2 };
  const exam = { priority: 2, examPeriodPriority: 1 };
  const meeting = { priority: 5, examPeriodPriority: 5 };
  it('outside exam periods the course outranks the exam', () => {
    expect(effectivePriority(course, false)).toBeLessThan(effectivePriority(exam, false));
  });
  it('during exam periods the exam outranks the course', () => {
    expect(effectivePriority(exam, true)).toBeLessThan(effectivePriority(course, true));
  });
  it('a meeting keeps the same rank in both periods', () => {
    expect(effectivePriority(meeting, true)).toBe(effectivePriority(meeting, false));
  });
});

describe('local time (Africa/Algiers, UTC+1, no DST)', () => {
  it('converts local dates and minutes to instants and back', () => {
    const t = zonedInstant('2027-03-10', 600, 'Africa/Algiers');
    expect(t.toISOString()).toBe('2027-03-10T09:00:00.000Z');
    expect(localParts(t, 'Africa/Algiers')).toMatchObject({ date: '2027-03-10', minute: 600 });
    expect(weekdayOf('2027-03-10')).toBe(3);
    expect(addDaysToDate('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('kit files', () => {
  it('the university calendar is valid and contains the expected closures', () => {
    const raw = JSON.parse(readFileSync(path.join(KIT, 'calendrier-universitaire.json'), 'utf8'));
    const parsed = calendarImportSchema.parse(raw);
    expect(validateCalendar(parsed)).toEqual([]);
    const holiday = parsed.periods.find((p) => p.kind === 'holiday' && p.startsOn === '2027-01-12');
    expect(holiday?.label).toMatch(/Yennayer/i);
    expect(parsed.periods.some((p) => p.kind === 'ramadan')).toBe(true);
    expect(parsed.semesters.map((s) => s.code)).toEqual(expect.arrayContaining(['2026-2027-S1', '2026-2027-S2']));
  });

  it('rejects inverted periods', () => {
    expect(
      validateCalendar({
        academicYear: '2026-2027',
        mode: 'replace',
        semesters: [{ code: 'X', label: 'Semestre X', startsOn: '2027-02-01', endsOn: '2027-01-01' }],
        periods: [{ kind: 'holiday', label: 'Erreur', startsOn: '2027-01-02', endsOn: '2027-01-01' }],
      }),
    ).toHaveLength(2);
  });

  it('the inventory has 300 unique R7 MGx numbers', () => {
    const rows = parseCsv(readFileSync(path.join(KIT, 'inventaire-mobilier.csv'), 'utf8'));
    expect(rows).toHaveLength(300);
    const numbers = rows.map((r) => r.numero_inventaire);
    expect(new Set(numbers).size).toBe(300);
    expect(numbers.every((n) => inventoryNumberSchema.safeParse(n).success)).toBe(true);
  });
});

describe('CSV (D-03 / D-04 / D-05)', () => {
  it('writes a UTF-8 BOM, « ; » separators, French decimals and quotes when needed; the kit parser reads it back', () => {
    const buf = toCsv(['salle', 'designation', 'taux'], [['A-101', 'Chaise; "pliante"', 0.25]]);
    const text = buf.toString('utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.slice(1)).toBe('salle;designation;taux\r\nA-101;"Chaise; ""pliante""";0,25');
    expect(parseCsv(text)).toEqual([{ salle: 'A-101', designation: 'Chaise; "pliante"', taux: '0,25' }]);
  });
});
