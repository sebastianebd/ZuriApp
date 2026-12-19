import Replacement, {
  IReplacement,
  REPLACEMENT_STATUS,
  EXCLUDED_REPLACEMENT_STATUSES,
} from "../models/replacement.model";
import mongoose from "mongoose";
import * as Sentry from "@sentry/node";
import { escapeRegex } from "../utils/regex";
import { get, set, delPattern } from "../config/redis.config";
import socketService from "../services/socket.service";
import notificationService from "../services/notification.service";
import logger from "../config/logger.config";
import { dayjs, todayUtcDate } from "../utils/date.util";

const formatShiftCalendarDateUtc = (date: Date | string | undefined): string => {
  if (!date) return "";
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return String(date);
  return parsed.toLocaleDateString("es-CL", { timeZone: "UTC" });
};

/**
 * Notifica al funcionario entrante sobre modificaciones, finalización o anulación de su turno.
 * Garantiza emisión in-app (turn:update + portal:notification) siempre y Web Push respetando shiftChanges.
 * Privacidad PWA: jamás expone datos del saliente ni motivo.
 */
const notifyReplacementShiftChange = (
  replacement: IReplacement | null,
  action: "updated" | "finalized" | "annulled",
): void => {
  if (!replacement || !replacement.id_entrante) return;

  const entranteId = replacement.id_entrante.toString();
  const replacementId = replacement._id.toString();
  const turnoLabel = replacement.tipo_turno || "asignado";
  const startStr = formatShiftCalendarDateUtc(replacement.fecha_inicio);
  const endStr = formatShiftCalendarDateUtc(replacement.fecha_termino);
  const rangePart = startStr && endStr ? ` (${startStr} al ${endStr})` : "";

  let title = "Cambio en tu turno asignado";
  let body = `Se actualizó tu turno ${turnoLabel}${rangePart}. Revisa tu calendario.`;

  if (action === "finalized") {
    title = "Turno finalizado";
    body = `Tu turno ${turnoLabel}${rangePart} ha sido finalizado. Revisa tu calendario.`;
  } else if (action === "annulled") {
    title = "Turno anulado";
    body = `Tu turno ${turnoLabel}${rangePart} ha sido anulado.`;
  }

  socketService.emitTurnUpdate(entranteId);
  socketService.emitPortalNotification(entranteId, {
    id: `shift-${action}-${replacementId}-${Date.now()}`,
    type: "shift_cancelled",
    title,
    message: body,
    date: new Date().toISOString(),
  });

  void notificationService
    .sendWebPush(entranteId, {
      title,
      body,
      tag: `shift-${action}-${replacementId}`,
      data: {
        url: "/portal/shifts",
        type: "shift_cancelled",
      },
    })
    .catch((err: unknown) => {
      logger.error(
        `[ReplacementService] Error enviando Web Push shift_cancelled (${action}) a staff ${entranteId}: ${err}`,
      );
      Sentry.captureException(err);
    });
};

// --- Helpers de Estado ---
// Determinamos el estado inicial basado puramente en fecha vs ahora.
// Esto mejora la UX al mostrar inmediatamente si un turno es "futuro" o "activo".
const determineStatus = (fecha_inicio: Date | string): string => {
  const fechaActualUTC = todayUtcDate();
  const inicio = dayjs.utc(fecha_inicio).startOf("day").toDate();

  if (inicio.getTime() <= fechaActualUTC.getTime()) {
    return REPLACEMENT_STATUS.EN_CURSO;
  }

  return REPLACEMENT_STATUS.PENDIENTE;
};

const determineStatusCorte = (fecha_corte: Date | string): string => {
  const fechaActualUTC = todayUtcDate();
  const fechaCorte = dayjs.utc(fecha_corte).startOf("day").toDate();

  if (fechaCorte.getTime() < fechaActualUTC.getTime()) {
    return REPLACEMENT_STATUS.INTERRUMPIDO;
  }
  return REPLACEMENT_STATUS.EN_CURSO;
};

async function registrar(data: Partial<IReplacement>) {
  const initialStatus = determineStatus(data.fecha_inicio as Date | string);

  /* 
   Resolución de Tipo de Turno:
   Importamos dinámicamente el modelo para evitar dependencias circulares si existieran.
   Buscamos el TurnType para "congelar" su configuración (secuencia) en el momento de la creación.
   Esto es crucial: Si el admin cambia la definición del turno "Largo" en el futuro, 
   este reemplazo histórico NO debe cambiar, debe preservar la secuencia original (Snapshot Pattern).
  */
  const { default: TurnTypeModel } = await import("../models/turn-type.model");
  const turnTypeDoc = await TurnTypeModel.findOne({
    nombre: {
      $regex: new RegExp(`^${escapeRegex(data.tipo_turno || "")}$`, "i"),
    },
    deleted_at: null,
  });

  const nuevoReemplazo = new Replacement({
    ...data,
    turn_type_id: turnTypeDoc ? turnTypeDoc._id : undefined,
    snapshot_secuencia: turnTypeDoc
      ? turnTypeDoc.toObject().secuencia.map((item: any) => {
          const { color, ...rest } = item;
          return rest; // Solo guardamos la lógica de turnos, el color puede ser cosmético
        })
      : [],
    fecha_inicio: new Date(data.fecha_inicio!),
    fecha_termino: new Date(data.fecha_termino!),
    status: initialStatus,
  });

  const saved = await nuevoReemplazo.save();
  await delPattern("replacements:*");
  if (saved.servicio) {
    const dashboardService = (await import("./dashboard.service")).default;
    await dashboardService.invalidateDashboardCache(saved.servicio.toString());
    const staffId = saved.id_entrante?.toString();
    if (staffId) {
      const alertService = (await import("./alert.service")).default;
      alertService
        .evaluateForStaff(staffId, saved.servicio.toString(), saved.fecha_inicio)
        .catch((err) => logger.error("Error evaluating alerts:", err));
    }
  }
  if (saved.id_entrante) {
    socketService.emitTurnUpdate(saved.id_entrante.toString());
  }
  return saved;
}

async function obtenerActivos() {
  return await Replacement.find({
    status: { $in: [REPLACEMENT_STATUS.EN_CURSO, REPLACEMENT_STATUS.PENDIENTE] },
  })
    .populate("creado_por", "firstName lastName")
    .populate("id_entrante", "positionId")
    .lean();
}

async function obtenerActivosPaginado(options: {
  search?: string;
  servicio?: string;
  fechaInicio?: string;
  fechaFin?: string;
  rutSaliente?: string;
  rutEntrante?: string;
  status?: string;
  motivo?: string;
  page: number;
  limit: number;
}) {
  const { search, servicio, fechaInicio, fechaFin, rutSaliente, rutEntrante, status, motivo, page, limit } = options;
  const query: any = {};

  if (status && status !== "all" && status !== "TODOS") {
    if (status === "active" || status === "ACTIVOS") {
      query.status = { $in: ["EN CURSO", "PENDIENTE", "CONFIRMADO"] };
    } else if (status === "completed" || status === "FINALIZADOS") {
      query.status = { $in: ["FINALIZADO", "INTERRUMPIDO"] };
    } else if (status === "cancelled" || status === "ANULADOS") {
      query.status = { $in: ["CANCELADO", "ANULADO", "RECHAZADO"] };
    } else {
      query.status = status.toUpperCase();
    }
  } else if (!status) {
    query.status = { $in: ["EN CURSO", "PENDIENTE", "CONFIRMADO"] };
  }

  if (servicio && servicio.trim().length > 0) {
    query.servicio = servicio;
  }

  // Date filters
  if (fechaInicio || fechaFin) {
    query.$and = query.$and || [];

    // Si hay fechaInicio, el reemplazo debe iniciar en o después de esta fecha
    if (fechaInicio) {
      query.$and.push({ fecha_inicio: { $gte: fechaInicio } });
    }

    // Si hay fechaFin, el reemplazo debe terminar en o antes de esta fecha
    if (fechaFin) {
      query.$and.push({ fecha_termino: { $lte: fechaFin } });
    }
  }

  // Lógica segura de inyección condicional de guion (Clean Path)
  if (rutSaliente) {
    const rawRut = rutSaliente.replace(/[^0-9kK]/gi, '');
    let regexStr = rawRut;
    if (rawRut.length > 1) {
      regexStr = rawRut.slice(0, -1) + '-?' + rawRut.slice(-1);
    }
    query.rut_saliente = new RegExp("^" + regexStr, "i");
  }

  if (rutEntrante) {
    const rawRut = rutEntrante.replace(/[^0-9kK]/gi, '');
    let regexStr = rawRut;
    if (rawRut.length > 1) {
      regexStr = rawRut.slice(0, -1) + '-?' + rawRut.slice(-1);
    }
    query.rut_entrante = new RegExp("^" + regexStr, "i");
  }

  // Búsqueda Optimizada:
  // Utilizamos Regex con escape seguro para búsqueda parcial case-insensitive en múltiples campos.
  // Nota: Para alto volumen, considerar índice de texto en MongoDB (Atlas Search).
  if (search && search.trim().length > 0) {
    const safeTerm = escapeRegex(search.trim());
    const regex = new RegExp(safeTerm, "i");

    query.$or = [
      { rut_saliente: regex },
      { nombre_saliente: regex },
      { apellido_saliente: regex },
      { rut_entrante: regex },
      { nombre_entrante: regex },
      { apellido_entrante: regex },
    ];
  }

  if (motivo && motivo.trim().length > 0) {
    query.motivo = motivo.trim();
  }

  const cacheKey = `replacements:active:v2:p${page}:l${limit}:s${search || "none"}:serv${servicio || "none"}:fi${fechaInicio || "none"}:ff${fechaFin || "none"}:rs${rutSaliente || "none"}:re${rutEntrante || "none"}:st${status || "active"}:m${motivo || "none"}`;
  const cachedData = await get(cacheKey);
  if (cachedData) return cachedData;

  const skip = (page - 1) * limit;

  // Ejecución Paralela: Data + Conteo Total
  const [reemplazos, total] = await Promise.all([
    Replacement.find(query)
      .populate("creado_por", "firstName lastName")
      .populate({
        path: "id_entrante",
        select: "_id positionId firstName lastName rut",
        populate: { path: "positionId", select: "name" },
      })
      .skip(skip)
      .limit(limit)
      .lean(),
    Replacement.countDocuments(query),
  ]);

  const result = {
    reemplazos,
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

async function obtenerReemplazosGrilla(options: {
  servicio?: string;
  fechaInicio: string;
  fechaFin: string;
}) {
  const { servicio, fechaInicio, fechaFin } = options;
  const query: any = {
    status: { $nin: EXCLUDED_REPLACEMENT_STATUSES },
  };

  if (servicio && servicio.trim().length > 0) {
    query.servicio = servicio;
  }

  if (fechaInicio || fechaFin) {
    query.$and = [];
    if (fechaInicio) {
      query.$and.push({
        $or: [{ fecha_termino: { $gte: fechaInicio } }, { fecha_termino: null }],
      });
    }
    if (fechaFin) {
      query.$and.push({ fecha_inicio: { $lte: fechaFin } });
    }
  }

  const cacheKey = `replacements:grid:${servicio || "none"}:${fechaInicio || "none"}:${fechaFin || "none"}`;
  const cachedData = await get(cacheKey);
  if (cachedData) return cachedData;

  const reemplazos = await Replacement.find(query)
    .populate("creado_por", "firstName lastName")
    .populate({
      path: "id_entrante",
      select: "_id positionId firstName lastName rut",
      populate: { path: "positionId", select: "name" },
    })
    .lean();

  await set(cacheKey, reemplazos, 60);
  return reemplazos;
}

async function obtenerInactivosPaginados(
  filtros: any = {},
  pagina: number = 1,
  limite: number = 10,
) {
  const query: any = {
    status: { $in: ["FINALIZADO", "ANULADO", "INTERRUMPIDO"] },
  };

  if (filtros.servicio) {
    query.servicio = filtros.servicio;
  }

  if (filtros.rutSaliente) {
    const rawRut = filtros.rutSaliente.replace(/[^0-9kK]/gi, '');
    let regexStr = rawRut;
    if (rawRut.length > 1) {
      regexStr = rawRut.slice(0, -1) + '-?' + rawRut.slice(-1);
    }
    query.rut_saliente = {
      $regex: new RegExp(`^${regexStr}`),
      $options: "i",
    };
  }

  if (filtros.rutEntrante) {
    const rawRut = filtros.rutEntrante.replace(/[^0-9kK]/gi, '');
    let regexStr = rawRut;
    if (rawRut.length > 1) {
      regexStr = rawRut.slice(0, -1) + '-?' + rawRut.slice(-1);
    }
    query.rut_entrante = {
      $regex: new RegExp(`^${regexStr}`),
      $options: "i",
    };
  }

  if (filtros.fechaInicio || filtros.fechaFin) {
    query.$and = query.$and || [];

    // Si hay fechaInicio, el reemplazo debe iniciar en o después de esta fecha
    if (filtros.fechaInicio) {
      query.$and.push({ fecha_inicio: { $gte: filtros.fechaInicio } });
    }

    // Si hay fechaFin, el reemplazo debe terminar en o antes de esta fecha
    if (filtros.fechaFin) {
      query.$and.push({ fecha_termino: { $lte: filtros.fechaFin } });
    }
  }

  const sortedQuery = { ...filtros };
  const cacheKey = `replacements:history:paginated:p${pagina}:l${limite}:${JSON.stringify(sortedQuery)}`;
  const cachedData = await get(cacheKey);
  if (cachedData) return cachedData;

  const skip = (pagina - 1) * limite;

  const [registros, totalRegistros] = await Promise.all([
    Replacement.find(query)
      .populate("creado_por", "firstName lastName")
      .sort({ fecha_inicio: -1 })
      .skip(skip)
      .limit(limite)
      .exec(),

    Replacement.countDocuments(query),
  ]);

  const result = {
    registros,
    totalRegistros,
    paginaActual: Number(pagina),
    limite,
    totalPages: Math.ceil(totalRegistros / limite),
  };
  await set(cacheKey, result, 60);
  return result;
}

async function obtenerPorId(id: string) {
  return await Replacement.findById(id).lean();
}

async function actualizar(id: string, data: Partial<IReplacement>) {
  if (data.tipo_turno) {
    const { default: TurnTypeModel } =
      await import("../models/turn-type.model");
    const turnTypeDoc = await TurnTypeModel.findOne({
      nombre: { $regex: new RegExp(`^${escapeRegex(data.tipo_turno)}$`, "i") },
      deleted_at: null,
    });

    if (!turnTypeDoc) {
      const error = new Error(
        `El turno '${data.tipo_turno}' no existe o está inactivo.`,
      );
      (error as any).status = 400;
      throw error;
    }

    data.turn_type_id = turnTypeDoc._id as any;
    data.snapshot_secuencia = turnTypeDoc
      .toObject()
      .secuencia.map((item: any) => {
        const { color, ...rest } = item;
        return rest;
      });
  }

  const previous = await Replacement.findById(id).select("servicio").lean();
  const previousService = previous?.servicio?.toString();

  const updatedReplacement = await Replacement.findByIdAndUpdate(id, data, {
    new: true,
  });
  await delPattern("replacements:*");

  const newService = updatedReplacement?.servicio?.toString();
  if (previousService || newService) {
    const dashboardService = (await import("./dashboard.service")).default;
    if (previousService && previousService !== newService) {
      await dashboardService.invalidateDashboardCache(previousService);
    }
    if (newService) {
      await dashboardService.invalidateDashboardCache(newService);
    }
  }

  if (updatedReplacement && updatedReplacement.id_entrante) {
    notifyReplacementShiftChange(updatedReplacement, "updated");
  }

  return updatedReplacement;
}

async function finalizarReemplazo(id: string, fechaTermino?: string) {
  // C4 Timezone fix: store plain UTC (new Date()). The hardcoded Chile offset
  // was wrong — Chile switches between UTC-3 and UTC-4 seasonally.
  // The frontend already formats dates with { timeZone: "America/Santiago" }.
  const fecha = fechaTermino ? new Date(fechaTermino) : new Date();

  const finalized = await Replacement.findByIdAndUpdate(
    id,
    { status: "FINALIZADO", fecha_termino: fecha },
    { new: true },
  );
  await delPattern("replacements:*");
  if (finalized && finalized.servicio) {
    const dashboardService = (await import("./dashboard.service")).default;
    await dashboardService.invalidateDashboardCache(finalized.servicio.toString());
  }
  socketService.emitHistoryUpdate("finalize", id);
  if (finalized && finalized.id_entrante) {
    notifyReplacementShiftChange(finalized, "finalized");
  }
  return finalized;
}

async function anularReemplazo(id: string) {
  const annulled = await Replacement.findByIdAndUpdate(
    id,
    { status: "ANULADO" },
    { new: true },
  );
  await delPattern("replacements:*");
  if (annulled && annulled.servicio) {
    const dashboardService = (await import("./dashboard.service")).default;
    await dashboardService.invalidateDashboardCache(annulled.servicio.toString());
  }
  socketService.emitHistoryUpdate("annul", id);
  if (annulled && annulled.id_entrante) {
    notifyReplacementShiftChange(annulled, "annulled");
  }
  return annulled;
}

async function obtenerHistorialStaff(id: string) {
  const cacheKey = `replacements:user_history:${id}`;
  const cachedData = await get(cacheKey);
  if (cachedData) return cachedData;

  const data = await Replacement.find({
    $or: [{ id_entrante: id }, { id_saliente: id }],
  }).lean();
  await set(cacheKey, data, 300);
  return data;
}

export function getCleanBodyForDiff(body: any) {
  const validFields = Object.keys(Replacement.schema.paths);
  const cleanBody: any = {};
  Object.keys(body).forEach((key) => {
    if (validFields.includes(key)) {
      cleanBody[key] = body[key];
    }
  });
  return cleanBody;
}

const getNextDay = (dateString: string | Date) => {
  return dayjs.utc(dateString).add(1, "day").format("YYYY-MM-DD");
};

interface SustitucionPayload {
  id_registro_a: string;
  fecha_corte_a: string;
  nuevo_entrante: {
    id_entrante: string;
    rut_entrante: string;
    nombre_entrante: string;
    apellido_entrante: string;
  };
  datos_base_evento: any;
}

// Lógica de Negocio: Sustitución de Reemplazo
// C3 Transaction fix: ambas escrituras (cerrar A, crear B) se ejecutan dentro de una
// transacción Mongoose. Si B falla, el cierre de A se revierte automáticamente.
async function sustituir(payload: SustitucionPayload) {
  const { id_registro_a, fecha_corte_a, nuevo_entrante, datos_base_evento } =
    payload;

  if (
    !id_registro_a ||
    !fecha_corte_a ||
    !nuevo_entrante ||
    !datos_base_evento
  ) {
    throw new Error("Faltan datos esenciales para la sustitución.");
  }

  const fechaCorteDate = new Date(fecha_corte_a);
  const fechaInicioB = getNextDay(fecha_corte_a);

  // ponytail: capture results in outer scope — withTransaction() return type
  // is undefined in Mongoose typings so we can't rely on its return value.
  let registroA: any;
  let registroB: any;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // 1. Cerrar Registro A
      registroA = await Replacement.findByIdAndUpdate(
        id_registro_a,
        {
          fecha_termino: fechaCorteDate,
          status: determineStatusCorte(fecha_corte_a),
          corte_anticipado: true,
          updated_at: new Date(),
        },
        { new: true, session },
      );
      if (!registroA) {
        throw new Error(
          `Registro de reemplazo con ID ${id_registro_a} no encontrado.`,
        );
      }

      // 2. Crear Registro B (Continuidad)
      // El nuevo reemplazo comienza al día siguiente del corte.
      if (!nuevo_entrante.id_entrante) {
        throw new Error("El nuevo funcionario entrante es requerido.");
      }

      const datosNuevoReemplazo = {
        id_negocio: datos_base_evento.id_evento_principal,
        id_saliente: datos_base_evento.id_saliente,
        rut_saliente: datos_base_evento.rut_saliente,
        nombre_saliente: datos_base_evento.nombre_saliente,
        apellido_saliente: datos_base_evento.apellido_saliente,
        motivo: registroA.motivo,
        observaciones: registroA.observaciones,
        tipo_cargo: datos_base_evento.tipo_cargo,
        tipo_turno: datos_base_evento.tipo_turno,
        servicio: datos_base_evento.servicio,
        id_entrante: nuevo_entrante.id_entrante,
        rut_entrante: nuevo_entrante.rut_entrante,
        nombre_entrante: nuevo_entrante.nombre_entrante,
        apellido_entrante: nuevo_entrante.apellido_entrante,
        fecha_inicio: new Date(fechaInicioB),
        fecha_termino: new Date(datos_base_evento.fecha_termino_original),
        status: determineStatus(fechaInicioB),
        creado_por: registroA.creado_por,
      };

      const nuevoReemplazoDoc = new Replacement(datosNuevoReemplazo);
      registroB = await nuevoReemplazoDoc.save({ session });
    });
  } finally {
    await session.endSession();
  }

  if (registroA && registroB) {
    await delPattern("replacements:*");
    if (registroA.servicio) {
      const dashboardService = (await import("./dashboard.service")).default;
      await dashboardService.invalidateDashboardCache(registroA.servicio.toString());
    }
    socketService.emitHistoryUpdate("substitute", registroA._id);
  }

  return [registroA, registroB];
}

export default {
  registrar,
  obtenerActivos,
  obtenerActivosPaginado,
  obtenerReemplazosGrilla,
  actualizar,
  finalizarReemplazo,
  anularReemplazo,
  obtenerHistorialStaff,
  sustituir,
  obtenerInactivosPaginados,
  obtenerPorId,
  getCleanBodyForDiff,
};
