import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { idParam, validate } from '../../middleware/validate';
import * as controller from './buildings.controller';

export const buildingsRouter = Router();
buildingsRouter.use(authenticate);
buildingsRouter.get('/', controller.list);
buildingsRouter.get('/:id', validate({ params: idParam }), controller.getById);

/**
 * Organisation reference data (departments, faculties). Mounted at the API root, so
 * authentication is attached per route (a router-level `use` would intercept every path).
 */
export const organisationRouter = Router();
// Public reference data: needed by the self-registration form before authentication.
organisationRouter.get('/departments', controller.listDepartments);
organisationRouter.get('/faculties', authenticate, controller.listFaculties);
