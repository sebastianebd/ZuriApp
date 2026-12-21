import mongoose, { FilterQuery } from "mongoose";
import * as Sentry from "@sentry/node";
import Staff, { IStaff } from "../models/staff.model";
import Role from "../models/role.model";
import accountService, { OtlEmailPayload } from "./account.service";
import auditService from "./audit.service";
import redis, { get, set, del, delPattern } from "../config/redis.config";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";
import socketService from "./socket.service";
import { buildAccentInsensitiveRegex } from "../utils/formatters";
import { escapeRegex } from "../utils/regex";
import { emailQueue } from "../queues/email.queue";
import logger from "../config/logger.config";
import { AppError } from "../errors/app-error";

async function enqueueOtlEmailPostCommit(
  staffId: string,
  otlEmailPayload: OtlEmailPayload | null,
): Promise<void> {
  if (!otlEmailPayload) return;
  try {
    await emailQueue.add("sendOTL", otlEmailPayload);
  } catch (emailErr: unknown) {
    const message = emailErr instanceof Error ? emailErr.message : String(emailErr);
    logger.error(
      `[StaffService] Error al encolar correo OTL post-commit para staff ${staffId}: ${message}`,
    );
    Sentry.captureException(emailErr);
  }
}

/**
 * Incorpora un nuevo miembro del personal o restaura uno eliminado lógicamente (Verificación de Reingreso).
 * Transaccionalmente crea una Cuenta si su Rol le otorga acceso al sistema.
 */
async function onboardStaff(
  payload: Partial<IStaff>,
  reqRoleLevel: number,
  reqAccount: any,
) {
  const session = await mongoose.startSession();
  session.startTransaction();

  let staff: IStaff;
  let otlEmailPayload: OtlEmailPayload | null = null;

  try {
    if (!payload.rut) throw new AppError(400, "RUT is required");
    if (!payload.roleId) throw new AppError(400, "Role ID is required");

    // IDOR Check + soft-delete filter
    const role = await Role.findOne({
      _id: payload.roleId,
      deleted_at: null,
    }).session(session);
    if (!role) throw new AppError(404, "El rol especificado no existe");

    if (reqRoleLevel <= role.level) {
      throw new AppError(
        403,
        "No tienes permisos para crear o restaurar un usuario con jerarquía igual o superior a la tuya",
      );
    }

    // 1. Verificación de Reingreso (sin filtro isDeleted para permitir restauración)
    const existingStaff = await Staff.findOne({ rut: payload.rut }).session(session);

    if (existingStaff) {
      if (!existingStaff.isDeleted) {
        throw new AppError(409, "El RUT ya existe en los registros de personal activo");
      }
      // Restaurar staff
      Object.assign(existingStaff, payload);
      existingStaff.isDeleted = false;
      await existingStaff.save({ session });
      staff = existingStaff;
    } else {
      // Crear nuevo staff
      const [newStaff] = await Staff.create([payload], { session });
      staff = newStaff;
    }

    // 2. Verificación de Rol para acceso al sistema (sin I/O externo dentro de la transacción)
    if (role.hasSystemAccess) {
      const accountResult = await accountService.createAccountForStaff(staff, session);
      otlEmailPayload = accountResult.otlEmailPayload;
    }

    await session.commitTransaction();
  } catch (error) {
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
    throw error;
  } finally {
    session.endSession();
  }

  // Operaciones post-commit aisladas fuera del bloque de transacción
  const staffIdStr = staff._id.toString();
  await enqueueOtlEmailPostCommit(staffIdStr, otlEmailPayload);

  await auditService.logAction(
    AUDIT_ACTIONS.CREAR,
    AUDIT_MODULES.FUNCIONARIOS,
    reqAccount,
    `Se creó al usuario RUT ${payload.rut} ${payload.firstName} ${payload.lastName}`,
    payload,
    staffIdStr,
  );

  await delPattern("staff:*");
  socketService.emitStaffUpdate("create", staffIdStr);

  return staff;
}

/**
 * Actualiza la información de un miembro del personal y gestiona cambios de rol.
 * Si es promovido (de sin-acceso a con-acceso), crea una Cuenta.
 * Si es degradado (de con-acceso a sin-acceso), elimina permanentemente (hard-delete) la Cuenta.
 */
async function updateStaff(
  staffId: string,
  payload: Partial<IStaff>,
  reqRoleLevel: number,
  reqAccount: any,
) {
  const session = await mongoose.startSession();
  session.startTransaction();

  let staff: IStaff;
  let original: Record<string, unknown>;
  let otlEmailPayload: OtlEmailPayload | null = null;

  try {
    const foundStaff = await Staff.findOne({ _id: staffId, isDeleted: false })
      .session(session)
      .populate("roleId");
    if (!foundStaff) throw new AppError(404, "Staff no encontrado");

    const targetRole = foundStaff.roleId as unknown as {
      _id: mongoose.Types.ObjectId;
      level: number;
      hasSystemAccess: boolean;
    };
    if (reqRoleLevel <= targetRole.level) {
      throw new AppError(
        403,
        "No tienes permisos para modificar a un usuario con jerarquía igual o superior a la tuya",
      );
    }

    original = foundStaff.toObject() as Record<string, unknown>;

    // Verificar si el Rol está siendo cambiado
    if (
      payload.roleId &&
      payload.roleId.toString() !== targetRole._id.toString()
    ) {
      const oldRole = targetRole;
      const newRole = await Role.findOne({
        _id: payload.roleId,
        deleted_at: null,
      }).session(session);

      if (!newRole) throw new AppError(404, "Rol no encontrado");

      if (reqRoleLevel <= newRole.level) {
        throw new AppError(
          403,
          "No tienes permisos para asignar un rol con jerarquía igual o superior a la tuya",
        );
      }

      // Verificar Promoción
      if (!oldRole.hasSystemAccess && newRole.hasSystemAccess) {
        const mergedForAccount = {
          _id: foundStaff._id,
          rut: payload.rut ?? foundStaff.rut,
          email: payload.email ?? foundStaff.email,
          firstName: payload.firstName ?? foundStaff.firstName,
        };
        const accountResult = await accountService.createAccountForStaff(
          mergedForAccount,
          session,
        );
        otlEmailPayload = accountResult.otlEmailPayload;
      }

      // Verificar Degradación
      if (oldRole.hasSystemAccess && !newRole.hasSystemAccess) {
        await accountService.revokeAccount(foundStaff._id.toString(), session);
      }
    }

    // Actualizar el documento staff
    Object.assign(foundStaff, payload);
    await foundStaff.save({ session });
    staff = foundStaff;

    await session.commitTransaction();
  } catch (error) {
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
    throw error;
  } finally {
    session.endSession();
  }

  // Operaciones post-commit aisladas fuera del bloque de transacción
  const staffIdStr = staff._id.toString();
  await enqueueOtlEmailPostCommit(staffIdStr, otlEmailPayload);

  const diff = auditService.generateDiff(original, staff.toObject(), "Staff");
  const nombreUsuario = `${String(original.firstName ?? "")} ${String(original.lastName ?? "")}`;
  const descripcion = diff
    ? `Se modificó al usuario ${nombreUsuario} (Cambios detectados)`
    : `Se modificó al usuario ${nombreUsuario} (Sin cambios detectados)`;

  await auditService.logAction(
    AUDIT_ACTIONS.MODIFICAR,
    AUDIT_MODULES.FUNCIONARIOS,
    reqAccount,
    descripcion,
    diff,
    staffIdStr,
  );

  await delPattern("staff:*");
  socketService.emitStaffUpdate("update", staffIdStr);

  return staff;
}

/**
 * Desvincula a un miembro del personal.
 * Realiza un Soft Delete en Staff (isDeleted = true)
 * Realiza un Hard Delete en Account para revocar el acceso inmediatamente.
 */
async function deleteStaff(
  staffId: string,
  reqRoleLevel: number,
  reqAccount: any,
) {
  const session = await mongoose.startSession();
  session.startTransaction();

  let staff: IStaff;
  let original: Record<string, unknown>;

  try {
    const foundStaff = await Staff.findOne({ _id: staffId, isDeleted: false })
      .session(session)
      .populate("roleId");
    if (!foundStaff) throw new AppError(404, "Staff no encontrado");

    const targetRole = foundStaff.roleId as unknown as { level: number };
    if (reqRoleLevel <= targetRole.level) {
      throw new AppError(
        403,
        "No tienes permisos para eliminar a un usuario con jerarquía igual o superior a la tuya",
      );
    }

    // 1. Soft Delete Staff
    original = foundStaff.toObject() as Record<string, unknown>;
    foundStaff.isDeleted = true;
    foundStaff.isActive = false;
    await foundStaff.save({ session });

    // 2. Hard Delete Account
    await accountService.revokeAccount(foundStaff._id.toString(), session);
    staff = foundStaff;

    await session.commitTransaction();
  } catch (error) {
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
    throw error;
  } finally {
    session.endSession();
  }

  // Operaciones post-commit aisladas fuera del bloque de transacción
  const staffIdStr = staff._id.toString();
  await auditService.logAction(
    AUDIT_ACTIONS.ELIMINAR,
    AUDIT_MODULES.FUNCIONARIOS,
    reqAccount,
    `Se eliminó al usuario RUT ${String(original.rut ?? "")} ${String(original.firstName ?? "")} ${String(original.lastName ?? "")}`,
    null,
    staffIdStr,
  );

  await delPattern("staff:*");
  socketService.emitStaffUpdate("delete", staffIdStr);

  return staff;
}

async function getStaffById(staffId: string) {
  return await Staff.findOne({ _id: staffId, isDeleted: false })
    .populate("roleId")
    .populate("positionId")
    .lean();
}

async function getAllStaff(options: {
  search?: string;
  rut?: string;
  roleId?: string;
  positionId?: string;
  isActive?: boolean;
  page: number;
  limit: number;
  userRoleLevel?: number;
}) {
  const {
    search,
    rut,
    page,
    limit,
    roleId,
    positionId,
    isActive,
    userRoleLevel = 0,
  } = options;
  const cacheKey = `staff:p${page}:l${limit}:s${search || "none"}:rut${rut || "none"}:r${roleId || ""}:pos${positionId || ""}:act${isActive !== undefined ? isActive : ""}:lvl${userRoleLevel}`;

  const cachedData = await get(cacheKey);
  if (cachedData) return cachedData;
  const query: FilterQuery<IStaff> = { isDeleted: false };

  if (search && search.trim().length > 0) {
    const terms = search.trim().split(/\s+/);
    const andConditions = terms.map((term) => {
      let safeTerm = escapeRegex(term);
      safeTerm = buildAccentInsensitiveRegex(safeTerm);
      const regex = new RegExp("^" + safeTerm, "i");
      return {
        $or: [{ firstName: regex }, { lastName: regex }],
      };
    });

    if (andConditions.length > 0) {
      query.$and = andConditions;
    }
  }

  if (options.rut) {
    const rawRut = options.rut.replace(/[^0-9kK]/gi, "");
    let regexStr = rawRut;
    if (rawRut.length > 1) {
      regexStr = rawRut.slice(0, -1) + "-?" + rawRut.slice(-1);
    }
    query.rut = new RegExp("^" + regexStr, "i");
  }
  if (options.roleId) query.roleId = options.roleId;
  if (options.positionId) query.positionId = options.positionId;
  if (options.isActive !== undefined) query.isActive = options.isActive;

  const skip = (page - 1) * limit;

  const [staffList, total] = await Promise.all([
    Staff.find(query)
      .populate("roleId", "name level code")
      .populate("positionId", "name")
      .skip(skip)
      .limit(limit)
      .lean(),
    Staff.countDocuments(query),
  ]);

  const result = {
    staff: staffList,
    pagination: {
      currentPage: page,
      totalPages: Math.ceil(total / limit),
      totalItems: total,
      itemsPerPage: limit,
    },
  };

  await set(cacheKey, result, 60);
  return result;
}

const PORTAL_INVITE_COOLDOWN_SECONDS = 300;

/**
 * Envía invitación de acceso al Portal PWA (WhatsApp con link /portal/login sin JWT).
 * Valida existencia, estado activo, teléfono, jerarquía de rol y cooldown en Redis.
 */
async function sendPortalInvite(
  staffId: string,
  reqRoleLevel: number,
): Promise<void> {
  const targetStaff = await Staff.findOne({ _id: staffId, isDeleted: false })
    .populate("roleId", "level")
    .lean();

  if (!targetStaff) {
    throw new AppError(404, "Funcionario no encontrado");
  }

  const targetRole = targetStaff.roleId as unknown as { level?: number } | null;
  const targetLevel = targetRole?.level ?? 0;
  if (reqRoleLevel <= targetLevel) {
    throw new AppError(
      403,
      "No tienes permisos para enviar invitaciones a un usuario con jerarquía igual o superior a la tuya",
    );
  }

  if (!targetStaff.isActive) {
    throw new AppError(
      400,
      "No se puede enviar invitación a un funcionario inactivo",
    );
  }

  if (!targetStaff.phone || !targetStaff.phone.trim()) {
    throw new AppError(
      400,
      "El funcionario no tiene un número de teléfono registrado",
    );
  }

  const cooldownKey = `portal:invite:cooldown:${staffId}`;
  const acquired = await redis.set(
    cooldownKey,
    "1",
    "EX",
    PORTAL_INVITE_COOLDOWN_SECONDS,
    "NX",
  );

  if (acquired !== "OK") {
    throw new AppError(
      429,
      "Ya se envió una invitación recientemente. Espera unos minutos antes de reintentar.",
    );
  }

  const { default: notificationService } = await import("./notification.service");
  const sent = await notificationService.sendPortalMagicLink(staffId);
  if (!sent) {
    await del(cooldownKey).catch((err: unknown) => {
      logger.warn(
        `[StaffService] No se pudo limpiar cooldown ${cooldownKey}: ${err}`,
      );
    });
    throw new AppError(
      502,
      "No se pudo enviar la invitación PWA en este momento",
    );
  }
}

export default {
  onboardStaff,
  updateStaff,
  deleteStaff,
  getStaffById,
  getAllStaff,
  sendPortalInvite,
};
