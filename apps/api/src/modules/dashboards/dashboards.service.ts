import {
  MAINTENANCE_URGENCIES,
  type DashboardQuery,
  type DashboardTicketRow,
  type DepartmentDashboard,
  type FacultyDashboard,
  type MaintenanceDashboard,
  type MaintenanceStats,
  type RectorateDashboard,
} from '@r13/shared';
import { pool, query, queryOne } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { bookingScopeSql, roomScopeSql } from '../../shared/utils/access';
import { SqlParams } from '../../shared/utils/sql';
import { localParts } from '../../shared/utils/time';
import { computeOccupancy, monthRange, sumFigures } from '../occupancy/occupancy.service';

/**
 * M9 dashboards. Scope is enforced server-side: N1 sees the rooms assigned to their department,
 * the maintenance manager their faculty (or central rooms), N2 their faculty only, N3 the eight
 * faculties and the central rooms. Occupancy figures come from the same engine as the reports
 * (D-04) and the R2-facing API, so totals reconcile (TB-01, TB-04).
 */
function period(q: DashboardQuery): { from: Date; to: Date } {
  if (q.from && q.to) return { from: new Date(q.from), to: new Date(q.to) };
  return monthRange(localParts(new Date(), env.APP_TIMEZONE).date.slice(0, 7));
}

const COST_SQL = `COALESCE(t.final_cost, CASE WHEN t.quote_approved THEN t.quote_amount END, 0)`;
const OPEN_SQL = `t.status IN ('reported', 'qualified', 'planned', 'in_progress')`;

async function maintenanceFor(where: (p: SqlParams) => string): Promise<{ stats: MaintenanceStats; queue: DashboardTicketRow[]; costByRoom: MaintenanceDashboard['costByRoom'] }> {
  const p = new SqlParams();
  const cond = where(p);
  const from = `FROM maintenance_tickets t JOIN rooms r ON r.id = t.room_id JOIN buildings b ON b.id = r.building_id WHERE ${cond}`;
  const [agg, byStatus, queue, costByRoom] = await Promise.all([
    queryOne<{ open: number; overdue: number; recurrent: number; urgent: number; important: number; normal: number; totalCost: number }>(
      pool,
      `SELECT count(*) FILTER (WHERE ${OPEN_SQL})::int AS open,
              count(*) FILTER (WHERE ${OPEN_SQL} AND app_now() > t.due_at)::int AS overdue,
              count(*) FILTER (WHERE t.is_recurrent AND t.status <> 'cancelled')::int AS recurrent,
              count(*) FILTER (WHERE ${OPEN_SQL} AND t.urgency = 'urgent')::int AS urgent,
              count(*) FILTER (WHERE ${OPEN_SQL} AND t.urgency = 'important')::int AS important,
              count(*) FILTER (WHERE ${OPEN_SQL} AND t.urgency = 'normal')::int AS normal,
              COALESCE(sum(${COST_SQL}) FILTER (WHERE t.status <> 'cancelled'), 0)::float AS "totalCost"
         ${from}`,
      p.values,
    ),
    query<{ status: string; n: number }>(pool, `SELECT t.status, count(*)::int AS n ${from} GROUP BY t.status`, p.values),
    query<DashboardTicketRow>(
      pool,
      `SELECT t.id, t.ticket_number AS "ticketNumber", t.title, t.urgency, t.status, r.code AS "roomCode", t.due_at AS "dueAt",
              (app_now() > t.due_at) AS overdue, t.escalation_level AS "escalationLevel", t.is_recurrent AS "isRecurrent",
              ${COST_SQL}::float AS cost
         ${from} AND ${OPEN_SQL}
        ORDER BY (app_now() > t.due_at) DESC, array_position(ARRAY['urgent','important','normal']::text[], t.urgency::text), t.due_at
        LIMIT 50`,
      p.values,
    ),
    query<{ roomId: string; roomCode: string; tickets: number; cost: number }>(
      pool,
      `SELECT r.id AS "roomId", r.code AS "roomCode", count(*)::int AS tickets, COALESCE(sum(${COST_SQL}), 0)::float AS cost
         ${from} AND t.status <> 'cancelled' GROUP BY r.id, r.code ORDER BY cost DESC, tickets DESC LIMIT 20`,
      p.values,
    ),
  ]);
  const byUrgency = Object.fromEntries(MAINTENANCE_URGENCIES.map((u) => [u, agg?.[u] ?? 0])) as MaintenanceStats['byUrgency'];
  return {
    stats: {
      open: agg?.open ?? 0,
      overdue: agg?.overdue ?? 0,
      recurrent: agg?.recurrent ?? 0,
      byUrgency,
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s.n])),
      totalCost: Math.round((agg?.totalCost ?? 0) * 100) / 100,
    },
    queue,
    costByRoom,
  };
}

// ---------------------------------------------------------------------------
// TB-01 — department head (N1)
// ---------------------------------------------------------------------------
export async function departmentDashboard(user: RequestUser, q: DashboardQuery): Promise<DepartmentDashboard> {
  const departmentId = user.role === 'department_head' ? user.departmentId : q.departmentId;
  if (!departmentId) throw AppError.badRequest('Département requis', [{ path: 'departmentId', message: 'Département requis' }]);
  const dept = await queryOne<{ id: string; code: string; name: string; facultyId: string }>(
    pool,
    'SELECT id, code, name, faculty_id AS "facultyId" FROM departments WHERE id = $1',
    [departmentId],
  );
  if (!dept) throw AppError.notFound('Département');
  const allowed =
    (user.role === 'department_head' && user.departmentId === dept.id) ||
    (user.role === 'faculty_head' && user.facultyId === dept.facultyId) ||
    user.role === 'rectorate';
  if (!allowed) throw AppError.forbidden('Tableau de bord limité à votre département');
  const { from, to } = period(q);
  const occupancy = await computeOccupancy(from, to, { departmentId: dept.id });
  // Pending validations of the department head (RG-03 at the time of each booking).
  const p = new SqlParams();
  const head = user.role === 'department_head' ? user : { ...user, role: 'department_head' as const, departmentId: dept.id };
  const scope = bookingScopeSql(head, p, 'r', 'bk');
  const pending = await query<DepartmentDashboard['pendingValidations'][number]>(
    pool,
    `SELECT bk.id, bk.title, r.code AS "roomCode", bk.starts_at AS "startsAt", u.first_name || ' ' || u.last_name AS requester,
            round(extract(epoch FROM app_now() - bk.created_at) / 3600)::int AS "waitingHours"
       FROM bookings bk JOIN rooms r ON r.id = bk.room_id JOIN users u ON u.id = bk.requester_id
      WHERE bk.status = 'requested' AND bk.ends_at > now() AND ${scope}
      ORDER BY bk.created_at LIMIT 50`,
    p.values,
  );
  return { kind: 'department', period: { from: from.toISOString(), to: to.toISOString() }, department: { id: dept.id, code: dept.code, name: dept.name }, occupancy, pendingValidations: pending };
}

// ---------------------------------------------------------------------------
// TB-02 — maintenance manager (A3)
// ---------------------------------------------------------------------------
export async function maintenanceDashboard(user: RequestUser, q: DashboardQuery): Promise<MaintenanceDashboard> {
  let label: string;
  let where: (p: SqlParams) => string;
  if (user.role === 'rectorate') {
    const facultyId = q.facultyId ?? null;
    label = facultyId ? 'Faculté' : 'Université (toutes facultés et salles centrales)';
    where = (p) => (facultyId ? `b.faculty_id = ${p.add(facultyId)}` : 'TRUE');
  } else if (user.role === 'maintenance_manager' || user.role === 'faculty_head' || user.role === 'ats') {
    label = user.role === 'ats' ? 'Mes bâtiments' : user.facultyId ? 'Ma faculté' : 'Salles centrales';
    where = (p) => roomScopeSql(user, p, 'r');
  } else {
    throw AppError.forbidden('Tableau de bord maintenance réservé au responsable maintenance, au doyen / SG et au rectorat');
  }
  const { stats, queue, costByRoom } = await maintenanceFor(where);
  return { kind: 'maintenance', scope: { facultyId: user.facultyId, label }, stats, queue, costByRoom };
}

// ---------------------------------------------------------------------------
// TB-03 — faculty (N2): the dean only sees their faculty
// ---------------------------------------------------------------------------
export async function facultyDashboard(user: RequestUser, q: DashboardQuery): Promise<FacultyDashboard> {
  const facultyId = user.role === 'rectorate' ? (q.facultyId ?? null) : user.facultyId;
  if (!facultyId) throw AppError.badRequest('Faculté requise', [{ path: 'facultyId', message: 'Faculté requise' }]);
  if (user.role !== 'rectorate' && !((user.role === 'faculty_head' || user.role === 'room_manager') && user.facultyId === facultyId)) {
    throw AppError.forbidden('Le doyen ne voit que sa faculté');
  }
  const faculty = await queryOne<{ id: string; code: string; name: string }>(pool, 'SELECT id, code, name FROM faculties WHERE id = $1', [facultyId]);
  if (!faculty) throw AppError.notFound('Faculté');
  const { from, to } = period(q);
  const occupancy = await computeOccupancy(from, to, { facultyId });
  const groups = new Map<string, typeof occupancy.rooms>();
  for (const r of occupancy.rooms) {
    const key = r.departmentId ?? '';
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const byDepartment = [...groups.entries()].map(([id, rooms]) => ({
    departmentId: id || null,
    departmentName: id ? (rooms[0].departmentName ?? id) : 'Faculté / partagées',
    ...sumFigures(rooms),
  }));
  const { stats } = await maintenanceFor((p) => `b.faculty_id = ${p.add(facultyId)}`);
  const property = await queryOne<FacultyDashboard['property']>(
    pool,
    `SELECT count(*)::int AS rooms, count(*) FILTER (WHERE r.status = 'available')::int AS available,
            count(*) FILTER (WHERE r.status = 'maintenance')::int AS maintenance, count(*) FILTER (WHERE r.status = 'inactive')::int AS inactive,
            (SELECT count(*)::int FROM inventory_assets a JOIN rooms ar ON ar.id = a.room_id JOIN buildings ab ON ab.id = ar.building_id WHERE ab.faculty_id = $1) AS assets,
            COALESCE((SELECT json_object_agg(c, n) FROM (SELECT a.condition AS c, count(*)::int AS n FROM inventory_assets a JOIN rooms ar ON ar.id = a.room_id
                       JOIN buildings ab ON ab.id = ar.building_id WHERE ab.faculty_id = $1 GROUP BY a.condition) x), '{}'::json) AS "assetsByCondition"
       FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE b.faculty_id = $1`,
    [facultyId],
  );
  return {
    kind: 'faculty',
    period: { from: from.toISOString(), to: to.toISOString() },
    faculty,
    occupancy,
    byDepartment,
    maintenance: stats,
    property: property ?? { rooms: 0, available: 0, maintenance: 0, inactive: 0, assets: 0, assetsByCondition: {} },
  };
}

// ---------------------------------------------------------------------------
// TB-04 — rectorate (N3): eight faculties + central rooms, totals consistent with the faculty dashboards
// ---------------------------------------------------------------------------
export async function rectorateDashboard(user: RequestUser, q: DashboardQuery): Promise<RectorateDashboard> {
  if (user.role !== 'rectorate') throw AppError.forbidden('Tableau de bord du rectorat');
  const { from, to } = period(q);
  const faculties = await query<{ id: string; code: string; name: string }>(pool, 'SELECT id, code, name FROM faculties ORDER BY code');
  const occupancy = await computeOccupancy(from, to, {});
  const facultyOfRoom = new Map(
    (await query<{ id: string; facultyId: string | null }>(pool, 'SELECT r.id, b.faculty_id AS "facultyId" FROM rooms r JOIN buildings b ON b.id = r.building_id')).map((r) => [r.id, r.facultyId]),
  );
  const rows = await Promise.all(
    faculties.map(async (f) => {
      const rooms = occupancy.rooms.filter((r) => facultyOfRoom.get(r.roomId) === f.id);
      const { stats } = await maintenanceFor((p) => `b.faculty_id = ${p.add(f.id)}`);
      return { facultyId: f.id, code: f.code, name: f.name, rooms: rooms.length, maintenance: stats, ...sumFigures(rooms) };
    }),
  );
  const centralRooms = occupancy.rooms.filter((r) => facultyOfRoom.get(r.roomId) === null);
  const central = { rooms: centralRooms.length, maintenance: (await maintenanceFor(() => 'b.faculty_id IS NULL')).stats, ...sumFigures(centralRooms) };
  const all = (await maintenanceFor(() => 'TRUE')).stats;
  return {
    kind: 'rectorate',
    period: { from: from.toISOString(), to: to.toISOString() },
    faculties: rows,
    central,
    totals: { rooms: occupancy.rooms.length, maintenance: all, ...occupancy.totals },
  };
}
