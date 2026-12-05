import { Router } from "express";
import calendarController from "../../controllers/calendar.controller";
import { generalLimiter } from "../../config/limiter.config";
import { validateObjectId } from "../../middleware/validate-object-id.middleware";

const router = Router();

// --- Rutas Públicas (Sin Autenticación) ---
// Decisión de Diseño: Estas rutas son accesibles públicamente para facilitar la integración
// rápida (ej: añadir a Google Calendar desde móvil) sin flujos de login complejos.
// [SECURITY] Rate-limited y validación estricta de ObjectId para prevenir scraping y CastError.

// Descarga directa de archivo .ics
router.get(
  "/ics/:id",
  generalLimiter,
  validateObjectId(),
  calendarController.downloadIcs,
);

// Vista web landing para mejor UX móvil antes de descargar
router.get(
  "/view/:id",
  generalLimiter,
  validateObjectId(),
  calendarController.viewEventPage,
);

export default router;
