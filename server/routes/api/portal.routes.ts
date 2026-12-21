import { Router } from 'express';
import {
  requestOtpHandler,
  verifyOtpHandler,
  getMeHandler,
  logoutHandler,
} from '../../controllers/pwa-auth.controller';
import {
  getHomeSummaryHandler,
  getShiftsHandler,
  confirmShiftHandler,
  reportUnavailableHandler,
  getAdvanceReportHandler,
  getCartolaReportHandler,
  getReplacementVoucherHandler,
  updatePreferencesHandler,
} from '../../controllers/pwa-shifts.controller';
import {
  getVapidPublicKeyHandler,
  subscribePushHandler,
  unsubscribePushHandler,
} from '../../controllers/push-subscription.controller';
import { validateSchema } from '../../middleware/validate.middleware';
import { validateObjectId } from '../../middleware/validate-object-id.middleware';
import { requestOtpSchema, verifyOtpSchema } from '../../schemas/pwa-auth.schema';
import {
  confirmShiftSchema,
  reportUnavailableSchema,
  updatePreferencesSchema,
  portalMonthYearQuerySchema,
} from '../../schemas/portal-shift.schema';
import {
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
} from '../../schemas/push-subscription.schema';
import portalAuthMiddleware from '../../middleware/portal-auth.middleware';
import { authLimiter, pushSubscriptionLimiter } from '../../config/limiter.config';
import { verifyCsrfOrigin } from '../../middleware/csrf-origin.middleware';

const router = Router();

// Rutas de autenticación PWA (públicas, protegidas con rate limiting)
router.post('/auth/request-otp', authLimiter, validateSchema(requestOtpSchema), requestOtpHandler);
router.post('/auth/verify-otp', authLimiter, validateSchema(verifyOtpSchema), verifyOtpHandler);

// Mitigación CSRF en rutas mutadoras autenticadas por cookie (SameSite=None en desplegados)
router.use(verifyCsrfOrigin);

// Rutas autenticadas PWA (protegidas por portalAuthMiddleware)
router.get('/auth/me', portalAuthMiddleware, getMeHandler);
router.post('/auth/logout', portalAuthMiddleware, logoutHandler);

// Turnos, Home y Confirmaciones
router.get('/home', portalAuthMiddleware, getHomeSummaryHandler);
router.get('/shifts', portalAuthMiddleware, validateSchema(portalMonthYearQuerySchema), getShiftsHandler);
router.post(
  '/shifts/:id/confirm',
  portalAuthMiddleware,
  validateObjectId(),
  validateSchema(confirmShiftSchema),
  confirmShiftHandler
);
router.post(
  '/shifts/:id/unavailable',
  portalAuthMiddleware,
  validateObjectId(),
  validateSchema(reportUnavailableSchema),
  reportUnavailableHandler
);

// Reportes PDF (Anti-IDOR)
router.get('/reports/advance', portalAuthMiddleware, validateSchema(portalMonthYearQuerySchema), getAdvanceReportHandler);
router.get('/reports/cartola', portalAuthMiddleware, validateSchema(portalMonthYearQuerySchema), getCartolaReportHandler);
router.get('/replacements/:id/voucher', portalAuthMiddleware, validateObjectId(), getReplacementVoucherHandler);

// Preferencias de perfil
router.patch(
  '/profile/preferences',
  portalAuthMiddleware,
  validateSchema(updatePreferencesSchema),
  updatePreferencesHandler
);

// Notificaciones Web Push (PWA)
router.get('/push/vapid-public-key', portalAuthMiddleware, getVapidPublicKeyHandler);
router.post(
  '/push/subscribe',
  pushSubscriptionLimiter,
  portalAuthMiddleware,
  validateSchema(pushSubscriptionSchema),
  subscribePushHandler
);
router.post(
  '/push/unsubscribe',
  pushSubscriptionLimiter,
  portalAuthMiddleware,
  validateSchema(pushUnsubscribeSchema),
  unsubscribePushHandler
);

export default router;
