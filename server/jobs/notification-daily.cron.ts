import cron from "node-cron";
import * as Sentry from "@sentry/node";
import mongoose from "mongoose";
import env from "../config/env.config";
import logger from "../config/logger.config";
import redis from "../config/redis.config";
import Staff from "../models/staff.model";
import TurnAssignment from "../models/turn-assignment.model";
import Replacement, {
  EXCLUDED_REPLACEMENT_STATUSES,
} from "../models/replacement.model";
import notificationService, {
  UpcomingShiftDetails,
} from "../services/notification.service";
import {
  CHILE_TIMEZONE,
  dayjs,
  nowInChile,
  toCalendarDateUtc,
} from "../utils/date.util";

const DAILY_LOCK_TTL_SECONDS = 23 * 60 * 60;
const DISPATCH_CHUNK_SIZE = 20;

interface SequenceDayLike {
  dia: number;
  turno_entrada?: string | null;
  turno_salida?: string | null;
  es_libre?: boolean;
  sigla?: string;
}

interface PopulatedServiceRef {
  _id?: mongoose.Types.ObjectId | string;
  nombre?: string;
}

interface PopulatedTurnTypeRef {
  nombre?: string;
  secuencia?: SequenceDayLike[];
}

export interface DailyShiftRemindersResult {
  skipped: boolean;
  date: string;
  notified: number;
  skippedByRule: number;
}

function resolveSequenceDay(
  sequence: SequenceDayLike[] | undefined,
  startDate: Date | string,
  targetDateStr: string,
): { isWorkingDay: boolean; sigla?: string; entry?: string; exit?: string } {
  if (!Array.isArray(sequence) || sequence.length === 0) {
    return { isWorkingDay: true };
  }

  const startDateStr = dayjs.utc(startDate).format("YYYY-MM-DD");
  const diffDays = dayjs.utc(targetDateStr).diff(dayjs.utc(startDateStr), "day");
  if (diffDays < 0) {
    return { isWorkingDay: false };
  }

  const dayEntry = sequence[diffDays % sequence.length];
  if (
    !dayEntry ||
    dayEntry.es_libre === true ||
    dayEntry.sigla === "X" ||
    dayEntry.sigla === "-"
  ) {
    return { isWorkingDay: false };
  }

  return {
    isWorkingDay: true,
    sigla: dayEntry.sigla,
    entry: dayEntry.turno_entrada || undefined,
    exit: dayEntry.turno_salida || undefined,
  };
}

function extractRefId(
  ref: PopulatedServiceRef | mongoose.Types.ObjectId | string | undefined,
): string | undefined {
  if (!ref) return undefined;
  if (typeof ref === "string") return ref;
  if (typeof ref === "object" && "_id" in ref && ref._id) {
    return ref._id.toString();
  }
  return ref.toString();
}

function extractServiceName(
  ref: PopulatedServiceRef | mongoose.Types.ObjectId | string | undefined,
): string | undefined {
  if (ref && typeof ref === "object" && "nombre" in ref && ref.nombre) {
    return ref.nombre;
  }
  return undefined;
}

/**
 * Ejecuta el barrido diario de recordatorios de turnos del día siguiente (America/Santiago).
 * - Lock idempotente en Redis (SET NX EX por fecha YYYY-MM-DD).
 * - HONORARIO: consulta únicamente Replacement (status !== ANULADO), nunca TurnAssignment.
 * - PLANTA/CONTRATA: consulta TurnAssignment + Replacement (excluyendo es_libre y ausentes).
 * - Despacha en chunks de 20.
 */
export async function runDailyShiftReminders(
  referenceDate?: Date | string,
): Promise<DailyShiftRemindersResult> {
  const tomorrowChile = nowInChile(referenceDate).add(1, "day");
  const tomorrowDateStr = tomorrowChile.format("YYYY-MM-DD");
  const tomorrowStart = toCalendarDateUtc(tomorrowDateStr);
  const tomorrowEnd = dayjs.utc(tomorrowDateStr).endOf("day").toDate();

  const lockKey = `cron:notification-daily:${tomorrowDateStr}`;
  const acquired = await redis.set(
    lockKey,
    "1",
    "EX",
    DAILY_LOCK_TTL_SECONDS,
    "NX",
  );

  if (acquired !== "OK") {
    logger.info(
      `[NotificationDailyCron] Lock ya tomado para ${tomorrowDateStr}; omitiendo ejecución duplicada.`,
    );
    return {
      skipped: true,
      date: tomorrowDateStr,
      notified: 0,
      skippedByRule: 0,
    };
  }

  const activeStaff = await Staff.find({
    isDeleted: false,
    isActive: true,
  })
    .select("_id contractType")
    .lean();

  if (activeStaff.length === 0) {
    return {
      skipped: false,
      date: tomorrowDateStr,
      notified: 0,
      skippedByRule: 0,
    };
  }

  const allActiveIds: mongoose.Types.ObjectId[] = [];
  const plantaContrataIds: mongoose.Types.ObjectId[] = [];
  const activeIdSet = new Set<string>();

  for (const s of activeStaff) {
    const objId = new mongoose.Types.ObjectId(s._id.toString());
    allActiveIds.push(objId);
    activeIdSet.add(s._id.toString());
    if (s.contractType === "PLANTA" || s.contractType === "CONTRATA") {
      plantaContrataIds.push(objId);
    }
  }

  const replacementFilter: Record<string, unknown> = {
    status: { $nin: [...EXCLUDED_REPLACEMENT_STATUSES] },
    fecha_inicio: { $lte: tomorrowEnd },
    fecha_termino: { $gte: tomorrowStart },
    $or: [
      { id_entrante: { $in: allActiveIds } },
      ...(plantaContrataIds.length > 0
        ? [{ id_saliente: { $in: plantaContrataIds } }]
        : []),
    ],
  };

  const replacements = await Replacement.find(replacementFilter)
    .populate("servicio", "nombre")
    .populate("turn_type_id", "secuencia nombre")
    .select(
      "id_entrante id_saliente servicio tipo_turno turn_type_id fecha_inicio fecha_termino snapshot_secuencia status",
    )
    .lean();

  // Invariante de dominio: JAMÁS consultar TurnAssignment para HONORARIO.
  const turnAssignments =
    plantaContrataIds.length > 0
      ? await TurnAssignment.find({
          staffId: { $in: plantaContrataIds },
          start_date: { $lte: tomorrowEnd },
          end_date: { $gte: tomorrowStart },
        })
          .populate("service", "nombre")
          .populate("turn_type", "secuencia nombre")
          .select(
            "staffId service turn_type start_date end_date snapshot_secuencia",
          )
          .lean()
      : [];

  const absentPlantaContrataIds = new Set<string>();
  const remindersByStaff = new Map<string, UpcomingShiftDetails>();

  for (const rep of replacements) {
    if (rep.id_saliente) {
      absentPlantaContrataIds.add(rep.id_saliente.toString());
    }

    const entranteId = rep.id_entrante?.toString();
    if (!entranteId || !activeIdSet.has(entranteId)) {
      continue;
    }

    const populatedTurnType = rep.turn_type_id as unknown as
      | PopulatedTurnTypeRef
      | undefined;
    const sequence =
      Array.isArray(rep.snapshot_secuencia) && rep.snapshot_secuencia.length > 0
        ? rep.snapshot_secuencia
        : populatedTurnType?.secuencia;

    const resolved = resolveSequenceDay(sequence, rep.fecha_inicio, tomorrowDateStr);
    if (!resolved.isWorkingDay) {
      continue;
    }

    remindersByStaff.set(entranteId, {
      date: tomorrowDateStr,
      serviceId: extractRefId(
        rep.servicio as unknown as PopulatedServiceRef | mongoose.Types.ObjectId,
      ),
      serviceName: extractServiceName(
        rep.servicio as unknown as PopulatedServiceRef | mongoose.Types.ObjectId,
      ),
      shiftLabel: resolved.sigla || rep.tipo_turno || "Turno asignado",
      entryTime: resolved.entry,
      exitTime: resolved.exit,
      now: referenceDate,
    });
  }

  for (const assignment of turnAssignments) {
    const staffId = assignment.staffId?.toString();
    if (
      !staffId ||
      !activeIdSet.has(staffId) ||
      absentPlantaContrataIds.has(staffId) ||
      remindersByStaff.has(staffId)
    ) {
      continue;
    }

    const populatedTurnType = assignment.turn_type as unknown as
      | PopulatedTurnTypeRef
      | undefined;
    const sequence =
      Array.isArray(assignment.snapshot_secuencia) &&
      assignment.snapshot_secuencia.length > 0
        ? assignment.snapshot_secuencia
        : populatedTurnType?.secuencia;

    const resolved = resolveSequenceDay(
      sequence,
      assignment.start_date,
      tomorrowDateStr,
    );
    if (!resolved.isWorkingDay) {
      continue;
    }

    remindersByStaff.set(staffId, {
      date: tomorrowDateStr,
      serviceId: extractRefId(
        assignment.service as unknown as
          | PopulatedServiceRef
          | mongoose.Types.ObjectId,
      ),
      serviceName: extractServiceName(
        assignment.service as unknown as
          | PopulatedServiceRef
          | mongoose.Types.ObjectId,
      ),
      shiftLabel: resolved.sigla || populatedTurnType?.nombre || "Turno asignado",
      entryTime: resolved.entry,
      exitTime: resolved.exit,
      now: referenceDate,
    });
  }

  const entries = Array.from(remindersByStaff.entries());
  let notified = 0;
  let skippedByRule = 0;

  for (let i = 0; i < entries.length; i += DISPATCH_CHUNK_SIZE) {
    const chunk = entries.slice(i, i + DISPATCH_CHUNK_SIZE);
    const settled = await Promise.allSettled(
      chunk.map(([staffId, details]) =>
        notificationService.notifyUpcomingShift(staffId, details),
      ),
    );

    for (const outcome of settled) {
      if (outcome.status === "fulfilled") {
        if (outcome.value.skipped) {
          skippedByRule += 1;
        } else if (outcome.value.sent > 0) {
          notified += 1;
        }
      } else {
        logger.error(
          `[NotificationDailyCron] Error despachando recordatorio: ${outcome.reason}`,
        );
        Sentry.captureException(outcome.reason);
      }
    }
  }

  return {
    skipped: false,
    date: tomorrowDateStr,
    notified,
    skippedByRule,
  };
}

export function registerNotificationDailyCron(): void {
  if (env.isTest) return;

  cron.schedule(
    "0 18 * * *",
    async () => {
      try {
        logger.info(
          "[NotificationDailyCron] ⏰ Iniciando recordatorios diarios de turno (18:00 Chile)...",
        );
        const result = await runDailyShiftReminders();
        logger.info(
          `[NotificationDailyCron] ✅ Barrido finalizado para ${result.date}. SkippedLock=${result.skipped}, Notified=${result.notified}, SkippedByRule=${result.skippedByRule}`,
        );
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : String(error);
        logger.error(
          `[NotificationDailyCron] ❌ Error en recordatorios diarios: ${message}`,
        );
        Sentry.captureException(error);
      }
    },
    { timezone: CHILE_TIMEZONE },
  );

  logger.info(
    "[NotificationDailyCron] Cronjob de recordatorios diarios registrado (18:00 America/Santiago)",
  );
}

registerNotificationDailyCron();
