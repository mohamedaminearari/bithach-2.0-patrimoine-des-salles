import type {
  AssessmentFinding,
  BuildingAssessmentSummary,
  Campus,
  CampusCreateInput,
  CampusUpdateInput,
  ConditionRating,
  ContractState,
  FindingCreateInput,
  FindingUpdateInput,
  PropertyDocument,
  PropertyDocumentKind,
  PropertyRoom,
} from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import { SqlParams, whereClause } from '../../shared/utils/sql';
import { CONTRACT_STATE_SQL } from '../contracts/contracts.repository';

// ---------------------------------------------------------------------------
// Campuses & hierarchy
// ---------------------------------------------------------------------------
const CAMPUS_SELECT = `
  SELECT c.id, c.code, c.name, c.university_name AS "universityName", c.city, c.address, c.description,
         c.latitude::float AS latitude, c.longitude::float AS longitude,
         (SELECT count(*)::int FROM buildings b WHERE b.campus_id = c.id) AS "buildingCount",
         (SELECT count(*)::int FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE b.campus_id = c.id) AS "roomCount"
    FROM campuses c`;

export async function listCampuses(db: Queryable): Promise<Campus[]> {
  return query<Campus>(db, `${CAMPUS_SELECT} ORDER BY c.university_name, c.name`);
}

export async function findCampus(db: Queryable, id: string): Promise<Campus | null> {
  return queryOne<Campus>(db, `${CAMPUS_SELECT} WHERE c.id = $1`, [id]);
}

export async function insertCampus(db: Queryable, input: CampusCreateInput): Promise<string> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO campuses (code, name, university_name, city, address, description, latitude, longitude)
     VALUES ($1, $2, COALESCE($3, 'Université Badji Mokhtar — Annaba'), $4, $5, $6, $7, $8) RETURNING id`,
    [input.code, input.name, input.universityName ?? null, input.city, input.address, input.description, input.latitude ?? null, input.longitude ?? null],
  );
  return row!.id;
}

const CAMPUS_COLUMNS: Record<keyof CampusUpdateInput, string> = {
  code: 'code',
  name: 'name',
  universityName: 'university_name',
  city: 'city',
  address: 'address',
  description: 'description',
  latitude: 'latitude',
  longitude: 'longitude',
};

export async function updateCampus(db: Queryable, id: string, input: CampusUpdateInput): Promise<void> {
  const p = new SqlParams();
  const sets = Object.entries(input)
    .filter(([k, v]) => v !== undefined && k in CAMPUS_COLUMNS)
    .map(([k, v]) => `${CAMPUS_COLUMNS[k as keyof CampusUpdateInput]} = ${p.add(v)}`);
  if (!sets.length) return;
  await query(db, `UPDATE campuses SET ${sets.join(', ')} WHERE id = ${p.add(id)}`, p.values);
}

export interface TreeBuildingRow {
  id: string;
  code: string;
  name: string;
  campusId: string | null;
  facultyId: string | null;
  facultyCode: string | null;
  facultyName: string | null;
  floors: number;
  roomCount: number;
  totalCapacity: number;
  maintenanceRoomCount: number;
  roomFloors: { level: number; roomCount: number }[];
  floorLabels: { level: number; label: string | null }[];
  latestAssessment: { year: number; overallRating: ConditionRating; status: 'draft' | 'completed' } | null;
}

export async function listTreeBuildings(db: Queryable): Promise<TreeBuildingRow[]> {
  return query<TreeBuildingRow>(
    db,
    `SELECT b.id, b.code, b.name, b.campus_id AS "campusId", b.floors,
            b.faculty_id AS "facultyId", fa.code AS "facultyCode", fa.name AS "facultyName",
            (SELECT count(*)::int FROM rooms r WHERE r.building_id = b.id) AS "roomCount",
            (SELECT COALESCE(sum(r.capacity), 0)::int FROM rooms r WHERE r.building_id = b.id) AS "totalCapacity",
            (SELECT count(*)::int FROM rooms r WHERE r.building_id = b.id AND r.status = 'maintenance') AS "maintenanceRoomCount",
            COALESCE((SELECT json_agg(json_build_object('level', x.floor, 'roomCount', x.n) ORDER BY x.floor)
                        FROM (SELECT r.floor, count(*)::int AS n FROM rooms r WHERE r.building_id = b.id GROUP BY r.floor) x), '[]') AS "roomFloors",
            COALESCE((SELECT json_agg(json_build_object('level', f.level, 'label', f.label)) FROM building_floors f WHERE f.building_id = b.id), '[]') AS "floorLabels",
            (SELECT json_build_object('year', a.year, 'overallRating', a.overall_rating, 'status', a.status)
               FROM building_assessments a WHERE a.building_id = b.id ORDER BY a.year DESC LIMIT 1) AS "latestAssessment"
       FROM buildings b
       LEFT JOIN faculties fa ON fa.id = b.faculty_id
      ORDER BY b.code`,
  );
}

// ---------------------------------------------------------------------------
// Building detail
// ---------------------------------------------------------------------------
export interface BuildingPropertyRow {
  id: string;
  facultyId: string | null;
  facultyName: string | null;
  campus: { id: string; code: string; name: string; universityName: string } | null;
  constructionYear: number | null;
  grossAreaM2: number | null;
}

export async function findBuildingProperty(db: Queryable, id: string): Promise<BuildingPropertyRow | null> {
  return queryOne<BuildingPropertyRow>(
    db,
    `SELECT b.id, b.faculty_id AS "facultyId", f.name AS "facultyName",
            CASE WHEN c.id IS NULL THEN NULL
                 ELSE json_build_object('id', c.id, 'code', c.code, 'name', c.name, 'universityName', c.university_name) END AS campus,
            b.construction_year AS "constructionYear", b.gross_area_m2::float AS "grossAreaM2"
       FROM buildings b
       LEFT JOIN campuses c ON c.id = b.campus_id
       LEFT JOIN faculties f ON f.id = b.faculty_id
      WHERE b.id = $1`,
    [id],
  );
}

const BUILDING_COLUMNS = {
  campusId: 'campus_id',
  name: 'name',
  address: 'address',
  description: 'description',
  floors: 'floors',
  constructionYear: 'construction_year',
  grossAreaM2: 'gross_area_m2',
} as const;

export async function updateBuilding(db: Queryable, id: string, input: Partial<Record<keyof typeof BUILDING_COLUMNS, unknown>>): Promise<void> {
  const p = new SqlParams();
  const sets = (Object.keys(BUILDING_COLUMNS) as (keyof typeof BUILDING_COLUMNS)[])
    .filter((k) => input[k] !== undefined)
    .map((k) => `${BUILDING_COLUMNS[k]} = ${p.add(input[k])}`);
  if (!sets.length) return;
  await query(db, `UPDATE buildings SET ${sets.join(', ')} WHERE id = ${p.add(id)}`, p.values);
}

export async function listBuildingRooms(db: Queryable, buildingId: string): Promise<(PropertyRoom & { floor: number })[]> {
  return query(
    db,
    `SELECT r.id, r.code, r.name, r.type, r.status, r.capacity, r.max_capacity AS "maxCapacity", r.floor,
            r.area_m2::float AS "areaM2", d.name AS "departmentName",
            ARRAY(SELECT e.code FROM room_equipment re JOIN equipment e ON e.id = re.equipment_id WHERE re.room_id = r.id ORDER BY e.code) AS equipment,
            (SELECT count(*)::int FROM maintenance_tickets t
              WHERE t.room_id = r.id AND t.status IN ('reported', 'qualified', 'planned', 'in_progress', 'completed')) AS "openTickets"
       FROM rooms r LEFT JOIN departments d ON d.id = r.department_id
      WHERE r.building_id = $1
      ORDER BY r.floor, r.code`,
    [buildingId],
  );
}

export async function listFloorMeta(db: Queryable, buildingId: string) {
  return query<{ level: number; label: string | null; areaM2: number | null; notes: string | null }>(
    db,
    `SELECT level, label, area_m2::float AS "areaM2", notes FROM building_floors WHERE building_id = $1 ORDER BY level`,
    [buildingId],
  );
}

export async function upsertFloor(db: Queryable, buildingId: string, level: number, input: { label: string | null; areaM2: number | null; notes: string | null }) {
  await query(
    db,
    `INSERT INTO building_floors (building_id, level, label, area_m2, notes) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (building_id, level) DO UPDATE SET label = EXCLUDED.label, area_m2 = EXCLUDED.area_m2, notes = EXCLUDED.notes`,
    [buildingId, level, input.label, input.areaM2, input.notes],
  );
}

export async function listBuildingContracts(db: Queryable, buildingId: string) {
  return query<{ id: string; reference: string; title: string; providerName: string; state: ContractState }>(
    db,
    `SELECT c.id, c.reference, c.title, c.provider_name AS "providerName", ${CONTRACT_STATE_SQL('c')} AS state
       FROM maintenance_contracts c JOIN maintenance_contract_buildings cb ON cb.contract_id = c.id
      WHERE cb.building_id = $1
      ORDER BY c.ends_on DESC`,
    [buildingId],
  );
}

export async function countOpenTickets(db: Queryable, buildingId: string): Promise<number> {
  const row = await queryOne<{ n: number }>(
    db,
    `SELECT count(*)::int AS n FROM maintenance_tickets t JOIN rooms r ON r.id = t.room_id
      WHERE r.building_id = $1 AND t.status IN ('reported', 'qualified', 'planned', 'in_progress', 'completed')`,
    [buildingId],
  );
  return row?.n ?? 0;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------
export interface DocumentRow extends PropertyDocument {
  storageDriver: 's3' | 'local';
  objectKey: string;
}

const DOCUMENT_SELECT = `
  SELECT d.id, d.building_id AS "buildingId", d.floor_level AS "floorLevel", d.kind, d.title, d.description,
         d.is_illustrative AS "isIllustrative", d.original_name AS "originalName", d.mime_type AS "mimeType",
         d.size_bytes AS "sizeBytes", d.created_at AS "createdAt", d.storage_driver AS "storageDriver", d.object_key AS "objectKey",
         CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('firstName', u.first_name, 'lastName', u.last_name) END AS "uploadedBy"
    FROM property_documents d LEFT JOIN users u ON u.id = d.uploaded_by_id`;

export async function listDocuments(db: Queryable, buildingId: string): Promise<DocumentRow[]> {
  return query<DocumentRow>(db, `${DOCUMENT_SELECT} WHERE d.building_id = $1 ORDER BY d.floor_level NULLS FIRST, d.created_at DESC`, [buildingId]);
}

export async function findDocument(db: Queryable, id: string): Promise<DocumentRow | null> {
  return queryOne<DocumentRow>(db, `${DOCUMENT_SELECT} WHERE d.id = $1`, [id]);
}

export async function insertDocument(
  db: Queryable,
  d: {
    buildingId: string;
    floorLevel: number | null;
    kind: PropertyDocumentKind;
    title: string;
    description: string | null;
    isIllustrative: boolean;
    storageDriver: 's3' | 'local';
    bucket: string | null;
    objectKey: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedById: string;
  },
): Promise<string> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO property_documents (building_id, floor_level, kind, title, description, is_illustrative, storage_driver, bucket,
                                     object_key, original_name, mime_type, size_bytes, uploaded_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [d.buildingId, d.floorLevel, d.kind, d.title, d.description, d.isIllustrative, d.storageDriver, d.bucket, d.objectKey, d.originalName, d.mimeType, d.sizeBytes, d.uploadedById],
  );
  return row!.id;
}

export async function deleteDocument(db: Queryable, id: string): Promise<void> {
  await query(db, `DELETE FROM property_documents WHERE id = $1`, [id]);
}

// ---------------------------------------------------------------------------
// Assessments
// ---------------------------------------------------------------------------
const ASSESSMENT_SUMMARY_SELECT = `
  SELECT a.id, json_build_object('id', b.id, 'code', b.code, 'name', b.name) AS building,
         a.year, to_char(a.inspection_date, 'YYYY-MM-DD') AS "inspectionDate", a.inspector_name AS "inspectorName",
         a.overall_rating AS "overallRating", a.status, a.completed_at AS "completedAt", a.created_at AS "createdAt",
         (SELECT count(*)::int FROM building_assessment_findings f WHERE f.assessment_id = a.id) AS "findingCount",
         (SELECT count(*)::int FROM building_assessment_findings f WHERE f.assessment_id = a.id AND f.risk IN ('high', 'critical')) AS "highRiskFindingCount",
         (SELECT count(*)::int FROM building_assessment_findings f WHERE f.assessment_id = a.id AND f.ticket_id IS NOT NULL) AS "linkedTicketCount",
         (SELECT COALESCE(sum(f.estimated_cost), 0)::float FROM building_assessment_findings f WHERE f.assessment_id = a.id) AS "estimatedCost"
    FROM building_assessments a JOIN buildings b ON b.id = a.building_id`;

export async function listAssessments(db: Queryable, filters: { buildingId?: string; year?: number; visibleSql: (p: SqlParams) => string }) {
  const p = new SqlParams();
  const conds = [filters.visibleSql(p)];
  if (filters.buildingId) conds.push(`a.building_id = ${p.add(filters.buildingId)}`);
  if (filters.year) conds.push(`a.year = ${p.add(filters.year)}`);
  return query<BuildingAssessmentSummary>(db, `${ASSESSMENT_SUMMARY_SELECT} ${whereClause(conds)} ORDER BY a.year DESC, b.code`, p.values);
}

export async function findAssessment(db: Queryable, id: string) {
  return queryOne<
    BuildingAssessmentSummary & {
      buildingId: string;
      facultyId: string | null;
      summary: string | null;
      inspector: { id: string; firstName: string; lastName: string } | null;
      createdBy: { firstName: string; lastName: string } | null;
    }
  >(
    db,
    `SELECT x.*, a.building_id AS "buildingId", b.faculty_id AS "facultyId", a.summary,
            CASE WHEN iu.id IS NULL THEN NULL ELSE json_build_object('id', iu.id, 'firstName', iu.first_name, 'lastName', iu.last_name) END AS inspector,
            CASE WHEN cu.id IS NULL THEN NULL ELSE json_build_object('firstName', cu.first_name, 'lastName', cu.last_name) END AS "createdBy"
       FROM (${ASSESSMENT_SUMMARY_SELECT} WHERE a.id = $1) x
       JOIN building_assessments a ON a.id = x.id
       JOIN buildings b ON b.id = a.building_id
       LEFT JOIN users iu ON iu.id = a.inspector_id
       LEFT JOIN users cu ON cu.id = a.created_by_id`,
    [id],
  );
}

export async function findPreviousAssessment(db: Queryable, buildingId: string, year: number) {
  return queryOne<{ id: string; year: number; overallRating: ConditionRating }>(
    db,
    `SELECT id, year, overall_rating AS "overallRating" FROM building_assessments WHERE building_id = $1 AND year < $2 ORDER BY year DESC LIMIT 1`,
    [buildingId, year],
  );
}

export async function insertAssessment(
  db: Queryable,
  a: { buildingId: string; year: number; inspectionDate: string; inspectorId: string | null; inspectorName: string; overallRating: ConditionRating; summary: string | null; createdById: string },
): Promise<string> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO building_assessments (building_id, year, inspection_date, inspector_id, inspector_name, overall_rating, summary, created_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [a.buildingId, a.year, a.inspectionDate, a.inspectorId, a.inspectorName, a.overallRating, a.summary, a.createdById],
  );
  return row!.id;
}

const ASSESSMENT_COLUMNS = {
  inspectionDate: 'inspection_date',
  inspectorId: 'inspector_id',
  inspectorName: 'inspector_name',
  overallRating: 'overall_rating',
  summary: 'summary',
} as const;

export async function updateAssessment(db: Queryable, id: string, input: Partial<Record<keyof typeof ASSESSMENT_COLUMNS, unknown>>) {
  const p = new SqlParams();
  const sets = (Object.keys(ASSESSMENT_COLUMNS) as (keyof typeof ASSESSMENT_COLUMNS)[])
    .filter((k) => input[k] !== undefined)
    .map((k) => `${ASSESSMENT_COLUMNS[k]} = ${p.add(input[k])}`);
  if (!sets.length) return;
  await query(db, `UPDATE building_assessments SET ${sets.join(', ')} WHERE id = ${p.add(id)}`, p.values);
}

export async function completeAssessment(db: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await db.query(`UPDATE building_assessments SET status = 'completed', completed_at = now() WHERE id = $1 AND status = 'draft'`, [id]);
  return !!rowCount;
}

const FINDING_SELECT = `
  SELECT f.id, f.floor_level AS "floorLevel", f.category, f.rating, f.risk, f.description,
         f.recommended_action AS "recommendedAction", f.estimated_cost::float AS "estimatedCost", f.created_at AS "createdAt",
         CASE WHEN r.id IS NULL THEN NULL ELSE json_build_object('id', r.id, 'code', r.code, 'name', r.name, 'floor', r.floor) END AS room,
         CASE WHEN t.id IS NULL THEN NULL
              ELSE json_build_object('id', t.id, 'ticketNumber', t.ticket_number, 'title', t.title, 'status', t.status) END AS ticket
    FROM building_assessment_findings f
    LEFT JOIN rooms r ON r.id = f.room_id
    LEFT JOIN maintenance_tickets t ON t.id = f.ticket_id`;

export async function listFindings(db: Queryable, assessmentId: string): Promise<AssessmentFinding[]> {
  return query<AssessmentFinding>(
    db,
    `${FINDING_SELECT} WHERE f.assessment_id = $1
      ORDER BY CASE f.risk WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, f.created_at`,
    [assessmentId],
  );
}

export async function findFinding(db: Queryable, id: string) {
  return queryOne<{ id: string; assessmentId: string; roomId: string | null; ticketId: string | null; category: string; risk: string; description: string; recommendedAction: string | null }>(
    db,
    `SELECT id, assessment_id AS "assessmentId", room_id AS "roomId", ticket_id AS "ticketId", category, risk, description,
            recommended_action AS "recommendedAction"
       FROM building_assessment_findings WHERE id = $1`,
    [id],
  );
}

export async function insertFinding(db: Queryable, assessmentId: string, f: FindingCreateInput): Promise<string> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO building_assessment_findings (assessment_id, room_id, floor_level, category, rating, risk, description, recommended_action, estimated_cost)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [assessmentId, f.roomId ?? null, f.floorLevel ?? null, f.category, f.rating, f.risk, f.description, f.recommendedAction, f.estimatedCost ?? null],
  );
  return row!.id;
}

const FINDING_COLUMNS = {
  roomId: 'room_id',
  floorLevel: 'floor_level',
  category: 'category',
  rating: 'rating',
  risk: 'risk',
  description: 'description',
  recommendedAction: 'recommended_action',
  estimatedCost: 'estimated_cost',
} as const;

export async function updateFinding(db: Queryable, id: string, input: FindingUpdateInput) {
  const p = new SqlParams();
  const sets = (Object.keys(FINDING_COLUMNS) as (keyof typeof FINDING_COLUMNS)[])
    .filter((k) => input[k] !== undefined)
    .map((k) => `${FINDING_COLUMNS[k]} = ${p.add(input[k])}`);
  if (!sets.length) return;
  await query(db, `UPDATE building_assessment_findings SET ${sets.join(', ')} WHERE id = ${p.add(id)}`, p.values);
}

export async function deleteFinding(db: Queryable, id: string) {
  await query(db, `DELETE FROM building_assessment_findings WHERE id = $1`, [id]);
}

export async function linkFindingTicket(db: Queryable, id: string, ticketId: string) {
  await query(db, `UPDATE building_assessment_findings SET ticket_id = $2 WHERE id = $1`, [id, ticketId]);
}

export async function findTicketBuilding(db: Queryable, ticketId: string) {
  return queryOne<{ id: string; buildingId: string }>(
    db,
    `SELECT t.id, r.building_id AS "buildingId" FROM maintenance_tickets t JOIN rooms r ON r.id = t.room_id WHERE t.id = $1`,
    [ticketId],
  );
}

export async function findRoomBuilding(db: Queryable, roomId: string) {
  return queryOne<{ id: string; buildingId: string; floor: number }>(db, `SELECT id, building_id AS "buildingId", floor FROM rooms WHERE id = $1`, [roomId]);
}
