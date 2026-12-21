import { Router } from "express";
import {
  getTurnTypes,
  createTurnType,
  updateTurnType,
  deleteTurnType,
} from "../../controllers/turn-type.controller";
import authMiddleware, {
  requirePermission,
} from "../../middleware/authentication.middleware";
import { validateObjectId } from "../../middleware/validate-object-id.middleware";
import { validateSchema } from "../../middleware/validate.middleware";
import {
  createTurnTypeSchema,
  updateTurnTypeSchema,
} from "../../schemas/turn-type.schema";

const router = Router();

// --- Tipos de Turno ---
// Configuración estructural de los turnos (Horarios, reglas).
router.use(authMiddleware);

router.get("/", requirePermission("turn-type.view"), getTurnTypes);

// Modificaciones restringidas a administradores de turnos
router.post(
  "/",
  requirePermission("turn-type.create"),
  validateSchema(createTurnTypeSchema),
  createTurnType,
);
router.put(
  "/:id",
  requirePermission("turn-type.update"),
  validateObjectId(),
  validateSchema(updateTurnTypeSchema),
  updateTurnType,
);
router.delete(
  "/:id",
  requirePermission("turn-type.delete"),
  validateObjectId(),
  deleteTurnType,
);

export default router;
