import {
  type AssignmentPlan,
  type AssignmentPlanCreateInput,
  type AssignmentPlanSummary,
  type AssignmentSlot,
  type RoomAssignment,
  type RoomAssignmentUpdateInput,
  type RoomSummary,
  type WorkflowStep,
} from '@r13/shared';
import { pool, query, queryOne, withTransaction, type Queryable, type Tx } from '../../config/database';
import { cacheInvalidate, CACHE_KEYS } from '../../config/redis';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { writeAudit } from '../../shared/utils/audit';
import { hhmm, toMinute } from '../../shared/utils/time';
import { ROOM_SUMMARY_COLUMNS } from '../rooms/rooms.repository';
import { notify } from '../notifications/notifications.service';
import { findDepartmentHeadIds } from '../users/users.repository';
import { previousSemester, semesterById } from '../university/university.service';

/**
 * M2 / RG-02 / W1 — semester room assignment of a faculty.
 *
 * 1. the faculty room manager (A3) prepares a draft, usually by copying the previous semester;
 * 2. the dean / SG (N2) assigns each room to a department, keeps it for the faculty, or splits an
 *    amphitheatre into weekly slots;
 * 3. N2 publishes: department heads are notified and R2 only sees the rooms of their department.
 * Every change after publication is versioned, audited (RG-16) and notified (AT-04).
 */
interface PlanRow {
  id: string;
  facultyId: string;
  facultyCode: string;
  facultyName: string;
  semesterId: string;
  status: 'draft' | 'published';
  version: number;
  copiedFromPlanId: string | null;
  copiedFromSemesterCode: string | null;
  publishedAt: Date | null;
  publishedBy: string | null;
  createdAt: Date;
  createdBy: string | null;
  updatedAt: Date;
}

const PLAN_COLUMNS = `p.id, p.faculty_id AS "facultyId", f.code AS "facultyCode", f.name AS "facultyName", p.semester_id AS "semesterId",
  p.status, p.version, p.copied_from_plan_id AS "copiedFromPlanId",
  (SELECT cs.code FROM room_assignment_plans cp JOIN semesters cs ON cs.id = cp.semester_id WHERE cp.id = p.copied_from_plan_id) AS "copiedFromSemesterCode",
  p.published_at AS "publishedAt",
  (SELECT u.first_name || ' ' || u.last_name FROM users u WHERE u.id = p.published_by_id) AS "publishedBy",
  p.created_at AS "createdAt", (SELECT u.first_name || ' ' || u.last_name FROM users u WHERE u.id = p.created_by_id) AS "createdBy",
  p.updated_at AS "updatedAt"`;

async function findPlan(db: Queryable, id: string, forUpdate = false): Promise<PlanRow | null> {
  return queryOne<PlanRow>(
    db,
    `SELECT ${PLAN_COLUMNS} FROM room_assignment_plans p JOIN faculties f ON f.id = p.faculty_id WHERE p.id = $1 ${forUpdate ? 'FOR UPDATE OF p' : ''}`,
    [id],
  );
}

// ---------------------------------------------------------------------------
// Permissions (matrix « Attribution des salles »: A3 ◎, N1 ◎, N2 ✓, N3 ✓)
// ---------------------------------------------------------------------------
function canView(user: RequestUser, plan: { facultyId: string; status: string }): boolean {
  if (user.role === 'rectorate') return true;
  if ((user.role === 'faculty_head' || user.role === 'room_manager') && user.facultyId === plan.facultyId) return true;
  // N1: read-only, published assignment of their faculty.
  return user.role === 'department_head' && user.facultyId === plan.facultyId && plan.status === 'published';
}

function canEdit(user: RequestUser, plan: { facultyId: string; status: string }): boolean {
  if (user.role === 'rectorate') return true;
  if (user.role === 'faculty_head') return user.facultyId === plan.facultyId;
  // A3 prepares the draft; after publication only N2 / N3 modify it.
  return user.role === 'room_manager' && user.facultyId === plan.facultyId && plan.status === 'draft';
}

function canPublish(user: RequestUser, plan: { facultyId: string }): boolean {
  return user.role === 'rectorate' || (user.role === 'faculty_head' && user.facultyId === plan.facultyId);
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------
async function facultyDepartments(db: Queryable, facultyId: string) {
  return query<{ id: string; code: string; name: string }>(db, 'SELECT id, code, name FROM departments WHERE faculty_id = $1 ORDER BY code', [facultyId]);
}

async function loadAssignments(db: Queryable, plan: PlanRow): Promise<RoomAssignment[]> {
  const rows = await query<RoomSummary & { mode: RoomAssignment['mode'] | null; departmentId: string | null; departmentName: string | null; note: string | null; assignmentId: string | null }>(
    db,
    `SELECT ${ROOM_SUMMARY_COLUMNS}, a.id AS "assignmentId", a.mode, a.department_id AS "departmentId", d.name AS "departmentName", a.note
       FROM rooms r
       JOIN buildings b ON b.id = r.building_id
       LEFT JOIN room_assignments a ON a.room_id = r.id AND a.plan_id = $1
       LEFT JOIN departments d ON d.id = a.department_id
      WHERE b.faculty_id = $2
      ORDER BY b.code, r.code`,
    [plan.id, plan.facultyId],
  );
  const slots = await query<AssignmentSlot & { assignmentId: string; startMinute: number; endMinute: number }>(
    db,
    `SELECT sl.id, sl.assignment_id AS "assignmentId", sl.department_id AS "departmentId", d.code AS "departmentCode", d.name AS "departmentName",
            sl.weekday, sl.start_minute AS "startMinute", sl.end_minute AS "endMinute"
       FROM room_assignment_slots sl JOIN room_assignments a ON a.id = sl.assignment_id JOIN departments d ON d.id = sl.department_id
      WHERE a.plan_id = $1 ORDER BY sl.weekday, sl.start_minute`,
    [plan.id],
  );
  return rows.map(({ assignmentId, mode, departmentId, departmentName, note, ...room }) => ({
    room,
    mode: mode ?? 'faculty',
    departmentId,
    departmentName,
    note,
    slots: slots
      .filter((s) => s.assignmentId === assignmentId)
      .map(({ id, departmentId: d, departmentCode, departmentName: dn, weekday, startMinute, endMinute }) => ({
        id,
        departmentId: d,
        departmentCode,
        departmentName: dn,
        weekday,
        start: hhmm(startMinute),
        end: hhmm(endMinute),
      })),
  }));
}

function timeline(plan: PlanRow, lastEdit: Date | null): WorkflowStep[] {
  const published = plan.status === 'published';
  return [
    {
      key: 'prepare',
      label: 'Préparer (gestionnaire de salles)',
      state: 'done',
      at: plan.createdAt.toISOString(),
      detail: plan.copiedFromSemesterCode ? `Copie du semestre ${plan.copiedFromSemesterCode}${plan.createdBy ? ` par ${plan.createdBy}` : ''}` : plan.createdBy,
    },
    {
      key: 'allocate',
      label: 'Attribuer (doyen / SG)',
      state: published ? 'done' : 'current',
      at: lastEdit ? lastEdit.toISOString() : null,
      detail: 'Salle → département, faculté ou créneaux d’amphi partagés',
    },
    {
      key: 'publish',
      label: 'Valider et publier — chefs de département notifiés',
      state: published ? 'done' : 'upcoming',
      at: plan.publishedAt ? plan.publishedAt.toISOString() : null,
      detail: published ? `Version ${plan.version}${plan.publishedBy ? ` — ${plan.publishedBy}` : ''}` : null,
    },
    {
      key: 'r2',
      label: 'Salles dans R2 (EDT et EMD limités aux salles du département)',
      state: published ? 'done' : 'upcoming',
      at: plan.publishedAt ? plan.publishedAt.toISOString() : null,
    },
  ];
}

async function hydrate(user: RequestUser, plan: PlanRow): Promise<AssignmentPlan> {
  const [semester, assignments, departments, lastEdit] = await Promise.all([
    semesterById(pool, plan.semesterId),
    loadAssignments(pool, plan),
    facultyDepartments(pool, plan.facultyId),
    queryOne<{ at: Date | null }>(pool, 'SELECT max(updated_at) AS at FROM room_assignments WHERE plan_id = $1', [plan.id]),
  ]);
  const visible =
    user.role === 'department_head'
      ? assignments.filter((a) => a.departmentId === user.departmentId || a.slots.some((s) => s.departmentId === user.departmentId))
      : assignments;
  return {
    id: plan.id,
    faculty: { id: plan.facultyId, code: plan.facultyCode, name: plan.facultyName },
    semester: semester!,
    status: plan.status,
    version: plan.version,
    copiedFrom: plan.copiedFromPlanId ? { planId: plan.copiedFromPlanId, semesterCode: plan.copiedFromSemesterCode ?? '' } : null,
    publishedAt: plan.publishedAt ? plan.publishedAt.toISOString() : null,
    publishedBy: plan.publishedBy,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString(),
    assignments: visible,
    departments,
    unassignedRoomCount: assignments.filter((a) => a.mode === 'faculty').length,
    timeline: timeline(plan, lastEdit?.at ?? null),
    permissions: { canEdit: canEdit(user, plan), canPublish: canPublish(user, plan) && plan.status === 'draft' },
  };
}

export async function listPlans(user: RequestUser, q: { semesterId?: string; facultyId?: string }): Promise<AssignmentPlanSummary[]> {
  const rows = await query<AssignmentPlanSummary & { status: 'draft' | 'published' }>(
    pool,
    `SELECT p.id, p.faculty_id AS "facultyId", f.code AS "facultyCode", p.semester_id AS "semesterId", s.code AS "semesterCode",
            s.label AS "semesterLabel", p.status, p.version, p.published_at AS "publishedAt",
            (SELECT count(*)::int FROM room_assignments a WHERE a.plan_id = p.id AND a.mode <> 'faculty') AS "assignmentCount"
       FROM room_assignment_plans p JOIN faculties f ON f.id = p.faculty_id JOIN semesters s ON s.id = p.semester_id
      WHERE ($1::uuid IS NULL OR p.semester_id = $1) AND ($2::uuid IS NULL OR p.faculty_id = $2)
      ORDER BY s.starts_on DESC, f.code`,
    [q.semesterId ?? null, q.facultyId ?? null],
  );
  return rows.filter((r) => canView(user, r));
}

export async function getPlan(user: RequestUser, id: string): Promise<AssignmentPlan> {
  const plan = await findPlan(pool, id);
  if (!plan) throw AppError.notFound("Plan d'attribution");
  if (!canView(user, plan)) throw AppError.forbidden("Cette attribution ne relève pas de votre périmètre");
  return hydrate(user, plan);
}

// ---------------------------------------------------------------------------
// W1 step 1: prepare (optionally by copying the previous semester — AT-03)
// ---------------------------------------------------------------------------
export async function createPlan(user: RequestUser, input: AssignmentPlanCreateInput, ip: string | null): Promise<AssignmentPlan> {
  const facultyId = input.facultyId ?? user.facultyId;
  if (!facultyId) throw AppError.badRequest('Faculté requise', [{ path: 'facultyId', message: 'Faculté requise' }]);
  const allowed = user.role === 'rectorate' || ((user.role === 'faculty_head' || user.role === 'room_manager') && user.facultyId === facultyId);
  if (!allowed) throw AppError.forbidden("Préparation de l'attribution réservée au gestionnaire de salles, au doyen / SG ou au rectorat");
  const semester = await semesterById(pool, input.semesterId);
  if (!semester) throw AppError.notFound('Semestre');
  const id = await withTransaction(async (tx) => {
    let source: { id: string; semesterCode: string } | null = null;
    if (input.copyFromSemesterId) {
      source = await queryOne<{ id: string; semesterCode: string }>(
        tx.client,
        `SELECT p.id, s.code AS "semesterCode" FROM room_assignment_plans p JOIN semesters s ON s.id = p.semester_id
          WHERE p.faculty_id = $1 AND p.semester_id = $2`,
        [facultyId, input.copyFromSemesterId],
      );
      if (!source) throw AppError.notFound("Attribution du semestre à copier");
    }
    const row = await queryOne<{ id: string }>(
      tx.client,
      `INSERT INTO room_assignment_plans (faculty_id, semester_id, copied_from_plan_id, created_by_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (faculty_id, semester_id) DO NOTHING RETURNING id`,
      [facultyId, semester.id, source?.id ?? null, user.id],
    );
    if (!row) throw AppError.conflict('Une attribution existe déjà pour ce semestre : modifiez-la');
    if (source) {
      // Only rooms still owned by the faculty are copied; the copy stays an editable draft.
      await tx.client.query(
        `INSERT INTO room_assignments (plan_id, room_id, mode, department_id, note, updated_by_id)
         SELECT $1, a.room_id, a.mode, a.department_id, a.note, $3
           FROM room_assignments a JOIN rooms r ON r.id = a.room_id JOIN buildings b ON b.id = r.building_id
          WHERE a.plan_id = $2 AND b.faculty_id = $4`,
        [row.id, source.id, user.id, facultyId],
      );
      await tx.client.query(
        `INSERT INTO room_assignment_slots (assignment_id, department_id, weekday, start_minute, end_minute)
         SELECT na.id, sl.department_id, sl.weekday, sl.start_minute, sl.end_minute
           FROM room_assignment_slots sl
           JOIN room_assignments oa ON oa.id = sl.assignment_id AND oa.plan_id = $2
           JOIN room_assignments na ON na.plan_id = $1 AND na.room_id = oa.room_id`,
        [row.id, source.id],
      );
    }
    await writeAudit(tx.client, {
      actorId: user.id,
      action: source ? 'assignment.copied' : 'assignment.created',
      entityType: 'room_assignment_plan',
      entityId: row.id,
      details: { facultyId, semester: semester.code, copiedFrom: source?.semesterCode ?? null },
      after: { status: 'draft' },
      ipAddress: ip,
    });
    return row.id;
  });
  return getPlan(user, id);
}

/** Default source for AT-03: the semester right before the plan's semester. */
export async function suggestedCopySource(semesterId: string) {
  const semester = await semesterById(pool, semesterId);
  return semester ? previousSemester(pool, semester) : null;
}

// ---------------------------------------------------------------------------
// W1 step 2: allocate (room → department / faculty / shared weekly slots)
// ---------------------------------------------------------------------------
async function snapshot(db: Queryable, planId: string, roomId: string) {
  return queryOne<{ mode: string; departmentId: string | null; slots: unknown }>(
    db,
    `SELECT a.mode, a.department_id AS "departmentId",
            COALESCE((SELECT json_agg(json_build_object('departmentId', sl.department_id, 'weekday', sl.weekday, 'start', sl.start_minute, 'end', sl.end_minute)
                       ORDER BY sl.weekday, sl.start_minute) FROM room_assignment_slots sl WHERE sl.assignment_id = a.id), '[]') AS slots
       FROM room_assignments a WHERE a.plan_id = $1 AND a.room_id = $2`,
    [planId, roomId],
  );
}

export async function updateAssignment(
  user: RequestUser,
  planId: string,
  roomId: string,
  input: RoomAssignmentUpdateInput,
  ip: string | null,
): Promise<AssignmentPlan> {
  await withTransaction(async (tx) => {
    const plan = await findPlan(tx.client, planId, true);
    if (!plan) throw AppError.notFound("Plan d'attribution");
    if (!canEdit(user, plan)) {
      throw AppError.forbidden(
        plan.status === 'published' && user.role === 'room_manager'
          ? 'Attribution publiée : seule la faculté (doyen / SG) peut la modifier'
          : "Vous ne pouvez pas modifier cette attribution",
      );
    }
    if (plan.status === 'published' && !input.reason) {
      throw AppError.badRequest('Motif requis pour modifier une attribution publiée (RG-16)', [{ path: 'reason', message: 'Motif requis' }]);
    }
    const room = await queryOne<{ id: string; code: string; type: string; facultyId: string | null }>(
      tx.client,
      `SELECT r.id, r.code, r.type, b.faculty_id AS "facultyId" FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE r.id = $1`,
      [roomId],
    );
    if (!room || room.facultyId !== plan.facultyId) throw AppError.badRequest("Cette salle n'appartient pas à la faculté du plan");
    if (input.mode === 'shared' && room.type !== 'lecture_hall') {
      throw AppError.badRequest('Seul un amphithéâtre peut être partagé par créneaux hebdomadaires (RG-02)');
    }
    const deptIds = [input.departmentId, ...input.slots.map((s) => s.departmentId)].filter((d): d is string => !!d);
    if (deptIds.length) {
      const ok = await queryOne<{ n: number }>(tx.client, 'SELECT count(DISTINCT id)::int AS n FROM departments WHERE id = ANY($1::uuid[]) AND faculty_id = $2', [deptIds, plan.facultyId]);
      if ((ok?.n ?? 0) !== new Set(deptIds).size) throw AppError.badRequest("Département hors de la faculté");
    }
    const before = await snapshot(tx.client, planId, roomId);
    const row = await queryOne<{ id: string }>(
      tx.client,
      `INSERT INTO room_assignments (plan_id, room_id, mode, department_id, note, updated_by_id, updated_at) VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (plan_id, room_id) DO UPDATE SET mode = EXCLUDED.mode, department_id = EXCLUDED.department_id, note = EXCLUDED.note,
         updated_by_id = EXCLUDED.updated_by_id, updated_at = now()
       RETURNING id`,
      [planId, roomId, input.mode, input.mode === 'department' ? input.departmentId : null, input.note ?? null, user.id],
    );
    await tx.client.query('DELETE FROM room_assignment_slots WHERE assignment_id = $1', [row!.id]);
    for (const slot of input.slots) {
      // The exclusion constraint rejects overlapping slots of the same amphitheatre (AT-02).
      await tx.client.query(
        'INSERT INTO room_assignment_slots (assignment_id, department_id, weekday, start_minute, end_minute) VALUES ($1, $2, $3, $4, $5)',
        [row!.id, slot.departmentId, slot.weekday, toMinute(slot.start), toMinute(slot.end)],
      );
    }
    const after = await snapshot(tx.client, planId, roomId);
    if (plan.status === 'published') {
      await tx.client.query('UPDATE room_assignment_plans SET version = version + 1 WHERE id = $1', [planId]);
      await notifyDepartmentHeads(tx, plan, `Attribution modifiée — ${room.code}`, `L'attribution de ${room.code} a été modifiée : ${input.reason}`);
    }
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'assignment.room_updated',
      entityType: 'room_assignment_plan',
      entityId: planId,
      details: { roomId, roomCode: room.code, planStatus: plan.status },
      reason: input.reason ?? null,
      before,
      after,
      ipAddress: ip,
    });
    tx.afterCommit(() => cacheInvalidate(CACHE_KEYS.roomSearch));
  });
  return getPlan(user, planId);
}

async function notifyDepartmentHeads(tx: Tx, plan: PlanRow, title: string, body: string) {
  const departments = await facultyDepartments(tx.client, plan.facultyId);
  const heads = await findDepartmentHeadIds(tx.client, departments.map((d) => d.id));
  await notify(tx, heads, {
    type: 'assignment_published',
    title,
    body,
    link: `/assignments/${plan.id}`,
    data: { planId: plan.id, version: plan.version + 1 },
  });
}

// ---------------------------------------------------------------------------
// W1 step 3: validate and publish (N2) — department heads notified (AT-04)
// ---------------------------------------------------------------------------
export async function publishPlan(user: RequestUser, planId: string, note: string | undefined, ip: string | null): Promise<AssignmentPlan> {
  await withTransaction(async (tx) => {
    const plan = await findPlan(tx.client, planId, true);
    if (!plan) throw AppError.notFound("Plan d'attribution");
    if (!canPublish(user, plan)) throw AppError.forbidden('Validation et publication réservées au doyen / SG de la faculté (N2) ou au rectorat');
    if (plan.status === 'published') throw AppError.conflict('Attribution déjà publiée');
    await tx.client.query(
      `UPDATE room_assignment_plans SET status = 'published', published_at = now(), published_by_id = $2, version = version + 1 WHERE id = $1`,
      [planId, user.id],
    );
    const semester = await semesterById(tx.client, plan.semesterId);
    const counts = await queryOne<{ assigned: number; shared: number }>(
      tx.client,
      `SELECT count(*) FILTER (WHERE mode = 'department')::int AS assigned, count(*) FILTER (WHERE mode = 'shared')::int AS shared
         FROM room_assignments WHERE plan_id = $1`,
      [planId],
    );
    await notifyDepartmentHeads(
      tx,
      plan,
      `Attribution des salles publiée — ${semester?.label ?? ''}`,
      `La faculté a publié l'attribution du semestre ${semester?.code ?? ''} : ${counts?.assigned ?? 0} salle(s) attribuée(s), ${counts?.shared ?? 0} amphi(s) partagé(s). Vos salles sont disponibles dans R2.`,
    );
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'assignment.published',
      entityType: 'room_assignment_plan',
      entityId: planId,
      details: { semester: semester?.code, ...counts },
      reason: note ?? null,
      before: { status: 'draft', version: plan.version },
      after: { status: 'published', version: plan.version + 1 },
      ipAddress: ip,
    });
    tx.afterCommit(() => cacheInvalidate(CACHE_KEYS.roomSearch));
  });
  return getPlan(user, planId);
}
