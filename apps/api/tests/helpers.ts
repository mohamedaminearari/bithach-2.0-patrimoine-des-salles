import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import { pool } from '../src/config/database';
import { createApp } from '../src/app';

export const PASSWORD = 'Test-Password-1';
export const R2_KEY = 'r13_R2testk1_abcdefghijklmnopqrstu';
export const R6_KEY = 'r13_R6testk1_zyxwvutsrqponmlkjihgf';
export const N1_KEY = 'r13_N1testk1_n1n1n1n1n1n1n1n1n1n1n';

let app: Express | null = null;
export function getApp(): Express {
  app ??= createApp();
  return app;
}

export interface Fixture {
  facultyId: string;
  departments: { info: string; math: string };
  buildings: { a: string; b: string };
  users: Record<
    'student' | 'student2' | 'teacher' | 'teacher2' | 'ats' | 'atsB' | 'headInfo' | 'headMath' | 'dean' | 'rector' | 'labDirector' | 'svcR2' | 'svcR6' | 'svcN1',
    { id: string; email: string }
  >;
  rooms: Record<'td1' | 'td2' | 'td3' | 'td4' | 'td5' | 'amphi' | 'meeting' | 'lab' | 'small', string>;
}

const TABLES = [
  'booking_checkins', 'booking_qr_tokens', 'building_assessment_findings', 'building_assessments', 'property_documents',
  'building_floors', 'maintenance_expenses', 'preventive_tasks', 'maintenance_contract_buildings', 'maintenance_contracts', 'campuses',
  'booking_series_occurrences', 'booking_series', 'audit_logs', 'notifications', 'attachments', 'arbitration_conflicts', 'arbitrations', 'booking_events', 'bookings',
  'room_blocks', 'interventions', 'maintenance_ticket_events', 'maintenance_tickets', 'api_clients', 'refresh_tokens',
  'room_equipment', 'rooms', 'user_buildings', 'users', 'buildings', 'departments', 'faculties',
];

let passwordHash: string | null = null;

/** Wipes business data and installs a small, fully controlled fixture. */
export async function resetDatabase(): Promise<Fixture> {
  tokens.clear();
  await pool.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
  await pool.query(readFileSync(path.resolve(__dirname, '../../../database/migrations/002_reference_data.sql'), 'utf8'));
  passwordHash ??= await bcrypt.hash(PASSWORD, 4);

  const one = async (sql: string, params: unknown[]) => (await pool.query<{ id: string }>(sql, params)).rows[0].id;
  const facultyId = await one(`INSERT INTO faculties (code, name) VALUES ('FST', 'Faculté test') RETURNING id`, []);
  const info = await one(`INSERT INTO departments (faculty_id, code, name) VALUES ($1, 'INFO', 'Informatique') RETURNING id`, [facultyId]);
  const math = await one(`INSERT INTO departments (faculty_id, code, name) VALUES ($1, 'MATH', 'Mathématiques') RETURNING id`, [facultyId]);
  const a = await one(`INSERT INTO buildings (faculty_id, code, name, floors) VALUES ($1, 'A', 'Bloc A', 2) RETURNING id`, [facultyId]);
  const b = await one(`INSERT INTO buildings (faculty_id, code, name, floors) VALUES ($1, 'B', 'Bloc B', 3) RETURNING id`, [facultyId]);

  const userDefs: [keyof Fixture['users'], string, string | null, boolean, boolean][] = [
    ['student', 'student', info, false, false],
    ['student2', 'student', math, false, false],
    ['teacher', 'teacher', info, false, false],
    ['teacher2', 'teacher', math, false, false],
    ['ats', 'ats', null, false, false],
    ['atsB', 'ats', null, false, false],
    ['headInfo', 'department_head', info, false, false],
    ['headMath', 'department_head', math, false, false],
    ['dean', 'faculty_head', null, true, false],
    ['rector', 'rectorate', null, false, false],
    ['labDirector', 'lab_director', info, false, false],
    ['svcR2', 'teacher', null, false, true],
    ['svcR6', 'teacher', null, false, true],
    ['svcN1', 'teacher', null, false, true],
  ];
  const users = {} as Fixture['users'];
  for (const [key, role, dept, faculty, service] of userDefs) {
    const email = `${key.toLowerCase()}@test.local`;
    const id = await one(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, department_id, faculty_id, is_service_account)
       VALUES ($1, $2, $3, 'Test', $4, $5, $6, $7) RETURNING id`,
      [email, passwordHash, key, role, dept, faculty || dept ? facultyId : null, service],
    );
    users[key] = { id, email };
  }
  await pool.query('INSERT INTO user_buildings (user_id, building_id) VALUES ($1, $2), ($1, $3), ($4, $3)', [users.ats.id, a, b, users.atsB.id]);

  const room = async (code: string, building: string, type: string, capacity: number, maxCapacity: number, dept: string | null, equipment: string[], responsible?: string) => {
    const id = await one(
      `INSERT INTO rooms (building_id, department_id, responsible_user_id, code, name, type, floor, capacity, max_capacity)
       VALUES ($1, $2, $3, $4, $4, $5, 1, $6, $7) RETURNING id`,
      [building, dept, responsible ?? null, code, type, capacity, maxCapacity],
    );
    if (equipment.length) {
      await pool.query(
        `INSERT INTO room_equipment (room_id, equipment_id) SELECT $1, id FROM equipment WHERE code = ANY($2::text[])`,
        [id, equipment],
      );
    }
    return id;
  };
  const rooms = {
    td1: await room('A-101', a, 'tutorial_room', 40, 44, info, ['projector', 'air_conditioning']),
    td2: await room('A-102', a, 'tutorial_room', 40, 42, info, ['projector']),
    td3: await room('A-103', a, 'tutorial_room', 45, 48, math, ['projector', 'network']),
    td4: await room('B-201', b, 'tutorial_room', 42, 45, math, ['projector']),
    td5: await room('B-202', b, 'tutorial_room', 50, 52, null, ['projector', 'air_conditioning']),
    amphi: await room('A-AMPHI', a, 'lecture_hall', 200, 220, null, ['projector', 'network']),
    meeting: await room('A-REU', a, 'meeting_room', 20, 22, info, ['projector']),
    lab: await room('B-LAB', b, 'teaching_lab', 24, 24, info, ['network'], users.labDirector.id),
    small: await room('B-SMALL', b, 'tutorial_room', 12, 12, math, []),
  };

  const apiClient = (code: string, key: string, userId: string, types: string, scopes: string) =>
    pool.query(
      `INSERT INTO api_clients (code, name, key_prefix, key_hash, service_user_id, allowed_booking_types, scopes)
       VALUES ($1, $1 || ' test', $2, $3, $4, $5::booking_type[], $6::text[])`,
      [code, key.split('_').slice(0, 2).join('_'), createHash('sha256').update(key).digest('hex'), userId, types, scopes],
    );
  await apiClient('R2', R2_KEY, users.svcR2.id, '{class,exam}', '{}');
  await apiClient('R6', R6_KEY, users.svcR6.id, '{event,meeting}', '{}');
  await apiClient('N1', N1_KEY, users.svcN1.id, '{class,exam}', '{series:resolve}');

  return { facultyId, departments: { info, math }, buildings: { a, b }, users, rooms };
}

const tokens = new Map<string, string>();

export async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(getApp()).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  tokens.set(email, res.body.data.accessToken);
  return res.body.data.accessToken;
}

export function clearTokens(): void {
  tokens.clear();
}

/** Authenticated supertest helper. */
export async function as(email: string) {
  const token = await tokenFor(email);
  const app = getApp();
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  return {
    get: (url: string) => auth(request(app).get(url)),
    post: (url: string, body?: object) => auth(request(app).post(url)).send(body ?? {}),
    patch: (url: string, body?: object) => auth(request(app).patch(url)).send(body ?? {}),
    put: (url: string, body?: object) => auth(request(app).put(url)).send(body ?? {}),
    raw: () => request(app),
    token,
  };
}

/** A UTC slot `daysAhead` days from now at a given UTC hour. */
export function slot(daysAhead: number, hourUtc: number, minutes = 90, minuteUtc = 0) {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + daysAhead);
  start.setUTCHours(hourUtc, minuteUtc, 0, 0);
  const end = new Date(start.getTime() + minutes * 60_000);
  return { startsAt: start.toISOString(), endsAt: end.toISOString() };
}

export function booking(roomId: string, s: { startsAt: string; endsAt: string }, extra: Record<string, unknown> = {}) {
  return { roomId, title: 'Séance de test', bookingType: 'class', headcount: 30, ...s, ...extra };
}

/** Minimal valid PNG (2×2 pixels). */
export const PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000020000000208020000000fd8e5f00000001049444154789c63f8cfc0f01f0c00030301ffc7bd0a1e0000000049454e44ae426082',
  'hex',
);
