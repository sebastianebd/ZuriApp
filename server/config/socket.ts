import { Server, Socket } from "socket.io";
import { Server as HttpServer, IncomingMessage } from "http";
import jwt from "jsonwebtoken";
import logger from "./logger.config";
import redis from "./redis.config"; // Cliente Redis compartido
import Account from "../models/account.model";
import Staff from "../models/staff.model";
import Service from "../models/service.model";
import env from "./env.config";
import { PORTAL_JWT_SECRET } from "../services/pwa-auth.service";

interface SocketRoleContext {
  hasSystemAccess?: boolean;
  level?: number;
  code?: string;
}

interface SocketStaffContext {
  _id?: { toString(): string } | string;
  firstName?: string;
  lastName?: string;
  contractType?: string;
  isActive?: boolean;
  isDeleted?: boolean;
  roleId?: SocketRoleContext | string | null;
}

interface SocketAccountContext {
  id: string;
  rut: string;
  name: string;
  level?: number;
}

interface AuthenticatedSocketRequest extends IncomingMessage {
  account?: SocketAccountContext;
  staff?: SocketStaffContext;
  isPortalUser?: boolean;
}

interface PopulatableStaffQuery {
  populate?: (path: string) => Promise<SocketStaffContext | null>;
}

interface LeanableServiceQuery {
  lean?: () => Promise<Array<{ _id: { toString(): string } | string }>>;
}

let ioInstance: Server | undefined;

function parseCookies(cookieHeader?: string): Record<string, string> {
  const list: Record<string, string> = {};
  if (!cookieHeader) return list;
  cookieHeader.split(";").forEach((cookie) => {
    const parts = cookie.split("=");
    const name = parts[0]?.trim();
    if (name) {
      list[name] = parts.slice(1).join("=").trim();
    }
  });
  return list;
}

function getPopulatedRole(
  role: SocketStaffContext["roleId"],
): SocketRoleContext | null {
  if (!role || typeof role !== "object") return null;
  return role;
}

/**
 * Middleware de Autenticación Híbrida para Socket.IO.
 * Soporta credenciales de:
 * 1. Cuentas de Escritorio / Jefatura (JWT firmado con ACCESS_TOKEN_SECRET en auth.token o Authorization header).
 * 2. Funcionarios PWA / Honorarios (JWT firmado con PORTAL_JWT_SECRET en cookie zuriapp_pwa_session o auth.pwaToken).
 */
export const socketAuthMiddleware = async (
  socket: Socket,
  next: (err?: Error) => void,
) => {
  try {
    const auth = (socket.handshake.auth || {}) as {
      token?: string;
      pwaToken?: string;
    };
    const headers = socket.handshake.headers || {};
    const cookies = parseCookies(headers.cookie);

    const bearerToken =
      auth.token ||
      (headers.authorization?.startsWith("Bearer ")
        ? headers.authorization.split(" ")[1]
        : undefined);

    let pwaToken = auth.pwaToken || cookies.zuriapp_pwa_session;

    const req = socket.request as AuthenticatedSocketRequest;

    // Intento 1: Validar como Account (Sistema Web Desktop)
    if (bearerToken) {
      let decodedDesktop: jwt.JwtPayload | null = null;
      try {
        const verified = jwt.verify(bearerToken, env.ACCESS_TOKEN_SECRET);
        if (typeof verified === "object" && verified !== null) {
          decodedDesktop = verified as jwt.JwtPayload;
        }
      } catch {
        // Si no validó como desktop token, intentamos si era un token de portal
        if (!pwaToken) {
          pwaToken = bearerToken;
        }
      }

      if (decodedDesktop?.id) {
        const account = await Account.findById(decodedDesktop.id);
        if (!account || !account.isActive || !account.staffId) {
          return next(new Error("401: Cuenta inactiva o sin acceso al sistema"));
        }

        const staffQuery = Staff.findById(account.staffId) as unknown as
          | (PopulatableStaffQuery & PromiseLike<SocketStaffContext | null>)
          | null;

        const staff =
          staffQuery && typeof staffQuery.populate === "function"
            ? await staffQuery.populate("roleId")
            : await staffQuery;

        const role = getPopulatedRole(staff?.roleId);

        if (
          !staff ||
          staff.isDeleted ||
          !staff.isActive ||
          role?.hasSystemAccess !== true
        ) {
          return next(new Error("401: Cuenta inactiva o sin acceso al sistema"));
        }

        const staffName =
          `${staff.firstName || ""} ${staff.lastName || ""}`.trim() ||
          account.rut;

        req.account = {
          id: account._id.toString(),
          rut: account.rut,
          name: staffName,
        };
        req.staff = staff;
        req.isPortalUser = false;
        return next();
      }
    }

    // Intento 2: Validar como Funcionario PWA (Cookie zuriapp_pwa_session o pwaToken)
    if (pwaToken) {
      try {
        const decoded = jwt.verify(
          pwaToken,
          env.JWT_PORTAL_SECRET || PORTAL_JWT_SECRET,
        ) as jwt.JwtPayload;

        if (decoded?.staffId) {
          const staff = (await Staff.findById(
            decoded.staffId,
          )) as unknown as SocketStaffContext | null;
          if (staff && staff.isActive && !staff.isDeleted) {
            req.staff = staff;
            req.isPortalUser = true;
            return next();
          }
        }
      } catch (pwaErr) {
        logger.warn(`[SocketAuth] Falló validación de token PWA: ${pwaErr}`);
      }
    }

    logger.warn(
      `[SocketAuth] Rechazada conexión socket ${socket.id}: No autenticado`,
    );
    return next(
      new Error("401: Acceso no autorizado: se requiere token o sesión válida"),
    );
  } catch (error: unknown) {
    logger.error(`[SocketAuth] Error inesperado en handshake: ${error}`);
    return next(new Error("500: Error interno de autenticación"));
  }
};

// Inicialización de WebSockets
// Configura Socket.IO asociado al servidor HTTP existente, compartiendo el mismo puerto.
const init = (httpServer: HttpServer, clientUrl: string | string[]): Server => {
  if (ioInstance) {
    return ioInstance;
  }

  ioInstance = new Server(httpServer, {
    cors: {
      origin: clientUrl,
      methods: ["GET", "POST"],
      credentials: true, // Necesario para cookies de sesión
    },
  });

  // Autenticación obligatoria (Desktop y PWA)
  ioInstance.use(socketAuthMiddleware);

  ioInstance.on("connection", async (socket: Socket) => {
    logger.debug(`🟢 Cliente conectado: ${socket.id}`);

    const req = socket.request as AuthenticatedSocketRequest;
    const isPortalUser = req.isPortalUser === true;
    const accountId = !isPortalUser ? req.account?.id : undefined;
    const staff = req.staff;
    const staffId = staff?._id?.toString();

    // Todo socket autenticado con staff._id se une a su sala personal
    if (staffId) {
      socket.join(`staff:${staffId}`);
      logger.debug(`📡 Socket ${socket.id} unido a sala personal staff:${staffId}`);
    }

    const role = getPopulatedRole(staff?.roleId);
    const isAdmin =
      !isPortalUser &&
      Boolean(accountId) &&
      (role?.level === 100 ||
        role?.code === "ADMIN" ||
        role?.code === "SYS_ADMIN" ||
        req.account?.level === 100);

    const allowedServiceIds = new Set<string>();

    if (isPortalUser) {
      // Usuarios PWA NUNCA ingresan a desktop:all, hospital:all ni service:{id}
      if (staff?.contractType === "HONORARIO") {
        socket.join("honorario:offers");
        logger.debug(`📡 Socket PWA ${socket.id} unido a sala honorario:offers`);
      }
    } else if (accountId) {
      socket.join("desktop:all");
      logger.debug(`📡 Socket Desktop ${socket.id} unido a sala desktop:all`);

      if (isAdmin) {
        socket.join("hospital:all");
        logger.debug(`📡 Socket ${socket.id} (Admin) unido a sala hospital:all`);
      }

      // Auto-unir a salas de servicios donde ejerce jefatura (Jefe, Supervisor, Coordinador, Jefe de Turno)
      if (staff?._id) {
        try {
          const serviceQuery = Service.find({
            $or: [
              { jefe_servicio: staff._id },
              { supervisor: staff._id },
              { coordinadores: staff._id },
              { jefes_turno: staff._id },
            ],
            deleted_at: null,
            activo: true,
          }).select("_id") as unknown as
            | (LeanableServiceQuery &
                PromiseLike<Array<{ _id: { toString(): string } | string }>>)
            | null;

          const assignedServices =
            serviceQuery && typeof serviceQuery.lean === "function"
              ? await serviceQuery.lean()
              : await serviceQuery;

          if (Array.isArray(assignedServices)) {
            assignedServices.forEach((s) => {
              const sId = s._id.toString();
              allowedServiceIds.add(sId);
              socket.join(`service:${sId}`);
              logger.debug(
                `📡 Socket ${socket.id} auto-unido a sala de jefatura service:${sId}`,
              );
            });
          }
        } catch (err) {
          logger.warn(
            `[Socket] Error auto-uniendo a servicios de jefatura: ${err}`,
          );
        }
      }

      const metadata = {
        socket_id: socket.id,
        ip: socket.handshake.address,
        device: socket.handshake.headers["user-agent"] || "Unknown",
        connected_at: new Date().toISOString(),
      };

      try {
        // Registro de Sesión Activa (Single Session Enforcement)
        await redis.set(
          `active_session:${accountId}`,
          JSON.stringify(metadata),
          "EX",
          86400,
        );
        logger.debug(`🔐 Sesión registrada en Redis para account: ${accountId}`);
      } catch (err) {
        logger.error(`❌ Error guardando sesión en Redis: ${err}`);
      }
    }

    socket.on("join:service", (srvId: string) => {
      if (!srvId) return;
      const cleanSrvId = String(srvId).trim();
      if (isPortalUser) {
        logger.warn(
          `[Socket] Intento bloqueado de socket PWA ${socket.id} para unirse a sala service:${cleanSrvId}`,
        );
        return;
      }
      if (!isAdmin && !allowedServiceIds.has(cleanSrvId)) {
        logger.warn(
          `[Socket] Acceso denegado a sala service:${cleanSrvId} para socket ${socket.id}`,
        );
        return;
      }
      socket.join(`service:${cleanSrvId}`);
      logger.debug(`📡 Socket ${socket.id} unido a sala service:${cleanSrvId}`);
    });

    socket.on("leave:service", (srvId: string) => {
      if (!isPortalUser && srvId) {
        const cleanSrvId = String(srvId).trim();
        socket.leave(`service:${cleanSrvId}`);
        logger.debug(`📡 Socket ${socket.id} salió de sala service:${cleanSrvId}`);
      }
    });

    socket.on("disconnect", async () => {
      logger.debug(`🔴 Cliente desconectado: ${socket.id}`);
      if (accountId) {
        try {
          const storedSession = await redis.get(`active_session:${accountId}`);
          if (storedSession) {
            const sessionData = JSON.parse(storedSession) as {
              socket_id?: string;
            };
            if (sessionData.socket_id === socket.id) {
              await redis.del(`active_session:${accountId}`);
              logger.debug(
                `🔓 Sesión eliminada de Redis para account: ${accountId}`,
              );
            }
          }
        } catch (err) {
          logger.error(`❌ Error eliminando sesión de Redis: ${err}`);
        }
      }
    });
  });

  return ioInstance;
};

// Singleton Accessor
const getIO = (): Server => {
  if (!ioInstance) {
    throw new Error("Socket.io no está inicializado. Llama a init() primero.");
  }
  return ioInstance;
};

export default { init, getIO };
