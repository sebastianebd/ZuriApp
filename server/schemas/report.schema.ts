import { z } from "zod";

const objectIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "ID inválido");

const monthSchema = z.coerce
  .number()
  .int()
  .min(1, "El mes debe estar entre 1 y 12")
  .max(12, "El mes debe estar entre 1 y 12");

const yearSchema = z.coerce
  .number()
  .int()
  .min(2020, "El año debe ser mayor o igual a 2020")
  .max(2100, "Año fuera de rango");

export const monthlySummaryQuerySchema = z.object({
  query: z.object({
    month: monthSchema,
    year: yearSchema,
    userId: objectIdSchema,
  }),
});

export const serviceReportQuerySchema = z.object({
  query: z.object({
    month: monthSchema,
    year: yearSchema,
    serviceId: objectIdSchema,
  }),
});

export const individualExcelQuerySchema = z.object({
  query: z.object({
    month: monthSchema,
    year: yearSchema,
    userId: objectIdSchema,
  }),
});
