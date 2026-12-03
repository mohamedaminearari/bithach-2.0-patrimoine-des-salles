import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { loginRateLimit } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';
import * as controller from './auth.controller';
import { loginSchema, registerSchema } from './auth.validation';

export const authRouter = Router();

authRouter.post('/login', loginRateLimit, validate({ body: loginSchema }), controller.login);
authRouter.post('/register', loginRateLimit, validate({ body: registerSchema }), controller.register);
authRouter.post('/refresh', controller.refresh);
authRouter.post('/logout', controller.logout);
authRouter.get('/me', authenticate, controller.me);
