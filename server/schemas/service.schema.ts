import { z } from "zod";
import { toTitleCase } from "../utils/formatters";

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

export const serviceSchema = z.object({
  nombre: z.string().min(1, "El nombre es requerido").transform(toTitleCase),
  jefe_servicio: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v === "" ? null : v)),
  supervisor: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v === "" ? null : v)),
  coordinadores: z.array(z.string()).optional(),
  jefes_turno: z.array(z.string()).optional(),
  centro_costo: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v === "" ? null : v)),
  ubicacion: z
    .string()
    .optional()
    .nullable()
    .transform((v) => {
      if (!v) return v === "" ? null : v;
      return toTitleCase(v);
    }),
  anexo: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v === "" ? null : v)),
  email: z
    .string()
    .email("Email inválido")
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => (v === "" ? null : v)),
  activo: z.boolean().optional(),
});

export const createServiceSchema = z.object({
  body: serviceSchema,
});

export const updateServiceSchema = z.object({
  params: z.object({
    id: z.string().regex(objectIdRegex, "id debe ser un ObjectId válido"),
  }),
  body: serviceSchema,
});

export const updateServiceStaffingSchema = z.object({
  params: z.object({
    id: z.string().regex(objectIdRegex, "id debe ser un ObjectId válido"),
  }),
  body: z.object({
    dotacion_minima: z
      .array(
        z.object({
          positionId: z
            .string()
            .regex(objectIdRegex, "positionId debe ser un ObjectId válido"),
          minimo_dia: z.number().int().min(0, "minimo_dia no puede ser negativo"),
          minimo_noche: z
            .number()
            .int()
            .min(0, "minimo_noche no puede ser negativo"),
        }),
      )
      .optional(),
    umbrales_cobertura: z
      .object({
        verde: z.number().min(0).max(100),
        amarillo: z.number().min(0).max(100),
      })
      .optional(),
  }),
});
