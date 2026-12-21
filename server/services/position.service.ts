import Position from "../models/position.model";
import auditService from "./audit.service";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";
import { AppError } from "../errors/app-error";
import { delPattern } from "../config/redis.config";
import logger from "../config/logger.config";

/**
 * Servicio para gestionar los Cargos del personal.
 */

async function getPositions() {
  return await Position.find({ deleted_at: null });
}

async function createPosition(payload: any, reqAccount: any) {
  const position = await Position.create(payload);

  await auditService.logAction(
    AUDIT_ACTIONS.CREAR,
    AUDIT_MODULES.ROLES,
    reqAccount,
    `Se creó el Cargo "${position.name}"`,
    null,
    position._id as string,
  );

  return position;
}

async function updatePosition(id: string, payload: any, reqAccount: any) {
  const position = await Position.findOne({ _id: id, deleted_at: null });
  if (!position) {
    throw new AppError(404, "Cargo no encontrado");
  }
  const oldData = position.toObject();
  Object.assign(position, payload);
  await position.save();

  const diff = auditService.generateDiff(oldData, position.toObject(), "Position");
  const descripcion = diff
    ? `Se actualizó el Cargo "${position.name}" (Cambios detectados)`
    : `Se actualizó el Cargo "${position.name}" (Sin cambios detectados)`;

  await auditService.logAction(
    AUDIT_ACTIONS.MODIFICAR,
    AUDIT_MODULES.ROLES,
    reqAccount,
    descripcion,
    diff,
    position._id as string,
  );

  try {
    await delPattern("kpi:service:*");
  } catch (e: any) {
    logger.warn(`[PositionService] Error invalidando caché KPI: ${e?.message || e}`);
  }

  return position;
}

async function deletePosition(id: string, reqAccount: any) {
  const position = await Position.findOne({ _id: id, deleted_at: null });
  if (!position) {
    throw new AppError(404, "Cargo no encontrado");
  }
  position.deleted_at = new Date();
  await position.save();

  await auditService.logAction(
    AUDIT_ACTIONS.ELIMINAR,
    AUDIT_MODULES.ROLES,
    reqAccount,
    `Se eliminó el Cargo "${position.name}"`,
    null,
    position._id as string,
  );

  try {
    await delPattern("kpi:service:*");
  } catch (e: any) {
    logger.warn(`[PositionService] Error invalidando caché KPI: ${e?.message || e}`);
  }

  return position;
}

export default {
  getPositions,
  createPosition,
  updatePosition,
  deletePosition,
};
