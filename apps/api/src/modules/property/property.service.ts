import { randomUUID } from 'node:crypto';
import {
  ERROR_CODES,
  MANAGER_ROLES,
  PROPERTY_MANAGER_ROLES,
  type AssessmentCreateInput,
  type AssessmentUpdateInput,
  type BuildingAssessment,
  type BuildingAssessmentSummary,
  type BuildingPropertyUpdateInput,
  type Campus,
  type CampusCreateInput,
  type CampusUpdateInput,
  type FindingCreateInput,
  type FindingUpdateInput,
  type FloorUpdateInput,
  type MaintenanceCategory,
  type MaintenanceUrgency,
  type PropertyBuildingDetail,
  type PropertyDocument,
  type PropertyDocumentFields,
  type PropertyFloor,
  type PropertyTree,
  type PropertyTreeBuilding,
  LEGACY_URGENCY_MAP,
} from '@r13/shared';
import { pool, query, withTransaction } from '../../config/database';
import { CACHE_KEYS, cacheInvalidate } from '../../config/redis';
import { getStorage, openLocalObject, storageFor, verifyLocalSignature } from '../../config/storage';
import { fromPg } from '../../middleware/error-handler';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { buildingVisibleSql, canManageBuilding } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { findBuildingById } from '../buildings/buildings.repository';
import { safeFilename, validateFiles } from '../maintenance/maintenance.attachments';
import { reportFault } from '../maintenance/maintenance.service';
import * as repo from './property.repository';

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'application/pdf': '.pdf',
};

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
/** Staff with a property scope (registry editors, maintenance staff, department heads read-only). */
const isManager = (user: RequestUser) => MANAGER_ROLES.includes(user.role) || PROPERTY_MANAGER_ROLES.includes(user.role);
/** Plans may reveal building layouts: students do not see property documents. */
const canViewDocuments = (user: RequestUser) => user.role !== 'student';

async function loadBuilding(id: string) {
  const building = await findBuildingById(pool, id);
  if (!building) throw AppError.notFound('Bâtiment');
  const property = await repo.findBuildingProperty(pool, id);
  return { building, property: property! };
}

async function assertCanManageBuilding(user: RequestUser, buildingId: string) {
  const loaded = await loadBuilding(buildingId);
  if (!canManageBuilding(user, { id: buildingId, facultyId: loaded.property.facultyId })) {
    throw AppError.forbidden('Ce bâtiment est hors de votre périmètre');
  }
  return loaded;
}

// ---------------------------------------------------------------------------
// Hierarchy
// ---------------------------------------------------------------------------
function treeBuilding(b: repo.TreeBuildingRow): PropertyTreeBuilding {
  const levels = new Set<number>(Array.from({ length: Math.max(1, b.floors) }, (_, i) => i));
  b.roomFloors.forEach((f) => levels.add(f.level));
  const counts = new Map(b.roomFloors.map((f) => [f.level, f.roomCount]));
  const labels = new Map(b.floorLabels.map((f) => [f.level, f.label]));
  return {
    id: b.id,
    code: b.code,
    name: b.name,
    roomCount: b.roomCount,
    totalCapacity: b.totalCapacity,
    maintenanceRoomCount: b.maintenanceRoomCount,
    floors: [...levels].sort((x, y) => x - y).map((level) => ({ level, label: labels.get(level) ?? null, roomCount: counts.get(level) ?? 0 })),
    latestAssessment: b.latestAssessment,
    owner: b.facultyId
      ? { kind: 'faculty', facultyId: b.facultyId, code: b.facultyCode, name: b.facultyName }
      : { kind: 'rectorate', facultyId: null, code: null, name: 'Rectorat' },
  };
}

export async function getTree(user: RequestUser): Promise<PropertyTree> {
  const [campuses, buildings, faculties] = await Promise.all([
    repo.listCampuses(pool),
    repo.listTreeBuildings(pool),
    query<{ id: string; code: string; name: string }>(pool, 'SELECT id, code, name FROM faculties ORDER BY code'),
  ]);
  const byCampus = new Map<string | null, PropertyTreeBuilding[]>();
  for (const b of buildings) byCampus.set(b.campusId, [...(byCampus.get(b.campusId) ?? []), treeBuilding(b)]);
  // SA-01 / RG-01: every building belongs to a faculty or to the rectorate (central buildings).
  const nodes = buildings.map(treeBuilding);
  const owners: PropertyTree['owners'] = [
    { kind: 'rectorate', facultyId: null, code: null, name: 'Rectorat — salles centrales', buildings: nodes.filter((b) => b.owner.kind === 'rectorate') },
    ...faculties.map((f) => ({ kind: 'faculty' as const, facultyId: f.id, code: f.code, name: f.name, buildings: nodes.filter((b) => b.owner.facultyId === f.id) })),
  ];
  const universities = new Map<string, PropertyTree['universities'][number]>();
  for (const c of campuses) {
    const u = universities.get(c.universityName) ?? { name: c.universityName, campuses: [] };
    u.campuses.push({ ...c, buildings: byCampus.get(c.id) ?? [] });
    universities.set(c.universityName, u);
  }
  return { owners, universities: [...universities.values()], unassigned: byCampus.get(null) ?? [], canManageCampuses: user.role === 'rectorate' };
}

export async function listCampuses(): Promise<Campus[]> {
  return repo.listCampuses(pool);
}

export async function createCampus(user: RequestUser, input: CampusCreateInput, ip: string | null): Promise<Campus> {
  if (user.role !== 'rectorate') throw AppError.forbidden('Seul le rectorat gère les campus');
  try {
    const id = await withTransaction(async (tx) => {
      const campusId = await repo.insertCampus(tx.client, input);
      await writeAudit(tx.client, { actorId: user.id, action: 'campus.created', entityType: 'campus', entityId: campusId, details: { code: input.code }, ipAddress: ip });
      return campusId;
    });
    return (await repo.findCampus(pool, id))!;
  } catch (err) {
    throw fromPg(err as Error) ?? err;
  }
}

export async function updateCampus(user: RequestUser, id: string, input: CampusUpdateInput, ip: string | null): Promise<Campus> {
  if (user.role !== 'rectorate') throw AppError.forbidden('Seul le rectorat gère les campus');
  if (!(await repo.findCampus(pool, id))) throw AppError.notFound('Campus');
  try {
    await withTransaction(async (tx) => {
      await repo.updateCampus(tx.client, id, input);
      await writeAudit(tx.client, { actorId: user.id, action: 'campus.updated', entityType: 'campus', entityId: id, details: { fields: Object.keys(input) }, ipAddress: ip });
    });
  } catch (err) {
    throw fromPg(err as Error) ?? err;
  }
  return (await repo.findCampus(pool, id))!;
}

// ---------------------------------------------------------------------------
// Building detail (floors are derived from rooms.floor + buildings.floors)
// ---------------------------------------------------------------------------
function toDocument(d: repo.DocumentRow): PropertyDocument {
  return {
    id: d.id,
    buildingId: d.buildingId,
    floorLevel: d.floorLevel,
    kind: d.kind,
    title: d.title,
    description: d.description,
    isIllustrative: d.isIllustrative,
    originalName: d.originalName,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    uploadedBy: d.uploadedBy,
    createdAt: iso(d.createdAt)!,
  };
}

export async function getBuildingDetail(user: RequestUser, id: string): Promise<PropertyBuildingDetail> {
  const { building, property } = await loadBuilding(id);
  const viewDocs = canViewDocuments(user);
  const [rooms, floorMeta, documents, contracts, openTickets, assessments] = await Promise.all([
    repo.listBuildingRooms(pool, id),
    repo.listFloorMeta(pool, id),
    viewDocs ? repo.listDocuments(pool, id) : Promise.resolve([]),
    isManager(user) ? repo.listBuildingContracts(pool, id) : Promise.resolve([]),
    repo.countOpenTickets(pool, id),
    isManager(user) ? repo.listAssessments(pool, { buildingId: id, visibleSql: (p) => buildingVisibleSql(user, p, 'b') }) : Promise.resolve([]),
  ]);
  const levels = new Set<number>(Array.from({ length: Math.max(1, building.floors) }, (_, i) => i));
  rooms.forEach((r) => levels.add(r.floor));
  floorMeta.forEach((f) => levels.add(f.level));
  const meta = new Map(floorMeta.map((f) => [f.level, f]));
  const floors: PropertyFloor[] = [...levels]
    .sort((a, b) => a - b)
    .map((level) => {
      const floorRooms = rooms.filter((r) => r.floor === level).map(({ floor: _floor, ...r }) => r);
      return {
        level,
        label: meta.get(level)?.label ?? null,
        areaM2: meta.get(level)?.areaM2 ?? null,
        notes: meta.get(level)?.notes ?? null,
        rooms: floorRooms,
        totalCapacity: floorRooms.reduce((s, r) => s + r.capacity, 0),
        documentCount: documents.filter((d) => d.floorLevel === level).length,
      };
    });
  return {
    building: {
      ...building,
      campus: property.campus,
      constructionYear: property.constructionYear,
      grossAreaM2: property.grossAreaM2,
      facultyName: property.facultyName,
    },
    floors,
    documents: documents.map(toDocument),
    assessments,
    contracts,
    openTickets,
    canManage: canManageBuilding(user, { id, facultyId: property.facultyId }),
    canViewDocuments: viewDocs,
  };
}

export async function updateBuilding(user: RequestUser, id: string, input: BuildingPropertyUpdateInput, ip: string | null) {
  await assertCanManageBuilding(user, id);
  if (input.campusId && !(await repo.findCampus(pool, input.campusId))) {
    throw AppError.badRequest('Campus inconnu', [{ path: 'campusId', message: 'Campus inconnu' }]);
  }
  if (input.floors !== undefined) {
    const { rows } = await pool.query<{ max: number | null }>('SELECT max(floor) AS max FROM rooms WHERE building_id = $1', [id]);
    const highest = rows[0]?.max;
    if (highest !== null && highest !== undefined && input.floors <= highest) {
      throw AppError.badRequest(`Le bâtiment compte des salles jusqu'au niveau ${highest}`, [{ path: 'floors', message: `Au moins ${highest + 1} niveau(x)` }]);
    }
  }
  await withTransaction(async (tx) => {
    await repo.updateBuilding(tx.client, id, input);
    await writeAudit(tx.client, { actorId: user.id, action: 'building.updated', entityType: 'building', entityId: id, details: { fields: Object.keys(input) }, ipAddress: ip });
  });
  await cacheInvalidate(CACHE_KEYS.buildings);
  return getBuildingDetail(user, id);
}

export async function updateFloor(user: RequestUser, id: string, level: number, input: FloorUpdateInput, ip: string | null) {
  await assertCanManageBuilding(user, id);
  await withTransaction(async (tx) => {
    await repo.upsertFloor(tx.client, id, level, { label: input.label ?? null, areaM2: input.areaM2 ?? null, notes: input.notes ?? null });
    await writeAudit(tx.client, { actorId: user.id, action: 'building.floor_updated', entityType: 'building', entityId: id, details: { level }, ipAddress: ip });
  });
  return getBuildingDetail(user, id);
}

// ---------------------------------------------------------------------------
// Documents (RustFS/S3 through the existing storage driver)
// ---------------------------------------------------------------------------
export async function uploadDocument(user: RequestUser, buildingId: string, fields: PropertyDocumentFields, file: Express.Multer.File | undefined, ip: string | null) {
  if (!file) throw AppError.badRequest('Fichier requis', [{ path: 'file', message: 'Fichier requis' }]);
  const { building } = await assertCanManageBuilding(user, buildingId);
  validateFiles([file]);
  if (fields.floorLevel !== null && (fields.floorLevel < -3 || fields.floorLevel > Math.max(building.floors - 1, 60))) {
    throw AppError.badRequest('Niveau invalide');
  }
  const storage = getStorage();
  const objectKey = `property/${buildingId}/${randomUUID()}${EXTENSIONS[file.mimetype] ?? ''}`;
  try {
    await storage.put(objectKey, file.buffer, file.mimetype);
  } catch (err) {
    throw new AppError(502, ERROR_CODES.STORAGE_ERROR, 'Le stockage des documents est indisponible', { cause: (err as Error).message });
  }
  try {
    const id = await withTransaction(async (tx) => {
      const docId = await repo.insertDocument(tx.client, {
        buildingId,
        floorLevel: fields.floorLevel,
        kind: fields.kind,
        title: fields.title,
        description: fields.description,
        isIllustrative: fields.isIllustrative,
        storageDriver: storage.kind,
        bucket: storage.bucket,
        objectKey,
        originalName: safeFilename(file.originalname),
        mimeType: file.mimetype,
        sizeBytes: file.size,
        uploadedById: user.id,
      });
      await writeAudit(tx.client, { actorId: user.id, action: 'property_document.uploaded', entityType: 'building', entityId: buildingId, details: { documentId: docId, kind: fields.kind }, ipAddress: ip });
      return docId;
    });
    return toDocument((await repo.findDocument(pool, id))!);
  } catch (err) {
    await storage.remove(objectKey).catch(() => undefined);
    throw err;
  }
}

export async function documentUrl(user: RequestUser, id: string) {
  if (!canViewDocuments(user)) throw AppError.forbidden();
  const doc = await repo.findDocument(pool, id);
  if (!doc) throw AppError.notFound('Document');
  return storageFor(doc.storageDriver).signedDownloadUrl({
    id: doc.id,
    objectKey: doc.objectKey,
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    storageDriver: doc.storageDriver,
    localDownloadPath: `/api/v1/property/documents/${doc.id}/download`,
  });
}

export async function deleteDocument(user: RequestUser, id: string, ip: string | null) {
  const doc = await repo.findDocument(pool, id);
  if (!doc) throw AppError.notFound('Document');
  await assertCanManageBuilding(user, doc.buildingId);
  await withTransaction(async (tx) => {
    await repo.deleteDocument(tx.client, id);
    await writeAudit(tx.client, { actorId: user.id, action: 'property_document.deleted', entityType: 'building', entityId: doc.buildingId, details: { documentId: id }, ipAddress: ip });
  });
  await storageFor(doc.storageDriver).remove(doc.objectKey).catch(() => undefined);
}

export async function openSignedDocument(id: string, expires: number, sig: string) {
  if (!verifyLocalSignature(id, expires, sig)) throw AppError.forbidden('Lien expiré ou invalide');
  const doc = await repo.findDocument(pool, id);
  if (!doc || doc.storageDriver !== 'local') throw AppError.notFound('Document');
  const stream = openLocalObject(doc.objectKey);
  if (!stream) throw AppError.notFound('Fichier');
  return { stream, doc };
}

// ---------------------------------------------------------------------------
// Annual condition assessments
// ---------------------------------------------------------------------------
export async function listAssessments(user: RequestUser, q: { buildingId?: string; year?: number }): Promise<BuildingAssessmentSummary[]> {
  if (!isManager(user)) throw AppError.forbidden();
  return repo.listAssessments(pool, { ...q, visibleSql: (p) => buildingVisibleSql(user, p, 'b') });
}

async function loadAssessment(user: RequestUser, id: string) {
  const row = await repo.findAssessment(pool, id);
  if (!row) throw AppError.notFound('État des lieux');
  const canEdit = canManageBuilding(user, { id: row.buildingId, facultyId: row.facultyId });
  if (!canEdit) {
    const visible = await repo.listAssessments(pool, { buildingId: row.buildingId, year: row.year, visibleSql: (p) => buildingVisibleSql(user, p, 'b') });
    if (!isManager(user) || !visible.length) throw AppError.forbidden('Ce bâtiment est hors de votre périmètre');
  }
  return { row, canEdit };
}

export async function getAssessment(user: RequestUser, id: string): Promise<BuildingAssessment> {
  const { row, canEdit } = await loadAssessment(user, id);
  const [findings, previous] = await Promise.all([repo.listFindings(pool, id), repo.findPreviousAssessment(pool, row.buildingId, row.year)]);
  const { buildingId: _b, facultyId: _f, ...summary } = row;
  return { ...summary, completedAt: iso(summary.completedAt), createdAt: iso(summary.createdAt)!, findings, previous, canEdit };
}

export async function createAssessment(user: RequestUser, buildingId: string, input: AssessmentCreateInput, ip: string | null) {
  await assertCanManageBuilding(user, buildingId);
  try {
    const id = await withTransaction(async (tx) => {
      const assessmentId = await repo.insertAssessment(tx.client, {
        buildingId,
        year: input.year,
        inspectionDate: input.inspectionDate,
        inspectorId: input.inspectorId ?? null,
        inspectorName: input.inspectorName,
        overallRating: input.overallRating,
        summary: input.summary,
        createdById: user.id,
      });
      await writeAudit(tx.client, { actorId: user.id, action: 'assessment.created', entityType: 'building', entityId: buildingId, details: { assessmentId, year: input.year }, ipAddress: ip });
      return assessmentId;
    });
    return getAssessment(user, id);
  } catch (err) {
    const pg = err as { code?: string; constraint?: string };
    if (pg.code === '23505' && pg.constraint === 'building_assessments_year_uq') {
      throw AppError.conflict(`Un état des lieux ${input.year} existe déjà pour ce bâtiment`);
    }
    throw err;
  }
}

async function assertEditableDraft(user: RequestUser, id: string) {
  const { row, canEdit } = await loadAssessment(user, id);
  if (!canEdit) throw AppError.forbidden('Ce bâtiment est hors de votre périmètre');
  if (row.status !== 'draft') throw AppError.conflict('Cet état des lieux est clôturé : il ne peut plus être modifié');
  return row;
}

export async function updateAssessment(user: RequestUser, id: string, input: AssessmentUpdateInput, ip: string | null) {
  const row = await assertEditableDraft(user, id);
  if (input.inspectionDate && Number(input.inspectionDate.slice(0, 4)) !== row.year) {
    throw AppError.badRequest("La date d'inspection doit appartenir à l'année de l'état des lieux", [{ path: 'inspectionDate', message: `Année ${row.year} attendue` }]);
  }
  await withTransaction(async (tx) => {
    await repo.updateAssessment(tx.client, id, input);
    await writeAudit(tx.client, { actorId: user.id, action: 'assessment.updated', entityType: 'building', entityId: row.buildingId, details: { assessmentId: id }, ipAddress: ip });
  });
  return getAssessment(user, id);
}

export async function completeAssessment(user: RequestUser, id: string, ip: string | null) {
  const row = await assertEditableDraft(user, id);
  await withTransaction(async (tx) => {
    await repo.completeAssessment(tx.client, id);
    await writeAudit(tx.client, { actorId: user.id, action: 'assessment.completed', entityType: 'building', entityId: row.buildingId, details: { assessmentId: id }, ipAddress: ip });
  });
  return getAssessment(user, id);
}

async function assertRoomInBuilding(roomId: string | null | undefined, buildingId: string) {
  if (!roomId) return null;
  const room = await repo.findRoomBuilding(pool, roomId);
  if (!room || room.buildingId !== buildingId) throw AppError.badRequest("La salle n'appartient pas à ce bâtiment", [{ path: 'roomId', message: 'Salle hors bâtiment' }]);
  return room;
}

export async function addFinding(user: RequestUser, id: string, input: FindingCreateInput) {
  const row = await assertEditableDraft(user, id);
  const room = await assertRoomInBuilding(input.roomId, row.buildingId);
  await repo.insertFinding(pool, id, { ...input, floorLevel: input.floorLevel ?? room?.floor ?? null });
  return getAssessment(user, id);
}

async function loadFinding(user: RequestUser, findingId: string) {
  const finding = await repo.findFinding(pool, findingId);
  if (!finding) throw AppError.notFound('Constat');
  return finding;
}

export async function updateFinding(user: RequestUser, findingId: string, input: FindingUpdateInput) {
  const finding = await loadFinding(user, findingId);
  const row = await assertEditableDraft(user, finding.assessmentId);
  if (input.roomId) await assertRoomInBuilding(input.roomId, row.buildingId);
  await repo.updateFinding(pool, findingId, input);
  return getAssessment(user, finding.assessmentId);
}

export async function deleteFinding(user: RequestUser, findingId: string) {
  const finding = await loadFinding(user, findingId);
  await assertEditableDraft(user, finding.assessmentId);
  await repo.deleteFinding(pool, findingId);
  return getAssessment(user, finding.assessmentId);
}

/** Opens a maintenance ticket for a finding through the regular reporting workflow (also after completion). */
export async function createTicketFromFinding(
  user: RequestUser,
  findingId: string,
  input: { roomId?: string; title?: string; urgency?: MaintenanceUrgency },
  ip: string | null,
) {
  const finding = await loadFinding(user, findingId);
  const { row, canEdit } = await loadAssessment(user, finding.assessmentId);
  if (!canEdit) throw AppError.forbidden('Ce bâtiment est hors de votre périmètre');
  if (finding.ticketId) throw AppError.conflict('Ce constat est déjà lié à un ticket');
  const roomId = input.roomId ?? finding.roomId;
  if (!roomId) throw AppError.badRequest('Choisissez la salle concernée par le ticket', [{ path: 'roomId', message: 'Salle requise' }]);
  await assertRoomInBuilding(roomId, row.buildingId);
  const ticket = await reportFault(
    user,
    {
      roomId,
      title: input.title ?? `État des lieux ${row.year} — ${finding.description.slice(0, 120)}`,
      description: [finding.description, finding.recommendedAction ? `Action recommandée : ${finding.recommendedAction}` : null, `Constat issu de l'état des lieux ${row.year} (${row.building.code}).`]
        .filter(Boolean)
        .join('\n\n'),
      urgency: input.urgency ?? LEGACY_URGENCY_MAP[finding.risk as keyof typeof LEGACY_URGENCY_MAP],
      category: finding.category as MaintenanceCategory,
    },
    [],
    ip,
  );
  await repo.linkFindingTicket(pool, findingId, ticket.id);
  return getAssessment(user, finding.assessmentId);
}

export async function linkFindingToTicket(user: RequestUser, findingId: string, ticketId: string) {
  const finding = await loadFinding(user, findingId);
  const { row, canEdit } = await loadAssessment(user, finding.assessmentId);
  if (!canEdit) throw AppError.forbidden('Ce bâtiment est hors de votre périmètre');
  const ticket = await repo.findTicketBuilding(pool, ticketId);
  if (!ticket) throw AppError.notFound('Ticket');
  if (ticket.buildingId !== row.building.id) throw AppError.badRequest("Ce ticket concerne un autre bâtiment");
  await repo.linkFindingTicket(pool, findingId, ticketId);
  return getAssessment(user, finding.assessmentId);
}
