import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  assessmentCreateSchema,
  assessmentListQuerySchema,
  assessmentUpdateSchema,
  buildingPropertyUpdateSchema,
  campusCreateSchema,
  campusUpdateSchema,
  findingCreateSchema,
  findingLinkSchema,
  findingTicketSchema,
  findingUpdateSchema,
  floorParamsSchema,
  floorUpdateSchema,
  propertyDocumentFieldsSchema,
  type AssessmentCreateInput,
  type AssessmentUpdateInput,
  type BuildingPropertyUpdateInput,
  type CampusCreateInput,
  type CampusUpdateInput,
  type FindingCreateInput,
  type FindingUpdateInput,
  type FloorUpdateInput,
  type MaintenanceUrgency,
} from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { humanOnly } from '../../middleware/authorize';
import { formatZodIssues, idParam, validate } from '../../middleware/validate';
import { AppError } from '../../shared/errors';
import { clientIp, created, currentUser, noContent, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import { attachmentUpload } from '../maintenance/maintenance.attachments';
import * as service from './property.service';

/** `/property`: hierarchical registry, documents and annual condition assessments. */
export const propertyRouter = Router();

const id = (req: Request) => validatedParams<{ id: string }>(req).id;
const signedQuery = z.object({ expires: z.coerce.number().int().positive(), sig: z.string().min(10).max(200) });

// Signed, short-lived link (local storage fallback): the signature is the authorization.
propertyRouter.get('/documents/:id/download', validate({ params: idParam, query: signedQuery }), async (req: Request, res: Response) => {
  const { expires, sig } = validatedQuery<{ expires: number; sig: string }>(req);
  const { stream, doc } = await service.openSignedDocument(id(req), expires, sig);
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('Content-Length', String(doc.sizeBytes));
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${doc.originalName.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(doc.originalName)}`);
  stream.pipe(res);
});

propertyRouter.use(authenticate, humanOnly);

// ---- Hierarchy & campuses
propertyRouter.get('/tree', async (req: Request, res: Response) => {
  ok(res, await service.getTree(currentUser(req)));
});
propertyRouter.get('/campuses', async (_req: Request, res: Response) => {
  ok(res, await service.listCampuses());
});
propertyRouter.post('/campuses', validate({ body: campusCreateSchema }), async (req: Request, res: Response) => {
  created(res, await service.createCampus(currentUser(req), validatedBody<CampusCreateInput>(req), clientIp(req)));
});
propertyRouter.patch('/campuses/:id', validate({ params: idParam, body: campusUpdateSchema }), async (req: Request, res: Response) => {
  ok(res, await service.updateCampus(currentUser(req), id(req), validatedBody<CampusUpdateInput>(req), clientIp(req)));
});

// ---- Buildings & floors
propertyRouter.get('/buildings/:id', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getBuildingDetail(currentUser(req), id(req)));
});
propertyRouter.patch('/buildings/:id', validate({ params: idParam, body: buildingPropertyUpdateSchema }), async (req: Request, res: Response) => {
  ok(res, await service.updateBuilding(currentUser(req), id(req), validatedBody<BuildingPropertyUpdateInput>(req), clientIp(req)));
});
propertyRouter.put('/buildings/:id/floors/:level', validate({ params: floorParamsSchema, body: floorUpdateSchema }), async (req: Request, res: Response) => {
  const { id: buildingId, level } = validatedParams<{ id: string; level: number }>(req);
  ok(res, await service.updateFloor(currentUser(req), buildingId, level, validatedBody<FloorUpdateInput>(req), clientIp(req)));
});

// ---- Documents (multipart: `file` + fields)
propertyRouter.post('/buildings/:id/documents', validate({ params: idParam }), attachmentUpload.single('file'), async (req: Request, res: Response) => {
  const parsed = propertyDocumentFieldsSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw AppError.badRequest('Données invalides', formatZodIssues(parsed.error));
  created(res, await service.uploadDocument(currentUser(req), id(req), parsed.data, req.file, clientIp(req)));
});
propertyRouter.get('/documents/:id/url', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.documentUrl(currentUser(req), id(req)));
});
propertyRouter.delete('/documents/:id', validate({ params: idParam }), async (req: Request, res: Response) => {
  await service.deleteDocument(currentUser(req), id(req), clientIp(req));
  noContent(res);
});

// ---- Assessments
propertyRouter.get('/assessments', validate({ query: assessmentListQuerySchema }), async (req: Request, res: Response) => {
  ok(res, await service.listAssessments(currentUser(req), validatedQuery<{ buildingId?: string; year?: number }>(req)));
});
propertyRouter.post('/buildings/:id/assessments', validate({ params: idParam, body: assessmentCreateSchema }), async (req: Request, res: Response) => {
  created(res, await service.createAssessment(currentUser(req), id(req), validatedBody<AssessmentCreateInput>(req), clientIp(req)));
});
propertyRouter.get('/assessments/:id', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getAssessment(currentUser(req), id(req)));
});
propertyRouter.patch('/assessments/:id', validate({ params: idParam, body: assessmentUpdateSchema }), async (req: Request, res: Response) => {
  ok(res, await service.updateAssessment(currentUser(req), id(req), validatedBody<AssessmentUpdateInput>(req), clientIp(req)));
});
propertyRouter.post('/assessments/:id/complete', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.completeAssessment(currentUser(req), id(req), clientIp(req)));
});
propertyRouter.post('/assessments/:id/findings', validate({ params: idParam, body: findingCreateSchema }), async (req: Request, res: Response) => {
  created(res, await service.addFinding(currentUser(req), id(req), validatedBody<FindingCreateInput>(req)));
});
propertyRouter.patch('/findings/:id', validate({ params: idParam, body: findingUpdateSchema }), async (req: Request, res: Response) => {
  ok(res, await service.updateFinding(currentUser(req), id(req), validatedBody<FindingUpdateInput>(req)));
});
propertyRouter.delete('/findings/:id', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.deleteFinding(currentUser(req), id(req)));
});
propertyRouter.post('/findings/:id/ticket', validate({ params: idParam, body: findingTicketSchema }), async (req: Request, res: Response) => {
  ok(res, await service.createTicketFromFinding(currentUser(req), id(req), validatedBody<{ roomId?: string; title?: string; urgency?: MaintenanceUrgency }>(req), clientIp(req)));
});
propertyRouter.post('/findings/:id/link', validate({ params: idParam, body: findingLinkSchema }), async (req: Request, res: Response) => {
  ok(res, await service.linkFindingToTicket(currentUser(req), id(req), validatedBody<{ ticketId: string }>(req).ticketId));
});
