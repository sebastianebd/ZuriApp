import { z } from "zod";

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

export const getServiceKPIsSchema = z.object({
  params: z.object({
    serviceId: z
      .string()
      .regex(objectIdRegex, "serviceId debe ser un ObjectId válido"),
  }),
  query: z.object({
    month: z.coerce
      .number()
      .int()
      .min(1, "El parámetro month debe ser un número entre 1 y 12")
      .max(12, "El parámetro month debe ser un número entre 1 y 12")
      .optional(),
    year: z.coerce
      .number()
      .int()
      .min(2020, "El parámetro year debe ser mayor o igual a 2020")
      .optional(),
    refresh: z.enum(["true", "false"]).optional(),
  }),
});
