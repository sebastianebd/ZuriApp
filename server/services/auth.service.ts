import bcrypt from "bcrypt";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import Account, { IAccount } from "../models/account.model";
import Staff from "../models/staff.model";
import { AppError } from "../errors/app-error";
import socketService from "./socket.service";
import redis from "../config/redis.config";
import LoginHistory from "../models/login-history.model";
import logger from "../config/logger.config";
import env from "../config/env.config";
import { maskRut } from "../utils/mask.util";

export class AuthError extends Error {
  status: number;
  constructor(message: string = "Rut o contraseña incorrecta") {
    super(message);
    this.name = "AuthError";
    this.status = 401;
  }
}

export class ValidationError extends Error {
  status: number;
  constructor(message: string = "Campos inválidos") {
    super(message);
    this.name = "ValidationError";
    this.status = 422;
  }
}

const generateAccessToken = (accountId: string) => {
  return jwt.sign({ id: accountId }, env.ACCESS_TOKEN_SECRET, {
    expiresIn: "1800s",
  });
};

const generateRefreshToken = (accountId: string) => {
  return jwt.sign({ id: accountId }, env.REFRESH_TOKEN_SECRET, {
    expiresIn: "1d",
  });
};

async function login({
  rut,
  password,
  ip,
  userAgent,
}: {
  rut?: string;
  password?: string;
  ip?: string;
  userAgent?: string;
}) {
  if (!rut || !password) {
    throw new ValidationError("Campos de autenticación requeridos.");
  }

  const account = await Account.findOne({ rut }).select("+password").exec();

  const safeRut = env.isLocal ? rut : maskRut(rut);

  if (!account) {
    logger.warn(`[Login Failed] User not found for rut: ${safeRut}`);
    throw new AuthError("Rut o contraseña incorrecta.");
  }

  if (account.isActive !== true) {
    logger.warn(`[Login Failed] Inactive account for rut: ${safeRut}`);
    throw new AuthError("Cuenta de usuario inactiva o eliminada.");
  }

  if (!account.password) {
    logger.warn(`[Login Failed] Account pending onboarding for rut: ${safeRut}`);
    throw new AuthError("Cuenta de usuario inactiva o eliminada.");
  }

  const match = await bcrypt.compare(password, account.password);
  if (!match) {
    await LoginHistory.create({
      accountId: account._id,
      ip: ip || "Unknown",
      userAgent: userAgent || "Unknown",
      status: "FAILED",
    });
    logger.warn(`[Login Failed] Password mismatch for rut: ${safeRut}`);
    throw new AuthError("Rut o contraseña incorrecta.");
  }

  // Resolución de Staff y validación de estado y acceso al sistema
  const staff = await Staff.findById(account.staffId)
    .populate(["roleId", "positionId"])
    .exec();

  if (!staff || staff.isDeleted || staff.isActive === false) {
    throw new AuthError("Cuenta de usuario inactiva o eliminada.");
  }

  const staffObj = staff.toObject();
  const roleDoc = staffObj.roleId as unknown as {
    code?: string;
    level?: number;
    permissions?: string[];
    hasSystemAccess?: boolean;
  } | null;

  if (!roleDoc || roleDoc.hasSystemAccess !== true) {
    throw new AppError(403, "Su rol actual no tiene acceso al sistema");
  }

  // --- SINGLE SESSION ENFORCEMENT ---
  if (!env.DISABLE_CONCURRENT_SESSION) {
    const sessionKey = `active_session:${account._id.toString()}`;
    const activeSession = await redis.get(sessionKey);

    if (activeSession) {
      const sessionData = JSON.parse(activeSession) as {
        socket_id?: string;
        device?: string;
      };
      const safeAccountRut = env.isLocal ? account.rut : maskRut(account.rut);
      if (
        sessionData.socket_id &&
        socketService.isSocketConnected(sessionData.socket_id)
      ) {
        logger.warn(
          `[Security] Login bloqueado para rut ${safeAccountRut}. Ya tiene sesión activa en ${sessionData.device}`,
        );
        throw new AppError(409, "Cuenta conectada");
      } else {
        logger.info(`Limpiando sesión stale para rut ${safeAccountRut}`);
        await redis.del(sessionKey);
      }
    }
  }
  // -----------------------------

  // Audit Log Success
  await LoginHistory.create({
    accountId: account._id,
    ip: ip || "Unknown",
    userAgent: userAgent || "Unknown",
    status: "SUCCESS",
  });

  const accessToken = generateAccessToken(account._id.toString());
  const refreshToken = generateRefreshToken(account._id.toString());

  const hashedRefreshToken = await bcrypt.hash(refreshToken, 10);

  account.refresh_token = hashedRefreshToken;
  await account.save();

  const { roleId: _roleId, ...restStaff } = staffObj;

  const staffPayload = {
    ...restStaff,
    role: {
      code: roleDoc.code,
      level: roleDoc.level || 0,
      permissions: roleDoc.permissions || [],
      hasSystemAccess: roleDoc.hasSystemAccess || false,
    },
  };

  return {
    accessToken,
    refreshToken,
    account: { id: account._id, name: account.rut },
    staff: staffPayload,
  };
}

async function getLoginHistory(accountId: string) {
  return await LoginHistory.find({ accountId })
    .sort({ timestamp: -1 })
    .limit(20)
    .exec();
}

async function logout(refreshToken: string) {
  if (!refreshToken) return;

  let decoded: jwt.JwtPayload;
  try {
    decoded = jwt.verify(refreshToken, env.REFRESH_TOKEN_SECRET, {
      ignoreExpiration: true,
    }) as jwt.JwtPayload;
  } catch {
    return;
  }

  const accountId = decoded?.id as string | undefined;
  if (!accountId) return;

  const account = await Account.findById(accountId)
    .select("+refresh_token")
    .exec();
  if (!account || !account.refresh_token) return;

  const match = await bcrypt.compare(refreshToken, account.refresh_token);

  if (!match) return;

  account.refresh_token = undefined;
  await account.save();
}

async function refresh(refreshToken: string) {
  if (!refreshToken) {
    throw new AuthError("Token de actualización no encontrado.");
  }

  let decoded: jwt.JwtPayload;
  try {
    decoded = jwt.verify(
      refreshToken,
      env.REFRESH_TOKEN_SECRET,
    ) as jwt.JwtPayload;
  } catch {
    throw new AuthError("Token de actualización inválido o expirado.");
  }

  const accountId = decoded?.id as string | undefined;
  if (!accountId) {
    throw new AuthError("Token de actualización inválido.");
  }

  const account = await Account.findById(accountId)
    .select("+refresh_token")
    .exec();
  if (!account || !account.refresh_token) {
    throw new AuthError("Sesión no válida o usuario no encontrado.");
  }

  if (account.isActive !== true) {
    throw new AuthError("Cuenta de usuario inactiva o eliminada.");
  }

  const match = await bcrypt.compare(refreshToken, account.refresh_token);
  if (!match) {
    throw new AuthError(
      "Token de actualización no coincide. Re-autenticación requerida.",
    );
  }

  const staff = await Staff.findById(account.staffId)
    .populate("roleId")
    .exec();

  if (!staff || staff.isDeleted || staff.isActive === false) {
    throw new AuthError("Cuenta de usuario inactiva o eliminada.");
  }

  const roleDoc = staff.roleId as unknown as {
    hasSystemAccess?: boolean;
  } | null;

  if (!roleDoc || roleDoc.hasSystemAccess !== true) {
    throw new AppError(403, "Su rol actual no tiene acceso al sistema");
  }

  const accessToken = generateAccessToken(account._id.toString());

  return accessToken;
}

async function changePassword(
  accountId: string,
  current: string,
  newPass: string,
) {
  const account = await Account.findById(accountId).select("+password");
  if (!account) {
    throw new AuthError("Usuario no encontrado");
  }

  const match = await bcrypt.compare(current, account.password as string);
  if (!match) {
    throw new AuthError("La contraseña actual es incorrecta");
  }

  account.password = await bcrypt.hash(newPass, 10);

  await account.save();
}

/**
 * Genera un token de un solo uso (One-Time Link) para activación o reseteo de contraseña.
 * - rawToken: se envía en la URL del correo.
 * - hashedToken: solo este se guarda en la BD (protección ante brechas).
 */
export async function generateResetToken(
  accountId: string,
): Promise<{ rawToken: string }> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const hashedToken = crypto
    .createHash("sha256")
    .update(rawToken)
    .digest("hex");

  await Account.findByIdAndUpdate(accountId, {
    $set: {
      resetPasswordToken: hashedToken,
      resetPasswordExpire: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  return { rawToken };
}

/**
 * Valida un One-Time Link: hashea el token recibido de la URL y lo busca en la BD.
 */
export async function validateResetToken(rawToken: string): Promise<IAccount> {
  const hashedToken = crypto
    .createHash("sha256")
    .update(rawToken)
    .digest("hex");

  const account = await Account.findOne({
    resetPasswordToken: hashedToken,
    resetPasswordExpire: { $gt: new Date() },
  });

  if (!account) {
    throw new AppError(
      400,
      "El enlace de restablecimiento es inválido o ha expirado",
    );
  }

  return account;
}

/**
 * Consume un One-Time Link de forma atómica (previene race conditions / reuso concurrente).
 * Hashea la nueva contraseña con bcrypt antes de actualizar, ya que findOneAndUpdate no ejecuta hooks pre-save.
 */
export async function resetPassword(
  rawToken: string,
  newPassword: string,
): Promise<void> {
  const hashedToken = crypto
    .createHash("sha256")
    .update(rawToken)
    .digest("hex");
  const hashedPassword = await bcrypt.hash(newPassword, 10);

  const updatedAccount = await Account.findOneAndUpdate(
    {
      resetPasswordToken: hashedToken,
      resetPasswordExpire: { $gt: new Date() },
    },
    {
      $set: {
        password: hashedPassword,
        isActive: true,
      },
      $unset: {
        resetPasswordToken: 1,
        resetPasswordExpire: 1,
      },
    },
    { new: true },
  );

  if (!updatedAccount) {
    throw new AppError(
      400,
      "El enlace de restablecimiento es inválido o ha expirado",
    );
  }
}

export default {
  login,
  logout,
  refresh,
  changePassword,
  getLoginHistory,
  resetPassword,
};

