/**
 * Import of the university calendar file (kit: `database/kit/calendrier-universitaire.json`,
 * same shape as `calendarImportSchema`). Pure module (no environment access): reused by the
 * rectorate endpoint and by the seed scripts.
 */
import type { CalendarImportInput } from '@r13/shared';

interface Db {
  query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number | null }>;
}

export interface CalendarImportResult {
  semesters: number;
  periods: number;
  removed: number;
}

export function validateCalendar(input: CalendarImportInput): string[] {
  const errors: string[] = [];
  for (const s of input.semesters) if (s.endsOn <= s.startsOn) errors.push(`Semestre ${s.code} : fin avant début`);
  for (const p of input.periods) if (p.endsOn < p.startsOn) errors.push(`${p.label} : fin avant début`);
  return errors;
}

export async function importCalendar(db: Db, input: CalendarImportInput, source: 'kit' | 'import'): Promise<CalendarImportResult> {
  let removed = 0;
  if (input.mode === 'replace') {
    const res = await db.query(`DELETE FROM calendar_periods WHERE academic_year = $1`, [input.academicYear]);
    removed = res.rowCount ?? 0;
  }
  for (const s of input.semesters) {
    await db.query(
      `INSERT INTO semesters (code, label, academic_year, starts_on, ends_on) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, academic_year = EXCLUDED.academic_year,
         starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on`,
      [s.code, s.label, input.academicYear, s.startsOn, s.endsOn],
    );
  }
  let periods = 0;
  for (const p of input.periods) {
    const res = await db.query(
      `INSERT INTO calendar_periods (kind, label, starts_on, ends_on, academic_year, source)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (kind, starts_on, ends_on) DO UPDATE SET label = EXCLUDED.label, academic_year = EXCLUDED.academic_year`,
      [p.kind, p.label, p.startsOn, p.endsOn, input.academicYear, source],
    );
    periods += res.rowCount ?? 0;
  }
  return { semesters: input.semesters.length, periods, removed };
}
