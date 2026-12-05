import { Router } from "express";
import { getServiceKPIsHandler } from "../../controllers/dashboard.controller";
import authMiddleware, {
  requirePermission,
} from "../../middleware/authentication.middleware";
import { validateObjectId } from "../../middleware/validate-object-id.middleware";
import { validateSchema } from "../../middleware/validate.middleware";
import { getServiceKPIsSchema } from "../../schemas/dashboard.schema";

const router = Router();

router.use(authMiddleware);

// GET /api/dashboard/:serviceId/kpis
router.get(
  "/:serviceId/kpis",
  requirePermission("shifts.view"),
  validateObjectId("serviceId"),
  validateSchema(getServiceKPIsSchema),
  getServiceKPIsHandler,
);

export default router;
