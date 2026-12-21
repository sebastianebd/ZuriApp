import socketConfig from "../config/socket";
import logger from "../config/logger.config";

export interface AuditUpdatePayload {
  action: string;
  module: string;
  account: string;
  description: string;
}

export interface PortalNotificationPayload {
  id: string;
  type: string;
  title: string;
  message: string;
  date: string;
}

/**
 * Servicio de Eventos en Tiempo Real (Socket.IO).
 * Abstrae la emisión de eventos hacia salas autorizadas para desacoplar
 * la lógica de negocio de la infraestructura de websockets y evitar broadcasts globales.
 */

const emitTurnUpdate = (staffId: string): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`staff:${staffId}`).to("desktop:all").emit("turn:update", { staffId });
    logger.info(`[SocketService] Emitido turn:update para staff ${staffId}`);
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir update: ${e}`);
  }
};

const emitHistoryUpdate = (action: string, id: string): void => {
  try {
    const io = socketConfig.getIO();
    io.to("desktop:all").emit("history:update", { action, id });
    logger.info(
      `[SocketService] Emitido history:update (${action}) para id ${id}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir history update: ${e}`);
  }
};

const emitDashboardInvalidated = (serviceId: string): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`service:${serviceId}`)
      .to("hospital:all")
      .emit("dashboard:invalidated", { serviceId });
    logger.info(
      `[SocketService] Emitido dashboard:invalidated para servicio ${serviceId}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir dashboard:invalidated: ${e}`);
  }
};

const emitAlertNew = (serviceId: string, alert: unknown): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`service:${serviceId}`).to("hospital:all").emit("alert:new", alert);
    const alertMeta =
      typeof alert === "object" && alert !== null
        ? (alert as { ruleId?: unknown; _id?: unknown })
        : undefined;
    const alertRef = String(alertMeta?.ruleId ?? alertMeta?._id ?? "unknown");
    logger.info(
      `[SocketService] Emitido alert:new para servicio ${serviceId}, regla ${alertRef}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir alert:new: ${e}`);
  }
};

const emitAlertAcknowledged = (serviceId: string, alertId: string): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`service:${serviceId}`)
      .to("hospital:all")
      .emit("alert:acknowledged", { alertId });
    logger.info(
      `[SocketService] Emitido alert:acknowledged para servicio ${serviceId}, alert ${alertId}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir alert:acknowledged: ${e}`);
  }
};

const emitAlertResolved = (serviceId: string, alertId: string): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`service:${serviceId}`)
      .to("hospital:all")
      .emit("alert:resolved", { alertId });
    logger.info(
      `[SocketService] Emitido alert:resolved para servicio ${serviceId}, alert ${alertId}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir alert:resolved: ${e}`);
  }
};

const emitOfferCreated = (
  serviceId: string,
  payload: Record<string, unknown>,
): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`service:${serviceId}`)
      .to("hospital:all")
      .to("honorario:offers")
      .emit("offer:created", payload);
    logger.info(
      `[SocketService] Emitido offer:created para servicio ${serviceId}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir offer:created: ${e}`);
  }
};

const emitOfferWithdrawnConflict = (
  serviceId: string,
  payload: Record<string, unknown>,
): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`service:${serviceId}`)
      .to("hospital:all")
      .emit("offer:applicant_withdrawn", payload);
    logger.info(
      `[SocketService] Emitido offer:applicant_withdrawn para servicio ${serviceId}`,
    );
  } catch (e) {
    logger.warn(
      `[SocketService] Fallo al emitir offer:applicant_withdrawn: ${e}`,
    );
  }
};

const emitOfferApplied = (
  serviceId: string,
  payload: Record<string, unknown>,
): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`service:${serviceId}`)
      .to("hospital:all")
      .emit("offer:applied", payload);
    logger.info(
      `[SocketService] Emitido offer:applied para servicio ${serviceId}, offer ${String(payload.offerId ?? "")}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir offer:applied: ${e}`);
  }
};

const emitOfferCancelled = (
  serviceId: string,
  payload: Record<string, unknown>,
): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`service:${serviceId}`)
      .to("hospital:all")
      .to("honorario:offers")
      .emit("offer:cancelled", payload);
    logger.info(
      `[SocketService] Emitido offer:cancelled para servicio ${serviceId}, offer ${String(payload.offerId ?? "")}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir offer:cancelled: ${e}`);
  }
};

const emitOfferAwarded = (
  staffId: string,
  payload: Record<string, unknown>,
): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`staff:${staffId}`).emit("offer:awarded", payload);
    logger.info(
      `[SocketService] Emitido offer:awarded para staff ${staffId}, offer ${String(payload.offerId ?? "")}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir offer:awarded: ${e}`);
  }
};

const emitPortalNotification = (
  staffId: string,
  payload: PortalNotificationPayload,
): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`staff:${staffId}`).emit("portal:notification", payload);
    logger.info(
      `[SocketService] Emitido portal:notification (${payload.type}) para staff ${staffId}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir portal:notification: ${e}`);
  }
};

const emitStaffUpdate = (
  action: "create" | "update" | "delete",
  staffId: string,
): void => {
  try {
    const io = socketConfig.getIO();
    io.to("desktop:all").emit("staff:update", { action, staffId });
    logger.info(
      `[SocketService] Emitido staff:update (${action}) para staff ${staffId}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir staff:update: ${e}`);
  }
};

const emitAuditUpdate = (payload: AuditUpdatePayload): void => {
  try {
    const io = socketConfig.getIO();
    io.to("desktop:all").emit("audit:update", payload);
    logger.info(
      `[SocketService] Emitido audit:update (${payload.action}) en módulo ${payload.module}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir audit:update: ${e}`);
  }
};

const emitAccountSuspended = (staffId: string): void => {
  try {
    const io = socketConfig.getIO();
    io.to(`staff:${staffId}`)
      .to("desktop:all")
      .emit("account:suspended", { staffId });
    logger.info(
      `[SocketService] Emitido account:suspended para staff ${staffId}`,
    );
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir account:suspended: ${e}`);
  }
};

const emitReplacementsUpdated = (payload?: Record<string, unknown>): void => {
  try {
    const io = socketConfig.getIO();
    io.to("desktop:all").emit("replacementsUpdated", payload ?? {});
    logger.info(`[SocketService] Emitido replacementsUpdated`);
  } catch (e) {
    logger.warn(`[SocketService] Fallo al emitir replacementsUpdated: ${e}`);
  }
};

const isSocketConnected = (socketId: string): boolean => {
  try {
    const io = socketConfig.getIO();
    return Boolean(io.sockets?.sockets?.has(socketId));
  } catch (e) {
    logger.warn(
      `[SocketService] Fallo al verificar conexión del socket ${socketId}: ${e}`,
    );
    return false;
  }
};

const disconnectAccountSocket = (socketId: string): void => {
  try {
    const io = socketConfig.getIO();
    const targetSocket = io.sockets?.sockets?.get(socketId);
    if (targetSocket) {
      targetSocket.disconnect(true);
      logger.info(
        `[SocketService] Socket desconectado forzosamente: ${socketId}`,
      );
    }
  } catch (e) {
    logger.warn(
      `[SocketService] Fallo al desconectar socket ${socketId}: ${e}`,
    );
  }
};

export default {
  emitTurnUpdate,
  emitHistoryUpdate,
  emitDashboardInvalidated,
  emitAlertNew,
  emitAlertAcknowledged,
  emitAlertResolved,
  emitOfferCreated,
  emitOfferApplied,
  emitOfferWithdrawnConflict,
  emitOfferCancelled,
  emitOfferAwarded,
  emitPortalNotification,
  emitStaffUpdate,
  emitAuditUpdate,
  emitAccountSuspended,
  emitReplacementsUpdated,
  isSocketConnected,
  disconnectAccountSocket,
};

