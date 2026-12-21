import { Router } from "express";
import {
  getServices,
  createService,
  updateService,
  deleteService,
  updateServiceStaffingHandler,
} from "../../controllers/service.controller";
import authMiddleware, {
  requirePermission,
} from "../../middleware/authentication.middleware";
import { validateObjectId } from "../../middleware/validate-object-id.middleware";
import { validateSchema } from "../../middleware/validate.middleware";
import {
  createServiceSchema,
  updateServiceSchema,
  updateServiceStaffingSchema,
} from "../../schemas/service.schema";

const router = Router();

router.use(authMiddleware);

// --- Listado General ---
// Requiere permiso de visualización para ver los servicios
router.get("/", requirePermission("service.view"), getServices);

// --- Gestión Administrativa ---
router.post(
  "/",
  requirePermission("service.create"),
  validateSchema(createServiceSchema),
  createService,
);
router.put(
  "/:id",
  requirePermission("service.update"),
  validateObjectId(),
  validateSchema(updateServiceSchema),
  updateService,
);
router.delete(
  "/:id",
  requirePermission("service.delete"),
  validateObjectId(),
  deleteService,
);

// --- Dotación Mínima y Gobernanza Contextual ---
router.patch(
  "/:id/staffing",
  requirePermission("shifts.view"),
  validateObjectId(),
  validateSchema(updateServiceStaffingSchema),
  updateServiceStaffingHandler,
);

export default router;
