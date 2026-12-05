import { Router } from "express";
import * as PeriodController from "../../controllers/period.controller";
import authMiddleware, {
  requirePermission,
} from "../../middleware/authentication.middleware";
import { validateSchema } from "../../middleware/validate.middleware";
import { validateObjectId } from "../../middleware/validate-object-id.middleware";
import {
  getPeriodQuerySchema,
  closePeriodSchema,
  addPeriodExceptionSchema,
  removePeriodExceptionParamsSchema,
} from "../../schemas/period.schema";

const router = Router();
router.use(authMiddleware);

// Consulta del estado del período
router.get(
  "/",
  requirePermission("shifts.view"),
  validateSchema(getPeriodQuerySchema),
  PeriodController.getPeriod,
);

// Cierre global del período (requiere permiso de gestión)
router.put(
  "/close",
  requirePermission("periods.manage"),
  validateSchema(closePeriodSchema),
  PeriodController.closePeriod,
);

// Gestión de excepciones individuales (sub-recurso RESTful)
router.post(
  "/:id/exceptions",
  requirePermission("periods.manage"),
  validateObjectId(),
  validateSchema(addPeriodExceptionSchema),
  PeriodController.addException,
);

router.delete(
  "/:id/exceptions/:staffId",
  requirePermission("periods.manage"),
  validateObjectId("id"),
  validateObjectId("staffId"),
  validateSchema(removePeriodExceptionParamsSchema),
  PeriodController.removeException,
);

export default router;
