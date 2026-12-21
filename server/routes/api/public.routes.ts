import { Router } from "express";
import { z } from "zod";
import { getPublicUserShifts } from "../../controllers/public.controller";
import { generalLimiter } from "../../config/limiter.config";
import { validateSchema } from "../../middleware/validate.middleware";

const router = Router();

const publicShiftsQuerySchema = z.object({
  query: z.object({
    userId: z
      .string({ message: "User ID is required" })
      .regex(/^[0-9a-fA-F]{24}$/, "User ID inválido"),
    month: z.coerce.number().int().min(1).max(12).optional(),
    year: z.coerce.number().int().min(2020).optional(),
  }),
});

// --- Rutas Públicas de solo lectura ---
// Permite compartir vistas de turnos mediante enlaces únicos sin requerir login.
// [SECURITY] Rate-limited para prevenir scraping masivo.
router.get("/shifts", generalLimiter, validateSchema(publicShiftsQuerySchema), getPublicUserShifts);

export default router;
