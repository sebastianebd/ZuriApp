import { z } from "zod";

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

export const resolveAlertSchema = z.object({
  resolutionNote: z
    .string()
    .trim()
    .min(5, "La justificación debe tener al menos 5 caracteres"),
});

export const getAlertsQuerySchema = z.object({
  query: z.object({
    serviceId: z
      .string()
      .regex(objectIdRegex, "serviceId debe ser un ObjectId válido")
      .optional(),
    status: z.enum(["active", "acknowledged", "resolved"]).optional(),
  }),
});

export const resolveAlertRequestSchema = z.object({
  params: z.object({
    id: z.string().regex(objectIdRegex, "id debe ser un ObjectId válido"),
  }),
  body: resolveAlertSchema,
});
