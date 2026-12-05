import { z } from 'zod';

const objectIdRegex = /^[0-9a-fA-F]{24}$/;
const timeHHmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

const objectIdSchema = z
  .string()
  .regex(objectIdRegex, 'ID inválido (debe ser un ObjectId válido)');

export const portalMonthYearQuerySchema = z.object({
  query: z.object({
    month: z.coerce.number().int().min(1, 'Mes inválido').max(12, 'Mes inválido').optional(),
    year: z.coerce.number().int().min(2020, 'Año inválido').optional(),
  }),
});

export const confirmShiftSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z.object({
    assignmentModel: z.enum(['TurnAssignment', 'Replacement']),
    date: z.string().min(1, 'La fecha es requerida'),
  }),
});

export const reportUnavailableSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z.object({
    assignmentModel: z.enum(['TurnAssignment', 'Replacement']),
    date: z.string().min(1, 'La fecha es requerida'),
    reason: z
      .string()
      .min(5, 'El motivo debe tener al menos 5 caracteres')
      .max(500, 'El motivo no puede exceder 500 caracteres'),
  }),
});

export const updatePreferencesSchema = z.object({
  body: z.object({
    shiftReminders: z.boolean().optional(),
    shiftChanges: z.boolean().optional(),
    openCallsEnabled: z.boolean().optional(),
    preferredServices: z.array(objectIdSchema).optional(),
    quietHours: z
      .object({
        enabled: z.boolean(),
        start: z.string().regex(timeHHmmRegex, 'Formato de hora inválido (HH:mm)'),
        end: z.string().regex(timeHHmmRegex, 'Formato de hora inválido (HH:mm)'),
      })
      .optional(),
  }),
});
