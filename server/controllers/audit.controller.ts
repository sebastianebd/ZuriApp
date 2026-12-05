import { Request, Response } from "express";
import auditService from "../services/audit.service";
import logger from "../config/logger.config";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";
import type { GetAuditLogsQuery } from "../schemas/audit.schema";

async function getAuditLogs(req: Request, res: Response) {
  try {
    const {
      page = 1,
      limit = 10,
      module,
      action,
      startDate,
      endDate,
      userId,
    } = req.query as unknown as GetAuditLogsQuery;

    const filters = {
      module: module || undefined,
      action: action || undefined,
      accountId: userId || undefined, // La query espera accountId, aunque el req diga userId
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    };

    const response = await auditService.getLogs(
      filters,
      Number(page),
      Number(limit),
    );

    res.json(response);
  } catch (error: unknown) {
    const errMessage =
      error instanceof Error
        ? error.message
        : "Error al obtener logs de auditoría";
    const errWithStatus = error as { statusCode?: number; status?: number };
    logger.error(`Error en getAuditLogs: ${errMessage}`);
    const statusCode =
      errWithStatus?.statusCode || errWithStatus?.status || 500;
    res.status(statusCode).json({
      success: false,
      message: errMessage || "Error al obtener logs de auditoría",
    });
  }
}

function getAuditOptions(_req: Request, res: Response) {
  res.json({
    modules: Object.values(AUDIT_MODULES),
    actions: Object.values(AUDIT_ACTIONS),
  });
}

export default {
  getAuditLogs,
  getAuditOptions,
};
