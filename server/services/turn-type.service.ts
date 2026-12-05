import TurnType from "../models/turn-type.model";
import Counter from "../models/counter.model";
import auditService from "../services/audit.service";
import { AppError } from "../errors/app-error";
import { escapeRegex } from "../utils/regex";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";
import { delPattern } from "../config/redis.config";
import logger from "../config/logger.config";

/**
 * Servicio para gestionar los Tipos de Turno (Configuración de jornadas y secuencias).
 */

async function getTurnTypes(all: boolean) {
  const filter: any = all ? {} : { activo: true };
  filter.deleted_at = null;
  return await TurnType.find(filter).sort({ nombre: 1 });
}

async function createTurnType(validatedData: any, currentUser: any) {
  const existing = await TurnType.findOne({
    nombre: { $regex: new RegExp(`^${escapeRegex(validatedData.nombre)}$`, "i") },
    deleted_at: null,
  });

  if (existing) {
    throw new AppError(409, "El tipo de turno ya existe");
  }

  const words = validatedData.nombre.trim().split(/\s+/);
  let prefix = "";
  if (words.length === 1) {
    prefix = words[0].substring(0, 3).toUpperCase();
  } else {
    const first = words[0].substring(0, 1);
    const second = words[1].substring(0, 2);
    prefix = (first + second).toUpperCase();
  }

  const counter = await Counter.findByIdAndUpdate(
    { _id: "turn_type_code" },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  const sequence = counter.seq;
  const codigo = `${prefix}-${sequence.toString().padStart(3, "0")}`;

  const turnType = await TurnType.create({ ...validatedData, codigo });

  if (currentUser) {
    await auditService.logAction(
      AUDIT_ACTIONS.CREAR,
      AUDIT_MODULES.TIPOS_TURNO,
      currentUser,
      `Creó el tipo de turno: ${turnType.nombre} (${turnType.codigo})`,
      turnType,
      turnType._id.toString(),
    );
  }

  return turnType;
}

async function updateTurnType(id: string, validatedData: any, currentUser: any) {
  const existing = await TurnType.findOne({
    nombre: { $regex: new RegExp(`^${escapeRegex(validatedData.nombre)}$`, "i") },
    deleted_at: null,
    _id: { $ne: id },
  });

  if (existing) {
    throw new AppError(409, "Ya existe un tipo de turno con este nombre");
  }

  const oldTurnType = await TurnType.findOne({ _id: id, deleted_at: null });
  if (!oldTurnType) {
    throw new AppError(404, "Tipo de turno no encontrado");
  }

  const turnType = await TurnType.findOneAndUpdate(
    { _id: id, deleted_at: null },
    validatedData,
    { new: true },
  );

  if (turnType && currentUser) {
    const diff = auditService.generateDiff(
      oldTurnType.toObject(),
      turnType.toObject(),
      "TurnType",
    );

    if (diff) {
      const description = `Modificó el tipo de turno: ${turnType.nombre} (${turnType.codigo}). Cambios: [${diff}]`;

      await auditService.logAction(
        AUDIT_ACTIONS.MODIFICAR,
        AUDIT_MODULES.TIPOS_TURNO,
        currentUser,
        description,
        { old: oldTurnType, new: validatedData, diff },
        turnType._id.toString(),
      );
    }
  }

  try {
    await delPattern("kpi:service:*");
  } catch (e: any) {
    logger.warn(`[TurnTypeService] Error invalidando caché KPI: ${e?.message || e}`);
  }

  return turnType;
}

async function deleteTurnType(id: string, currentUser: any) {
  const turnType = await TurnType.findOneAndUpdate(
    { _id: id, deleted_at: null },
    { activo: false, deleted_at: new Date() },
    { new: true },
  );

  if (!turnType) {
    throw new AppError(404, "Tipo de turno no encontrado");
  }

  if (currentUser) {
    await auditService.logAction(
      AUDIT_ACTIONS.ELIMINAR,
      AUDIT_MODULES.TIPOS_TURNO,
      currentUser,
      `Se eliminó el turno: ${turnType.nombre} (${turnType.codigo})`,
      null,
      turnType._id.toString(),
    );
  }

  try {
    await delPattern("kpi:service:*");
  } catch (e: any) {
    logger.warn(`[TurnTypeService] Error invalidando caché KPI: ${e?.message || e}`);
  }

  return turnType;
}

export default {
  getTurnTypes,
  createTurnType,
  updateTurnType,
  deleteTurnType,
};
