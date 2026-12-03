import type { Request, Response } from 'express';
import { ok, validatedParams } from '../../shared/utils/http';
import * as service from './buildings.service';

export async function list(_req: Request, res: Response) {
  return ok(res, await service.listBuildings());
}

export async function getById(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  return ok(res, await service.getBuilding(id));
}

export async function listDepartments(_req: Request, res: Response) {
  return ok(res, await service.listDepartments());
}

export async function listFaculties(_req: Request, res: Response) {
  return ok(res, await service.listFaculties());
}
