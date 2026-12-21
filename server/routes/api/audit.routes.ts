import express from "express";
import auditController from "../../controllers/audit.controller";
import authMiddleware, {
  requirePermission,
} from "../../middleware/authentication.middleware";
import { validateSchema } from "../../middleware/validate.middleware";
import { getAuditLogsQuerySchema } from "../../schemas/audit.schema";

const router = express.Router();

// Middleware Global de Autenticación
// Todas las rutas de auditoría requieren un usuario autenticado y verificado.
router.use(authMiddleware);

// GET /api/audit/options
// Devuelve las opciones centralizadas de módulos y acciones para los filtros del frontend.
router.get(
  "/options",
  requirePermission("audit.view"),
  auditController.getAuditOptions,
);

// GET /api/audit
// Endpoint protegido para consultar el historial de cambios.
// Requiere permiso explícito 'audit.view' y validación Zod de query para bloquear operadores NoSQL.
router.get(
  "/",
  requirePermission("audit.view"),
  validateSchema(getAuditLogsQuerySchema),
  auditController.getAuditLogs,
);

export default router;
