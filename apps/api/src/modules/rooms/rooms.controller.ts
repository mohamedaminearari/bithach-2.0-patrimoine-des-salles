import type { Request, Response } from 'express';
import type { RoomCreateInput, RoomEquipmentUpdateInput, RoomSearchQuery, RoomUpdateInput } from '@r13/shared';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './rooms.service';

export async function search(req: Request, res: Response) {
  const { rows, meta } = await service.searchRooms(currentUser(req), validatedQuery<RoomSearchQuery>(req));
  return ok(res, rows, meta);
}

export async function getById(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  return ok(res, await service.getRoom(currentUser(req), id));
}

export async function create(req: Request, res: Response) {
  return created(res, await service.createRoom(currentUser(req), validatedBody<RoomCreateInput>(req), clientIp(req)));
}

export async function update(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  return ok(res, await service.updateRoom(currentUser(req), id, validatedBody<RoomUpdateInput>(req), clientIp(req)));
}

export async function getEquipment(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  return ok(res, await service.getEquipment(id));
}

export async function replaceEquipment(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  return ok(
    res,
    await service.replaceEquipment(currentUser(req), id, validatedBody<RoomEquipmentUpdateInput>(req), clientIp(req)),
  );
}

export async function listEquipment(_req: Request, res: Response) {
  return ok(res, await service.listEquipment());
}
