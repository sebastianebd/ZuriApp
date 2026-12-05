import { Request, Response } from "express";
import authService from "../services/auth.service";
import logger from "../config/logger.config";
import { AuthRequest } from "../middleware/authentication.middleware";
import env from "../config/env.config";
import { maskRut } from "../utils/mask.util";

const getRefreshCookieOptions = () => ({
  httpOnly: true, // Prevención XSS: Cookie inaccesible desde JS del cliente
  sameSite: (env.isDeployed ? "none" : "lax") as "none" | "lax", // 'none' requerido para Cross-Site en Railway Stage y Prod
  secure: env.isDeployed, // Solo HTTPS en entornos desplegados
});

async function login(req: Request, res: Response) {
  try {
    // Captura de metadatos de conexión para auditoría de seguridad
    const ip =
      (req.headers["x-forwarded-for"] as string) ||
      req.socket.remoteAddress ||
      "Unknown";
    const userAgent = req.headers["user-agent"] || "Unknown";

    const { accessToken, refreshToken, account, staff } = await authService.login({
      ...req.body,
      ip,
      userAgent,
    });
    res
      .cookie("refresh_token", refreshToken, getRefreshCookieOptions())
      .json({ access_token: accessToken, account, staff });

    const safeLoginRut = env.isLocal ? account.name : maskRut(account.name);
    logger.info(
      `✅ Login exitoso: ${safeLoginRut} ${staff.firstName} ${staff.lastName}`,
    );
  } catch (error: any) {
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ message: error.message || "Error en login" });
  }
}

async function logout(req: AuthRequest, res: Response) {
  try {
    await authService.logout(req.cookies.refresh_token);
    // Limpieza de cookie segura con mismos atributos SameSite y Secure
    res.clearCookie("refresh_token", getRefreshCookieOptions());

    if (req.staff) {
      const safeLogoutRut = env.isLocal
        ? req.account?.name
        : maskRut(req.account?.name);
      logger.info(
        `👋 Logout realizado: User ${safeLogoutRut} ${req.staff.firstName} ${req.staff.lastName}`,
      );
    }
    res.sendStatus(204);
  } catch (error: any) {
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ message: error.message || "Error en logout" });
  }
}

async function refresh(req: Request, res: Response) {
  try {
    const token = await authService.refresh(req.cookies.refresh_token);
    res.json({ access_token: token });
  } catch (error: any) {
    const statusCode = error.statusCode || error.status || 401;
    res.status(statusCode).json({ message: error.message || "Error al refrescar token" });
  }
}

async function me(req: AuthRequest, res: Response) {
  if (!req.staff) {
    return res.status(401).json({ message: "Usuario no autenticado" });
  }

  // 1. Extraer objeto plano para evitar fuga de instancias Mongoose
  const staffObj = (req.staff as any).toObject();
  const roleDoc = staffObj.roleId as any;

  // 2. Extraer roleId para limpiar el payload
  const { roleId, ...restStaff } = staffObj;

  // 3. Construir DTO estricto para el Frontend
  const userPayload = {
    ...restStaff,
    role: {
      code: roleDoc?.code,
      level: roleDoc?.level || 0,
      permissions: roleDoc?.permissions || [],
      hasSystemAccess: roleDoc?.hasSystemAccess || false
    }
  };

  res.status(200).json(userPayload);
}

async function changePassword(req: AuthRequest, res: Response) {
  try {
    const { currentPassword, newPassword } = req.body;
    // authMiddleware garantiza req.staff y req.account, pero validamos defensivamente.
    if (!req.account) {
      return res.status(401).json({ message: "Usuario no autenticado" });
    }

    await authService.changePassword(req.account.id, currentPassword, newPassword);

    logger.info(
      `🔐 Contraseña cambiada exitosamente para usuario ${req.account.id}`,
    );
    res.status(200).json({ message: "Contraseña actualizada exitosamente" });
  } catch (error: any) {
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ message: error.message || "Error al cambiar contraseña" });
  }
}

async function getHistory(req: AuthRequest, res: Response) {
  try {
    if (!req.account) {
      return res.status(401).json({ message: "Usuario no autenticado" });
    }
    const history = await authService.getLoginHistory(req.account.id);
    res.status(200).json(history);
  } catch (error: any) {
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ message: error.message || "Error al obtener historial" });
  }
}

/**
 * POST /api/auth/reset-password
 * Permite al funcionario establecer una contraseña nueva a través del One-Time Link.
 * Delega el consumo atómico del token a authService.resetPassword.
 */
async function resetPassword(req: Request, res: Response) {
  try {
    const { token, password } = req.body;

    if (!password || password.length < 8) {
      return res.status(400).json({ message: "La contraseña debe tener al menos 8 caracteres" });
    }

    await authService.resetPassword(token, password);

    res.status(200).json({ message: "Contraseña restablecida exitosamente" });
  } catch (error: any) {
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ message: error.message || "Error al restablecer contraseña" });
  }
}

export default { login, logout, refresh, me, changePassword, getHistory, resetPassword };

