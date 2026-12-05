import Role, { IRole } from "../models/role.model";
import auditService from "./audit.service";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";
import { AppError } from "../errors/app-error";

/**
 * Crea un nuevo Rol validando las reglas de acceso al sistema y jerarquía RBAC.
 */
async function createRole(
  payload: Partial<IRole>,
  reqAccount: any,
  reqRoleLevel: number,
): Promise<IRole> {
  const targetLevel = payload.level ?? 0;
  if (reqRoleLevel <= targetLevel) {
    throw new AppError(
      403,
      "No tienes permisos para crear un rol con jerarquía igual o superior a la tuya",
    );
  }

  if (
    payload.hasSystemAccess === true &&
    (!payload.permissions || payload.permissions.length === 0)
  ) {
    throw new AppError(
      400,
      "Roles with system access must have at least 1 permission",
    );
  }

  const role = await Role.create(payload);

  await auditService.logAction(
    AUDIT_ACTIONS.CREAR,
    AUDIT_MODULES.ROLES,
    reqAccount,
    `Se creó el Rol "${role.name}"`,
    null,
    role._id as string,
  );

  return role;
}

/**
 * Actualiza un Rol existente, forzando la inmutabilidad de hasSystemAccess y jerarquía RBAC.
 */
async function updateRole(
  roleId: string,
  updatePayload: Partial<IRole>,
  reqAccount: any,
  reqRoleLevel: number,
): Promise<IRole | null> {
  const existingRole = await Role.findOne({ _id: roleId, deleted_at: null });

  if (!existingRole) {
    throw new AppError(404, "Role not found");
  }

  if (reqRoleLevel <= existingRole.level) {
    throw new AppError(
      403,
      "No tienes permisos para modificar un rol con jerarquía igual o superior a la tuya",
    );
  }

  if (
    updatePayload.level !== undefined &&
    reqRoleLevel <= updatePayload.level
  ) {
    throw new AppError(
      403,
      "No tienes permisos para asignar un nivel jerárquico igual o superior al tuyo",
    );
  }

  // Fuerza la inmutabilidad de hasSystemAccess
  if (
    updatePayload.hasSystemAccess !== undefined &&
    updatePayload.hasSystemAccess !== existingRole.hasSystemAccess
  ) {
    throw new AppError(
      400,
      "The field hasSystemAccess is immutable and cannot be changed after creation",
    );
  }

  const oldData = existingRole.toObject();
  Object.assign(existingRole, updatePayload);
  await existingRole.save();

  const diff = auditService.generateDiff(
    oldData,
    existingRole.toObject(),
    "Role",
  );
  const descripcion = diff
    ? `Se actualizó el Rol "${existingRole.name}" (Cambios detectados)`
    : `Se actualizó el Rol "${existingRole.name}" (Sin cambios detectados)`;

  await auditService.logAction(
    AUDIT_ACTIONS.MODIFICAR,
    AUDIT_MODULES.ROLES,
    reqAccount,
    descripcion,
    diff,
    existingRole._id as string,
  );

  return existingRole;
}

/**
 * Obtiene todos los roles activos (no eliminados)
 */
async function getRoles(): Promise<IRole[]> {
  return await Role.find({ deleted_at: null });
}

/**
 * Realiza un Soft Delete de un Rol respetando jerarquía RBAC
 */
async function deleteRole(
  roleId: string,
  reqAccount: any,
  reqRoleLevel: number,
): Promise<IRole | null> {
  const existingRole = await Role.findOne({ _id: roleId, deleted_at: null });

  if (!existingRole) {
    throw new AppError(404, "Role not found");
  }

  if (reqRoleLevel <= existingRole.level) {
    if (existingRole.level === 100 && reqRoleLevel === 100) {
      throw new AppError(
        400,
        "Cannot delete the main system role (Level 100)",
      );
    }
    throw new AppError(
      403,
      "No tienes permisos para eliminar un rol con jerarquía igual o superior a la tuya",
    );
  }

  existingRole.deleted_at = new Date();
  await existingRole.save();

  await auditService.logAction(
    AUDIT_ACTIONS.ELIMINAR,
    AUDIT_MODULES.ROLES,
    reqAccount,
    `Se eliminó el Rol "${existingRole.name}"`,
    null,
    existingRole._id as string,
  );

  return existingRole;
}

export default {
  createRole,
  updateRole,
  getRoles,
  deleteRole,
};
