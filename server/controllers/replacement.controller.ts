import { Request, Response } from "express";
import * as Sentry from "@sentry/node";
import replacementService from "../services/replacement.service";
import genericNotificationService from "../services/notification.service";
import auditService from "../services/audit.service";
import { AuthRequest } from "../middleware/authentication.middleware";
import { checkPeriodLockRange } from "../middleware/period-lock.middleware";
import logger from "../config/logger.config";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";

function getErrorStatusAndMessage(error: unknown, fallbackMessage: string) {
  const err = error as { statusCode?: number; status?: number; message?: string };
  return {
    statusCode: err.statusCode || err.status || 400,
    message: err.message || fallbackMessage,
  };
}

async function registerReemplazo(req: AuthRequest, res: Response) {
  try {
    // Verificación de Período Cerrado en todo el rango
    const { fecha_inicio, fecha_termino, id_entrante } = req.body;
    if (fecha_inicio && id_entrante) {
      const allowed = await checkPeriodLockRange(
        req,
        res,
        fecha_inicio,
        fecha_termino || fecha_inicio,
        String(id_entrante),
      );
      if (!allowed) return;
    }

    const nuevoReemplazo = await replacementService.registrar(req.body);

    // Auditoría Transaccional: Creación
    await auditService.logAction(
      AUDIT_ACTIONS.CREAR,
      AUDIT_MODULES.REEMPLAZOS_ACTIVOS,
      req.account!,
      `Se creó un nuevo reemplazo ${nuevoReemplazo.id_negocio} para ${req.body.nombre_saliente} ${req.body.apellido_saliente}`,
      req.body,
      nuevoReemplazo._id as string,
    );

    // Auditoría de Efectos Colaterales (Turnos Implícitos)
    await auditService.logAction(
      AUDIT_ACTIONS.CREAR,
      AUDIT_MODULES.TURNOS_ACTUALES,
      req.account!,
      `Generación automática de turnos para ${req.body.nombre_entrante} ${req.body.apellido_entrante} (Reemplazo ${nuevoReemplazo.id_negocio})`,
      {
        start_date: req.body.fecha_inicio,
        end_date: req.body.fecha_termino,
        turn_type: req.body.tipo_turno
          ? req.body.tipo_turno
          : "Segun Reemplazo",
        replacement_id: nuevoReemplazo._id,
      },
      nuevoReemplazo._id as string,
    );

    // Notificación Asíncrona (WhatsApp) no bloqueante
    Promise.resolve(
      genericNotificationService.notifyReplacement(nuevoReemplazo),
    ).catch((err) => {
      logger.error("Error enviando notificación de reemplazo:", err);
      Sentry.captureException(err);
    });

    res.sendStatus(201);
  } catch (error: unknown) {
    const { statusCode, message } = getErrorStatusAndMessage(
      error,
      "Error al registrar reemplazo",
    );
    res.status(statusCode).json({ success: false, message });
  }
}

async function mostrarReemplazos(req: Request, res: Response) {
  try {
    const hasPaginationParams = req.query.page || req.query.limit;

    const page = parseInt(req.query.page as string, 10) || 1;
    const limit =
      parseInt(req.query.limit as string, 10) ||
      (hasPaginationParams ? 10 : 1000);
    const search = (req.query.search as string) || "";
    const servicio = (req.query.servicio as string) || "";
    const fechaInicio = req.query.fechaInicio as string;
    const fechaFin = req.query.fechaFin as string;
    const rutSaliente = req.query.rutSaliente as string;
    const rutEntrante = req.query.rutEntrante as string;
    const status = (req.query.status as string) || "";
    const motivo = (req.query.motivo as string) || "";

    const result = await replacementService.obtenerActivosPaginado({
      search,
      servicio,
      fechaInicio,
      fechaFin,
      rutSaliente,
      rutEntrante,
      status,
      motivo,
      page,
      limit,
    });

    res.json(result);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error al mostrar reemplazos",
    });
  }
}

async function obtenerReemplazosGrilla(req: Request, res: Response) {
  try {
    const servicio = (req.query.servicio as string) || "";
    const fechaInicio = req.query.fechaInicio as string;
    const fechaFin = req.query.fechaFin as string;

    const result = await replacementService.obtenerReemplazosGrilla({
      servicio,
      fechaInicio,
      fechaFin,
    });

    res.json(result);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error al obtener reemplazos para la grilla",
    });
  }
}

async function mostrarHistorial(_req: Request, res: Response) {
  try {
    const data = await replacementService.obtenerInactivosPaginados();
    res.json(data);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error al mostrar historial",
    });
  }
}

async function actualizarReemplazo(req: AuthRequest, res: Response) {
  try {
    const original: any = await replacementService.obtenerPorId(req.params.id);

    if (original) {
      const staffId = String(req.body.id_entrante || original.id_entrante || "");
      const origAllowed = await checkPeriodLockRange(
        req,
        res,
        original.fecha_inicio,
        original.fecha_termino || original.fecha_inicio,
        staffId,
      );
      if (!origAllowed) return;

      if (req.body.fecha_inicio || req.body.fecha_termino) {
        const newAllowed = await checkPeriodLockRange(
          req,
          res,
          req.body.fecha_inicio || original.fecha_inicio,
          req.body.fecha_termino || original.fecha_termino || original.fecha_inicio,
          staffId,
        );
        if (!newAllowed) return;
      }
    }

    const data = await replacementService.actualizar(req.params.id, req.body);

    const cleanBody = replacementService.getCleanBodyForDiff(req.body);
    const diff = auditService.generateDiff(original, cleanBody, "Replacement");
    const nombreReemplazo = original
      ? `${original.id_negocio} de ${original.nombre_saliente} ${original.apellido_saliente}`
      : `ID ${req.params.id}`;
    const descripcion = diff
      ? `Se modificó el reemplazo ${nombreReemplazo} (Cambios: ${diff})`
      : `Se modificó el reemplazo ${nombreReemplazo} (Sin cambios detectados)`;

    await auditService.logAction(
      AUDIT_ACTIONS.MODIFICAR,
      AUDIT_MODULES.REEMPLAZOS_ACTIVOS,
      req.account!,
      descripcion,
      req.body,
      req.params.id,
    );
    res.json(data);
  } catch (error: unknown) {
    const { statusCode, message } = getErrorStatusAndMessage(
      error,
      "Error al actualizar reemplazo",
    );
    res.status(statusCode).json({ success: false, message });
  }
}

async function finalizarReemplazo(req: AuthRequest, res: Response) {
  try {
    const original: any = await replacementService.obtenerPorId(req.params.id);
    const fechaTermino = req.body?.fecha_termino;

    if (original) {
      const staffId = String(original.id_entrante || "");
      const origAllowed = await checkPeriodLockRange(
        req,
        res,
        original.fecha_inicio,
        original.fecha_termino || original.fecha_inicio,
        staffId,
      );
      if (!origAllowed) return;

      if (fechaTermino) {
        const newAllowed = await checkPeriodLockRange(
          req,
          res,
          original.fecha_inicio,
          fechaTermino,
          staffId,
        );
        if (!newAllowed) return;
      }
    }

    const data = await replacementService.finalizarReemplazo(
      req.params.id,
      fechaTermino,
    );

    const nombreReemplazo = original
      ? `${original.id_negocio} para ${original.nombre_saliente} ${original.apellido_saliente}`
      : `ID ${req.params.id}`;

    await auditService.logAction(
      AUDIT_ACTIONS.FINALIZAR,
      AUDIT_MODULES.REEMPLAZOS_ACTIVOS,
      req.account!,
      `Se finalizó el reemplazo ${nombreReemplazo}`,
      null,
      req.params.id,
    );
    res.json(data);
  } catch (error: unknown) {
    const { statusCode, message } = getErrorStatusAndMessage(
      error,
      "Error al finalizar reemplazo",
    );
    res.status(statusCode).json({ success: false, message });
  }
}

async function anularReemplazo(req: AuthRequest, res: Response) {
  try {
    const original: any = await replacementService.obtenerPorId(req.params.id);

    if (original) {
      const allowed = await checkPeriodLockRange(
        req,
        res,
        original.fecha_inicio,
        original.fecha_termino || original.fecha_inicio,
        String(original.id_entrante || ""),
      );
      if (!allowed) return;
    }

    const data = await replacementService.anularReemplazo(req.params.id);

    const nombreReemplazo = original
      ? `${original.id_negocio} para ${original.nombre_saliente} ${original.apellido_saliente}`
      : `ID ${req.params.id}`;

    await auditService.logAction(
      AUDIT_ACTIONS.ANULAR,
      AUDIT_MODULES.REEMPLAZOS_ACTIVOS,
      req.account!,
      `Se anuló el reemplazo ${nombreReemplazo}`,
      null,
      req.params.id,
    );
    res.json(data);
  } catch (error: unknown) {
    const { statusCode, message } = getErrorStatusAndMessage(
      error,
      "Error al anular reemplazo",
    );
    res.status(statusCode).json({ success: false, message });
  }
}

async function obtenerHistorialStaff(req: Request, res: Response) {
  try {
    const data = await replacementService.obtenerHistorialStaff(req.params.id);
    res.json(data);
  } catch (error: unknown) {
    const { statusCode, message } = getErrorStatusAndMessage(
      error,
      "Error al obtener historial",
    );
    res.status(statusCode).json({ success: false, message });
  }
}

async function procesarSustitucion(req: AuthRequest, res: Response) {
  try {
    const { fecha_corte_a, nuevo_entrante, datos_base_evento } = req.body;
    if (fecha_corte_a && nuevo_entrante?.id_entrante) {
      const allowed = await checkPeriodLockRange(
        req,
        res,
        fecha_corte_a,
        datos_base_evento?.fecha_termino_original || fecha_corte_a,
        String(nuevo_entrante.id_entrante),
      );
      if (!allowed) return;
    }

    const resultado = await replacementService.sustituir(req.body);
    if (!resultado || !resultado[0] || !resultado[1]) {
      throw new Error("La sustitución no pudo completarse.");
    }
    const [registroA_cortado, nuevoRegistroB] = resultado;

    await auditService.logAction(
      AUDIT_ACTIONS.SUSTITUCION,
      AUDIT_MODULES.REEMPLAZOS_ACTIVOS,
      req.account!,
      `Se sustituyó el reemplazo: ${registroA_cortado.id_negocio} (Cambios: funcionario reemplazante: ${registroA_cortado.nombre_entrante} ${registroA_cortado.apellido_entrante} -> ${nuevoRegistroB.nombre_entrante} ${nuevoRegistroB.apellido_entrante})`,
      req.body,
      req.body.id_registro_a,
    );

    res.status(200).json({
      mensaje: "Sustitución procesada exitosamente.",
      registro_anterior: registroA_cortado,
      nuevo_registro: nuevoRegistroB,
    });
  } catch (error: unknown) {
    const { statusCode, message } = getErrorStatusAndMessage(
      error,
      "Error al procesar sustitución",
    );
    res.status(statusCode).json({ success: false, message });
  }
}

async function mostrarHistorialPaginado(req: Request, res: Response) {
  try {
    const { pagina, limite, ...filtros } = req.query;

    const paginaNum = parseInt(pagina as string, 10) || 1;
    const limiteNum = parseInt(limite as string, 10) || 10;

    const data = await replacementService.obtenerInactivosPaginados(
      filtros,
      paginaNum,
      limiteNum,
    );

    res.json(data);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error al cargar el historial paginado.",
    });
  }
}

export default {
  registerReemplazo,
  mostrarReemplazos,
  obtenerReemplazosGrilla,
  mostrarHistorial,
  actualizarReemplazo,
  finalizarReemplazo,
  anularReemplazo,
  obtenerHistorialStaff,
  procesarSustitucion,
  mostrarHistorialPaginado,
};
