import { Router } from "express";
import * as TurnSiglaController from "../../controllers/turn-sigla.controller";
import authMiddleware, {
  requirePermission,
} from "../../middleware/authentication.middleware";
import { validateSchema } from "../../middleware/validate.middleware";
import { validateObjectId } from "../../middleware/validate-object-id.middleware";
import {
  createTurnSiglaSchema,
  updateTurnSiglaSchema,
} from "../../schemas/turn-sigla.schema";

const router = Router();

// --- Configuración de Siglas de Turno ---
// ABM simple para las siglas visuales en el calendario (L, N, X, etc.)
router.use(authMiddleware);

router.get("/", requirePermission("turn-sigla.view"), TurnSiglaController.getTurnSiglas);

// [SECURITY] Escrituras restringidas a roles con permiso de gestión de turnos
router.post(
  "/",
  requirePermission("turn-sigla.create"),
  validateSchema(createTurnSiglaSchema),
  TurnSiglaController.createTurnSigla,
);
router.put(
  "/:id",
  requirePermission("turn-sigla.update"),
  validateObjectId(),
  validateSchema(updateTurnSiglaSchema),
  TurnSiglaController.updateTurnSigla,
);
router.delete(
  "/:id",
  requirePermission("turn-sigla.delete"),
  validateObjectId(),
  TurnSiglaController.deleteTurnSigla,
);

export default router;
