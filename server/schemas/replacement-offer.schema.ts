import { z } from 'zod';

const objectIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, 'ID inválido');

export const getOffersQuerySchema = z.object({
  query: z.object({
    serviceId: objectIdSchema.optional(),
    status: z.enum(['open', 'finalized', 'filled', 'cancelled']).optional(),
  }),
});

export const createReplacementOfferSchema = z.object({
  body: z.object({
    serviceId: objectIdSchema,
    positionId: objectIdSchema,
    id_saliente: objectIdSchema,
    motivo: z.enum([
      'LICENCIA_MEDICA',
      'PRE_POST_NATAL',
      'PERMISO_ADMINISTRATIVO',
      'FERIADO_LEGAL',
      'DIA_COMPENSATORIO',
      'COMISION_SERVICIO',
      'PERMISO_GREMIAL',
      'OTRO',
    ]),
    observaciones: z.string().optional(),
    tipo_turno: z.string().min(1, 'El tipo de turno es requerido'),
    turn_type_id: objectIdSchema.optional(),
    fecha_inicio: z.string().min(1, 'La fecha de inicio es requerida'),
    fecha_termino: z.string().min(1, 'La fecha de término es requerida'),
    expiresAt: z.string().min(1, 'La fecha de expiración es requerida'),
  }),
});

export const awardOfferSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z.object({
    targetStaffId: objectIdSchema,
  }),
});

export const applyOfferSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z
    .object({
      notes: z.string().optional(),
    })
    .optional()
    .default({}),
});

export const withdrawOfferSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
});

export const cancelOfferSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z
    .object({
      reason: z.string().optional(),
    })
    .optional()
    .default({}),
});
