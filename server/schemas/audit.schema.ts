import { z } from "zod";

const objectIdRegex = /^[0-9a-fA-F]{24}$/;
const datePrefixRegex = /^\d{4}-\d{2}-\d{2}/;

const positiveIntQueryParam = (defaultValue: number, max?: number) => {
  const baseNumber =
    max !== undefined
      ? z.number().int().min(1).max(max)
      : z.number().int().min(1);

  return z.preprocess(
    (val) => (val === undefined || val === "" ? undefined : val),
    z
      .union([z.number(), z.string()])
      .transform((val) => Number(val))
      .pipe(baseNumber)
      .optional()
      .default(defaultValue),
  );
};

const optionalDateParam = z
  .string()
  .trim()
  .regex(datePrefixRegex, "Formato de fecha inválido (use YYYY-MM-DD o ISO)")
  .refine((val) => !Number.isNaN(Date.parse(val)), "Fecha inválida")
  .or(z.literal(""))
  .optional();

export const getAuditLogsQuerySchema = z.object({
  query: z.object({
    page: positiveIntQueryParam(1),
    limit: positiveIntQueryParam(10, 100),
    module: z.string().trim().max(100).optional(),
    action: z.string().trim().max(50).optional(),
    userId: z
      .string()
      .trim()
      .regex(objectIdRegex, "ID de usuario inválido")
      .or(z.literal(""))
      .optional(),
    startDate: optionalDateParam,
    endDate: optionalDateParam,
  }),
});

export type GetAuditLogsQuery = z.infer<typeof getAuditLogsQuerySchema>["query"];
