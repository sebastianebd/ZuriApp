import mongoose from "mongoose";
import Account, { IAccount } from "../models/account.model";
import Staff from "../models/staff.model";
import { emailQueue } from "../queues/email.queue";
import crypto from "crypto";
import auditService from "./audit.service";
import socketService from "./socket.service";
import env from "../config/env.config";
import { AppError } from "../errors/app-error";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";

export interface OtlEmailPayload {
  to: string;
  subject: string;
  template: string;
  context: {
    name: string;
    token: string;
    resetLink: string;
    rut: string;
  };
}

export interface CreateAccountForStaffResult {
  account: IAccount;
  otlEmailPayload: OtlEmailPayload | null;
}

/**
 * Creates an account for a given staff member.
 * Must be executed within a mongoose session.
 * Does NOT perform external I/O (emailQueue.add); returns otlEmailPayload for post-commit enqueuing.
 */
async function createAccountForStaff(
  staff: {
    _id?: mongoose.Types.ObjectId | string | unknown;
    rut: string;
    email?: string;
    firstName: string;
  },
  session: mongoose.ClientSession,
): Promise<CreateAccountForStaffResult> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");

  const [account] = await Account.create(
    [
      {
        staffId: staff._id,
        rut: staff.rut,
        isActive: false, // Pendiente OTL
        resetPasswordToken: hashedToken,
        resetPasswordExpire: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    ],
    { session },
  );

  let otlEmailPayload: OtlEmailPayload | null = null;
  if (staff.email) {
    const resetLink = `${env.CLIENT_URL}/setup-password?token=${rawToken}`;
    otlEmailPayload = {
      to: staff.email,
      subject: "Tus credenciales de acceso",
      template: "otl-welcome",
      context: {
        name: staff.firstName,
        token: rawToken,
        resetLink,
        rut: staff.rut,
      },
    };
  }

  return { account, otlEmailPayload };
}

/**
 * Hard deletes an account for a staff member.
 * Must be executed within a mongoose session.
 */
async function revokeAccount(
  staffId: string | mongoose.Types.ObjectId,
  session: mongoose.ClientSession,
) {
  await Account.deleteOne({ staffId }).session(session);
}

/**
 * Toggles the active status of an account.
 * Includes IDOR protection based on role levels and returns a sanitized object without password.
 */
async function toggleAccountStatus(
  staffId: string,
  isActive: boolean,
  reqStaffRoleLevel: number,
  reqAccount: { id: string; name: string },
) {
  const staff = await Staff.findOne({ _id: staffId, isDeleted: false }).populate("roleId");
  if (!staff) throw new AppError(404, "Personal no encontrado");

  const targetRole = staff.roleId as unknown as { level: number } | null;
  if (!targetRole) throw new AppError(400, "El personal no tiene rol asignado");

  if (reqStaffRoleLevel <= targetRole.level) {
    throw new AppError(
      403,
      "No tienes permisos para modificar el estado de la cuenta de un usuario con jerarquía igual o superior",
    );
  }

  const account = await Account.findOne({ staffId }).select("+password");
  if (!account) throw new AppError(404, "La cuenta no existe");

  if (isActive && !account.password) {
    throw new AppError(
      400,
      "No se puede habilitar una cuenta que aún no ha completado el Onboarding (no tiene contraseña)",
    );
  }

  const oldData = { isActive: account.isActive };
  const newData = { isActive };

  account.isActive = isActive;
  await account.save();

  if (!isActive) {
    socketService.emitAccountSuspended(staffId);
  }

  const diff = auditService.generateDiff(oldData, newData, "Account");
  if (diff) {
    await auditService.logAction(
      AUDIT_ACTIONS.MODIFICAR,
      AUDIT_MODULES.FUNCIONARIOS,
      reqAccount,
      `Estado de cuenta de ${staff.firstName} ${staff.lastName} modificado`,
      diff,
      account._id.toString(),
    );
  }

  const accountObj =
    typeof account.toObject === "function"
      ? (account.toObject() as Record<string, unknown>)
      : ({ ...account } as Record<string, unknown>);
  const {
    password: _password,
    refresh_token: _refreshToken,
    resetPasswordToken: _resetToken,
    resetPasswordExpire: _resetExpire,
    ...sanitizedAccount
  } = accountObj;

  return sanitizedAccount;
}

async function sendResetLink(
  staffId: string,
  reqStaffRoleLevel: number,
  reqAccount: { id: string; name: string },
): Promise<void> {
  const staff = await Staff.findOne({ _id: staffId, isDeleted: false }).populate("roleId");
  if (!staff) throw new AppError(404, "Personal no encontrado");

  const role = staff.roleId as unknown as {
    level: number;
    hasSystemAccess?: boolean;
  } | null;
  if (!role || !role.hasSystemAccess) {
    throw new AppError(400, "Este personal no tiene acceso al sistema");
  }

  if (reqStaffRoleLevel <= role.level) {
    throw new AppError(
      403,
      "No tienes permisos para resetear la contraseña de un usuario con jerarquía igual o superior",
    );
  }

  const account = await Account.findOne({ staffId: staff._id });
  if (!account) {
    throw new AppError(404, "La cuenta no existe");
  }

  const { generateResetToken } = await import("./auth.service");
  const { rawToken } = await generateResetToken(account._id.toString());
  const resetLink = `${env.CLIENT_URL}/setup-password?token=${rawToken}`;

  await emailQueue.add("send-welcome-email", {
    to: staff.email,
    nombre: `${staff.firstName} ${staff.lastName}`,
    rut: staff.rut,
    resetLink,
    isReset: true,
  });

  await auditService.logAction(
    AUDIT_ACTIONS.MODIFICAR,
    AUDIT_MODULES.FUNCIONARIOS,
    reqAccount,
    `Enlace de restablecimiento de contraseña enviado a ${staff.firstName} ${staff.lastName}`,
    "resetPasswordToken generado",
    staffId,
  );
}

async function getAccountStatus(staffId: string) {
  const account = await Account.findOne({ staffId }).select("+password");
  if (!account) {
    return { isActive: false, isPendingOnboarding: false, exists: false };
  }
  return {
    isActive: account.isActive,
    isPendingOnboarding: !account.password,
    exists: true,
  };
}

export default {
  createAccountForStaff,
  revokeAccount,
  toggleAccountStatus,
  sendResetLink,
  getAccountStatus,
};
