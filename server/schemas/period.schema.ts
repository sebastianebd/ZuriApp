import { z } from "zod";

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, "ID inválido");

export const getPeriodQuerySchema = z.object({
  query: z.object({
    month: z.coerce.number().int().min(1).max(12).optional(),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
  }),
});

export const closePeriodSchema = z.object({
  body: z.object({
    month: z.coerce.number().int().min(1).max(12),
    year: z.coerce.number().int().min(2000).max(2100),
  }),
});

export const addPeriodExceptionSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z
    .object({
      userId: objectIdSchema.optional(),
      staffId: objectIdSchema.optional(),
    })
    .refine((d) => Boolean(d.userId || d.staffId), {
      message: "Se requiere staffId o userId",
    }),
});

export const removePeriodExceptionParamsSchema = z.object({
  params: z.object({
    id: objectIdSchema,
    staffId: objectIdSchema,
  }),
});
