import { Router, type Request, type Response } from 'express';
import { clockAdvanceSchema, ruleSettingsUpdateSchema, type ClockAdvanceInput, type RuleSettingsUpdateInput } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { validate } from '../../middleware/validate';
import { clientIp, currentUser, ok, validatedBody } from '../../shared/utils/http';
import { runScheduledJobs } from '../../jobs/maintenance-reminders';
import * as service from './settings.service';

/** `/settings`: numeric rules (read by everyone) and the application clock. */
export const settingsRouter = Router();
settingsRouter.use(authenticate);
settingsRouter.get('/rules', async (_req: Request, res: Response) => {
  ok(res, await service.getSettings());
});
settingsRouter.get('/clock', async (_req: Request, res: Response) => {
  ok(res, await service.clockState());
});

/** `/admin/...`: the rectorate adjusts the rules; N2 / N3 drive the demo clock. */
export const adminSettingsRouter = Router();
adminSettingsRouter.put('/rule-settings', humanOnly, authorize('rectorate'), validate({ body: ruleSettingsUpdateSchema }), async (req: Request, res: Response) => {
  ok(res, await service.updateSettings(currentUser(req), validatedBody<RuleSettingsUpdateInput>(req), clientIp(req)));
});
adminSettingsRouter.post('/clock/advance', humanOnly, authorize('rectorate', 'faculty_head'), validate({ body: clockAdvanceSchema }), async (req: Request, res: Response) => {
  const input = validatedBody<ClockAdvanceInput>(req);
  const state = await service.advanceClock(currentUser(req), input.hours, clientIp(req));
  ok(res, { ...state, jobs: input.runJobs ? await runScheduledJobs() : null });
});
adminSettingsRouter.post('/clock/reset', humanOnly, authorize('rectorate', 'faculty_head'), async (req: Request, res: Response) => {
  ok(res, await service.resetClock(currentUser(req), clientIp(req)));
});
adminSettingsRouter.post('/jobs/run', humanOnly, authorize('rectorate', 'faculty_head'), async (_req: Request, res: Response) => {
  ok(res, await runScheduledJobs());
});
