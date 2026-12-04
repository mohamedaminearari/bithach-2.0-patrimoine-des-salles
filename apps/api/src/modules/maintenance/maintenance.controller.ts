import type { Request, Response } from 'express';
import {
  maintenanceTicketCreateSchema,
  type MaintenanceListQuery,
  type MaintenancePlanInput,
  type MaintenanceTicketUpdateInput,
} from '@r13/shared';
import { AppError } from '../../shared/errors';
import { formatZodIssues } from '../../middleware/validate';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './maintenance.service';

type IdParams = { id: string };

const files = (req: Request): Express.Multer.File[] => (Array.isArray(req.files) ? req.files : []);

export async function list(req: Request, res: Response) {
  const { rows, meta } = await service.listTickets(currentUser(req), validatedQuery<MaintenanceListQuery>(req));
  return ok(res, rows, meta);
}

export async function getById(req: Request, res: Response) {
  return ok(res, await service.getTicket(currentUser(req), validatedParams<IdParams>(req).id));
}

/** Accepts multipart/form-data (fields + `photos[]`) or JSON. */
export async function create(req: Request, res: Response) {
  const parsed = maintenanceTicketCreateSchema.safeParse({
    ...req.body,
    equipmentCode: req.body?.equipmentCode || undefined,
  });
  if (!parsed.success) throw AppError.badRequest('Données invalides', formatZodIssues(parsed.error));
  return created(res, await service.reportFault(currentUser(req), parsed.data, files(req), clientIp(req)));
}

export async function addAttachments(req: Request, res: Response) {
  return created(res, await service.addAttachments(currentUser(req), validatedParams<IdParams>(req).id, files(req)));
}

export async function update(req: Request, res: Response) {
  return ok(
    res,
    await service.updateTicket(currentUser(req), validatedParams<IdParams>(req).id, validatedBody<MaintenanceTicketUpdateInput>(req), clientIp(req)),
  );
}

export async function plan(req: Request, res: Response) {
  return ok(
    res,
    await service.planIntervention(currentUser(req), validatedParams<IdParams>(req).id, validatedBody<MaintenancePlanInput>(req), clientIp(req)),
  );
}

export async function start(req: Request, res: Response) {
  const { note } = validatedBody<{ note?: string }>(req);
  return ok(res, await service.startWork(currentUser(req), validatedParams<IdParams>(req).id, note, clientIp(req)));
}

export async function complete(req: Request, res: Response) {
  const { resolutionNotes } = validatedBody<{ resolutionNotes: string }>(req);
  return ok(res, await service.completeWork(currentUser(req), validatedParams<IdParams>(req).id, resolutionNotes, clientIp(req)));
}

export async function accept(req: Request, res: Response) {
  const { note, finalCost } = validatedBody<{ note?: string; finalCost?: number | null }>(req);
  return ok(res, await service.acceptWork(currentUser(req), validatedParams<IdParams>(req).id, note, clientIp(req), finalCost));
}

export async function roomHistory(req: Request, res: Response) {
  return ok(res, await service.roomHistory(currentUser(req), validatedParams<IdParams>(req).id));
}

export async function attachmentUrl(req: Request, res: Response) {
  return ok(res, await service.attachmentUrl(currentUser(req), validatedParams<IdParams>(req).id));
}

export async function downloadLocal(req: Request, res: Response) {
  const { expires, sig } = validatedQuery<{ expires: number; sig: string }>(req);
  const { stream, attachment } = await service.openSignedLocalDownload(validatedParams<IdParams>(req).id, expires, sig);
  res.setHeader('Content-Type', attachment.mimeType);
  res.setHeader('Content-Length', String(attachment.sizeBytes));
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${attachment.originalName.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`,
  );
  stream.pipe(res);
}
