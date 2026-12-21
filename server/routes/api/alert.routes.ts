import { Router } from "express";
import {
  getAlertsHandler,
  acknowledgeAlertHandler,
  resolveAlertHandler,
} from "../../controllers/alert.controller";
import authMiddleware, {
  requirePermission,
} from "../../middleware/authentication.middleware";
import { validateSchema } from "../../middleware/validate.middleware";
import { validateObjectId } from "../../middleware/validate-object-id.middleware";
import {
  getAlertsQuerySchema,
  resolveAlertRequestSchema,
} from "../../schemas/alert.schema";

const router = Router();

router.use(authMiddleware);

// GET /api/alerts
router.get(
  "/",
  requirePermission("shifts.view"),
  validateSchema(getAlertsQuerySchema),
  getAlertsHandler,
);

// PATCH /api/alerts/:id/acknowledge
router.patch(
  "/:id/acknowledge",
  requirePermission("shifts.update"),
  validateObjectId(),
  acknowledgeAlertHandler,
);

// PATCH /api/alerts/:id/resolve
router.patch(
  "/:id/resolve",
  requirePermission("shifts.update"),
  validateObjectId(),
  validateSchema(resolveAlertRequestSchema),
  resolveAlertHandler,
);

export default router;
