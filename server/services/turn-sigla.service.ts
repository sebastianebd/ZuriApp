import { TurnSigla } from "../models/turn-sigla.model";
import auditService from "../services/audit.service";
import { AppError } from "../errors/app-error";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";
import { delPattern } from "../config/redis.config";
import logger from "../config/logger.config";

/**
 * Servicio para gestionar las Siglas de Turno.
 */

async function getTurnSiglas(all: boolean) {
  const filter: any = all ? {} : { activo: true };
  filter.deleted_at = null;
  return await TurnSigla.find(filter).sort({ sigla: 1 });
}

async function createTurnSigla(data: any, currentUser: any) {
  const { sigla } = data;
  const existing = await TurnSigla.findOne({ sigla, deleted_at: null });

  if (existing) {
    throw new AppError(400, "La sigla ya existe");
  }

  const newSigla = new TurnSigla(data);
  await newSigla.save();

  if (currentUser) {
    const times =
      newSigla.turno_entrada && newSigla.turno_salida
        ? ` ${newSigla.turno_entrada} - ${newSigla.turno_salida}`
        : "";
    await auditService.logAction(
      AUDIT_ACTIONS.CREAR,
      AUDIT_MODULES.TIPOS_TURNO,
      currentUser,
      `Creó la sigla: ${newSigla.sigla} - ${newSigla.nombre}${times}`,
      newSigla,
      newSigla._id.toString(),
    );
  }

  return newSigla;
}

async function updateTurnSigla(id: string, data: any, currentUser: any) {
  const existing = await TurnSigla.findOne({ _id: id, deleted_at: null });

  if (!existing) {
    throw new AppError(404, "Sigla no encontrada");
  }

  const updated = await TurnSigla.findOneAndUpdate(
    { _id: id, deleted_at: null },
    data,
    { new: true },
  );

  if (updated && currentUser) {
    const diff = auditService.generateDiff(
      (existing as any).toObject(),
      updated.toObject(),
      "TurnSigla",
    );

    if (diff) {
      const description = `Modificó la sigla: ${updated.sigla}. Cambios: [${diff}]`;

      await auditService.logAction(
        AUDIT_ACTIONS.MODIFICAR,
        AUDIT_MODULES.TIPOS_TURNO,
        currentUser,
        description,
        { old: existing, new: data, diff },
        updated._id.toString(),
      );
    }
  }

  try {
    await delPattern("kpi:service:*");
  } catch (e: any) {
    logger.warn(`[TurnSiglaService] Error invalidando caché KPI: ${e?.message || e}`);
  }

  return updated;
}

async function deleteTurnSigla(id: string, currentUser: any) {
  const deleted = await TurnSigla.findOneAndUpdate(
    { _id: id, deleted_at: null },
    { activo: false, deleted_at: new Date() },
    { new: true },
  );

  if (!deleted) {
    throw new AppError(404, "Sigla no encontrada");
  }

  if (currentUser) {
    await auditService.logAction(
      AUDIT_ACTIONS.ELIMINAR,
      AUDIT_MODULES.TIPOS_TURNO,
      currentUser,
      `Se eliminó la sigla: ${deleted.sigla} - ${deleted.nombre}`,
      null,
      deleted._id.toString(),
    );
  }

  try {
    await delPattern("kpi:service:*");
  } catch (e: any) {
    logger.warn(`[TurnSiglaService] Error invalidando caché KPI: ${e?.message || e}`);
  }

  return deleted;
}

export default {
  getTurnSiglas,
  createTurnSigla,
  updateTurnSigla,
  deleteTurnSigla,
};
