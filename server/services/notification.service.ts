import axios from "axios";
import * as Sentry from "@sentry/node";
import logger from "../config/logger.config";
import staffService from "./staff.service";
import Staff from "../models/staff.model";
import { IReplacement } from "../models/replacement.model";
import env from "../config/env.config";
import { maskPhone } from "../utils/mask.util";
import {
  getChileMonthYear,
  isWithinQuietHoursChile,
} from "../utils/date.util";
import webPushService from "./web-push.service";
import type {
  SendWebPushOptions,
  WebPushPayload,
  WebPushSendResult,
} from "../types/web-push.types";

/**
 * Servicio de Notificaciones Multicanal.
 * Actualmente centrado en WhatsApp Business API (Meta) para alertas críticas de turnos y reemplazos.
 */

const META_API_TIMEOUT_MS = 10000;

interface MetaErrorPayload {
  error?: {
    message?: string;
    code?: number;
    type?: string;
    error_subcode?: number;
    fbtrace_id?: string;
  };
}

interface AxiosLikeError {
  message?: string;
  response?: {
    data?: MetaErrorPayload;
  };
}

interface QuietHoursStaffLike {
  _id?: { toString(): string } | string;
  id?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  notificationPreferences?: {
    quietHours?: {
      enabled?: boolean;
      start?: string;
      end?: string;
    };
  };
}

interface ShiftAssignmentNotificationInput {
  staffId: QuietHoursStaffLike | { toString(): string } | string;
  turn_type_name?: string;
  service?: string;
  start_date: Date | string;
  end_date?: Date | string;
}

export interface UpcomingShiftDetails {
  date: string; // YYYY-MM-DD
  serviceName?: string;
  shiftLabel: string;
  entryTime?: string;
  exitTime?: string;
  serviceId?: string;
  now?: Date | string;
}

export interface ShiftAssignedDetails {
  serviceName?: string;
  tipoTurno: string;
  fechaInicio: Date | string;
  fechaTermino?: Date | string;
  serviceId?: string;
  now?: Date | string;
}

export interface NormativeAlertDetails {
  ruleId: string;
  severity: string;
  message: string;
  serviceName?: string;
  date?: Date | string;
}

const formatCalendarDateEsCl = (date: Date | string): string => {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) {
    return String(date);
  }
  return parsed.toLocaleDateString("es-CL", { timeZone: "UTC" });
};

const getAxiosErrorMessage = (error: unknown): string => {
  const err = error as AxiosLikeError | undefined;
  return err?.response?.data?.error?.message || err?.message || String(error);
};

const getAxiosErrorData = (error: unknown): MetaErrorPayload | undefined => {
  const err = error as AxiosLikeError | undefined;
  return err?.response?.data;
};

// Helper: Generador de Links Frontend
// Centralizamos la construcción de URLs para garantizar que los deep-links apuntan
// correctamente al entorno desplegado (o localhost en dev).
const generateFrontendLink = (staffId: string, date?: Date): string => {
  const baseUrl = env.CLIENT_URL;
  let link = `${baseUrl}/mi-calendario?uid=${staffId}`;

  if (date) {
    const { month, year } = getChileMonthYear(date);
    link += `&month=${month}&year=${year}`;
  }

  return link;
};

const formatMetaErrorDetail = (data: MetaErrorPayload): string => {
  if (env.isLocal) {
    return JSON.stringify(data);
  }
  const metaErr = data?.error;
  return JSON.stringify({
    code: metaErr?.code,
    type: metaErr?.type,
    error_subcode: metaErr?.error_subcode,
    fbtrace_id: metaErr?.fbtrace_id,
  });
};

const isQuietHoursActiveForStaff = (staff: QuietHoursStaffLike): boolean => {
  const qh = staff.notificationPreferences?.quietHours;
  if (qh?.enabled === false) {
    return false;
  }
  return isWithinQuietHoursChile(qh?.start, qh?.end);
};

async function sendWhatsApp(to: string, message: string): Promise<boolean> {
  if (env.isLocal && !env.ALLOW_REAL_EXTERNAL_APIS) {
    logger.info(
      `[WhatsApp MOCK] Envío simulado a ${maskPhone(to)} (modo local)`,
    );
    return true;
  }

  const cleanToken = env.WHATSAPP_TOKEN;
  const cleanPhoneId = env.WHATSAPP_PHONE_ID;

  if (!cleanToken || !cleanPhoneId) {
    if (env.ALLOW_DEV_MOCKS) {
      logger.info(
        `[WhatsApp MOCK] Envío simulado a ${maskPhone(to)} (ALLOW_DEV_MOCKS en staging)`,
      );
      return true;
    }
    logger.warn(
      "[WhatsApp] Falta configuración (WHATSAPP_TOKEN o WHATSAPP_PHONE_ID). Envío omitido.",
    );
    return false;
  }

  const version = env.WHATSAPP_VERSION;
  const recipientLog = env.isLocal ? to : maskPhone(to);

  try {
    // Sanitización de Teléfono:
    // Meta / WhatsApp API es estricta con los formatos.
    // ZuriApp almacena +569XXXXXXXX, pero la API suele preferir el formato raw sin '+'
    // aunque soporta internacional. Limpiamos espacios y símbolos para maximizar compatibilidad.
    const cleanTo = to.replace(/\+/g, "").replace(/\s/g, "");

    const url = `https://graph.facebook.com/${version}/${cleanPhoneId}/messages`;

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanTo,
      type: "text",
      text: {
        preview_url: true, // Permitimos preview para que el usuario vea 'ZuriApp' en el link
        body: message,
      },
    };

    const response = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        "Content-Type": "application/json",
      },
      timeout: META_API_TIMEOUT_MS,
    });

    logger.info(
      `[WhatsApp] Mensaje enviado a ${recipientLog}. ID: ${response.data.messages?.[0]?.id}`,
    );
    return true;
  } catch (error: unknown) {
    // Manejo de Errores de Integración:
    // No lanzamos excepción para no romper el flujo de negocio que llamó a la notificación.
    Sentry.captureException(error);
    logger.error(
      `[WhatsApp] Error enviando a ${recipientLog}: ${getAxiosErrorMessage(error)}`,
    );

    const errorData = getAxiosErrorData(error);
    if (errorData) {
      logger.error(
        `[WhatsApp] Detalle Error Meta API: ${formatMetaErrorDetail(errorData)}`,
      );
    }
    return false;
  }
}

async function notifyReplacement(replacement: IReplacement): Promise<void> {
  try {
    // 1. Obtención de Datos del Destinatario (Entrante)
    // Es vital confirmar que tenemos un número de teléfono válido antes de intentar construir el mensaje.
    const entranteId = replacement.id_entrante.toString();
    const staffEntrante = await staffService.getStaffById(entranteId);

    if (!staffEntrante || !staffEntrante.phone) {
      logger.warn(
        `[NotifyReplacement] Omitiendo notificación. Staff ${entranteId} no encontrado o sin teléfono.`,
      );
      return;
    }

    // Respetar Quiet Hours (America/Santiago) en notificaciones no críticas
    if (isQuietHoursActiveForStaff(staffEntrante)) {
      logger.info(
        `[NotifyReplacement] Envío omitido por Quiet Hours para ${maskPhone(staffEntrante.phone)}`,
      );
      return;
    }

    // 2. Formateo y Construcción de Mensaje (Privacidad PWA: sin datos del saliente ni motivo)
    const nombreEntrante = `${staffEntrante.firstName} ${staffEntrante.lastName}`;

    const startDisplay = new Date(replacement.fecha_inicio).toLocaleString(
      "es-CL",
      { timeZone: "America/Santiago" },
    );
    const endDisplay = new Date(replacement.fecha_termino).toLocaleString(
      "es-CL",
      { timeZone: "America/Santiago" },
    );

    // Deep Link al Calendario Específico
    const publicLink = generateFrontendLink(
      staffEntrante._id.toString(),
      new Date(replacement.fecha_inicio),
    );

    const message =
      `👋 Hola *${nombreEntrante}*, tienes un nuevo reemplazo asignado.\n\n` +
      `🏥 *Servicio:* ${replacement.servicio}\n` +
      `📅 *Desde:* ${startDisplay}\n` +
      `📅 *Hasta:* ${endDisplay}\n` +
      `🕒 *Turno:* ${replacement.tipo_turno}\n\n` +
      `👇 *Revisa tu calendario aquí:*\n` +
      `${publicLink}`;

    // 3. Envío
    await sendWhatsApp(staffEntrante.phone, message);
  } catch (error: unknown) {
    Sentry.captureException(error);
    logger.error(`[NotifyReplacement] Error general en notificación: ${error}`);
  }
}

async function notifyShiftAssignment(
  assignment: ShiftAssignmentNotificationInput,
): Promise<void> {
  try {
    // 1. Resolución de Staff
    // La asignación puede venir con el objeto de staff populado o solo el ID.
    // Normalizamos esto para asegurar acceso a propiedades críticas (teléfono).
    let staff: QuietHoursStaffLike | null =
      typeof assignment.staffId === "object" && assignment.staffId !== null
        ? (assignment.staffId as QuietHoursStaffLike)
        : null;

    const staffIdString = staff?._id
      ? staff._id.toString()
      : assignment.staffId.toString();

    // Si el objeto está incompleto (ej: populado parcialmente), re-consultamos desde la BD.
    if (!staff?.phone) {
      staff = (await staffService.getStaffById(
        staffIdString,
      )) as QuietHoursStaffLike | null;
    }

    if (!staff || !staff.phone) {
      logger.warn(
        `[NotifyShiftAssignment] Omitiendo notificación. Staff sin teléfono o no encontrado.`,
      );
      return;
    }

    // Respetar Quiet Hours (America/Santiago) en notificaciones no críticas
    if (isQuietHoursActiveForStaff(staff)) {
      logger.info(
        `[NotifyShiftAssignment] Envío omitido por Quiet Hours para ${maskPhone(staff.phone)}`,
      );
      return;
    }

    // 2. Formateo
    const nombreStaff = `${staff.firstName} ${staff.lastName}`;
    const startDisplay = new Date(assignment.start_date).toLocaleDateString(
      "es-CL",
      { timeZone: "America/Santiago" },
    );

    let endDisplay = "Indefinido";
    if (assignment.end_date) {
      endDisplay = new Date(assignment.end_date).toLocaleDateString("es-CL", {
        timeZone: "America/Santiago",
      });
    }

    const staffLinkId = staff._id ? staff._id.toString() : staff.id || staffIdString;
    const calendarLink = generateFrontendLink(staffLinkId);

    const message =
      `👋 Hola *${nombreStaff}*, se te han asignado nuevos turnos.\n\n` +
      `📋 *Tipo de Turno:* ${assignment.turn_type_name || "Asignado"}\n` +
      `🏥 *Servicio:* ${assignment.service || "No especificado"}\n` +
      `📅 *Inicio:* ${startDisplay}\n` +
      `📅 *Termino:* ${endDisplay}\n\n` +
      `👇 *Revisa el detalle en tu calendario:*\n` +
      `${calendarLink}`;

    // 3. Envío
    await sendWhatsApp(staff.phone, message);
  } catch (error: unknown) {
    Sentry.captureException(error);
    logger.error(
      `[NotifyShiftAssignment] Error general en notificación: ${error}`,
    );
  }
}

async function sendWhatsAppTemplate(
  to: string,
  templateName: string,
  languageCode: string = "es",
  bodyParameters: Array<{ type: string; text: string }> = [],
  buttonParameters?: Array<{ type: string; text?: string; payload?: string }>,
): Promise<boolean> {
  if (env.isLocal && !env.ALLOW_REAL_EXTERNAL_APIS) {
    logger.info(
      `[WhatsApp MOCK] Plantilla '${templateName}' simulada a ${maskPhone(to)} (modo local)`,
    );
    return true;
  }

  const cleanToken = env.WHATSAPP_TOKEN;
  const cleanPhoneId = env.WHATSAPP_PHONE_ID;

  if (!cleanToken || !cleanPhoneId) {
    if (env.ALLOW_DEV_MOCKS) {
      logger.info(
        `[WhatsApp MOCK] Plantilla '${templateName}' simulada a ${maskPhone(to)} (ALLOW_DEV_MOCKS en staging)`,
      );
      return true;
    }
    logger.warn(
      "[WhatsApp] Falta configuración (WHATSAPP_TOKEN o WHATSAPP_PHONE_ID). Envío omitido.",
    );
    return false;
  }

  const version = env.WHATSAPP_VERSION;
  const recipientLog = env.isLocal ? to : maskPhone(to);

  try {
    const cleanTo = to.replace(/\+/g, "").replace(/\s/g, "");
    const url = `https://graph.facebook.com/${version}/${cleanPhoneId}/messages`;

    const components: Array<Record<string, unknown>> = [];
    if (bodyParameters && bodyParameters.length > 0) {
      components.push({
        type: "body",
        parameters: bodyParameters,
      });
    }

    if (buttonParameters && buttonParameters.length > 0) {
      components.push({
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: buttonParameters,
      });
    }

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanTo,
      type: "template",
      template: {
        name: templateName,
        language: { code: languageCode },
        ...(components.length > 0 ? { components } : {}),
      },
    };

    const response = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        "Content-Type": "application/json",
      },
      timeout: META_API_TIMEOUT_MS,
    });

    logger.info(
      `[WhatsApp] Plantilla '${templateName}' enviada a ${recipientLog}. ID: ${response.data.messages?.[0]?.id}`,
    );
    return true;
  } catch (error: unknown) {
    Sentry.captureException(error);
    logger.error(
      `[WhatsApp] Error enviando plantilla '${templateName}' a ${recipientLog}: ${getAxiosErrorMessage(error)}`,
    );
    const errorData = getAxiosErrorData(error);
    if (errorData) {
      logger.error(
        `[WhatsApp] Detalle Error Meta API: ${formatMetaErrorDetail(errorData)}`,
      );
    }
    return false;
  }
}

async function sendOTP(phone: string, otp: string): Promise<boolean> {
  // Flujo crítico de autenticación iniciado por el usuario: exento de Quiet Hours.
  const templateName = env.WHATSAPP_OTP_TEMPLATE_NAME;
  const templateLang = env.WHATSAPP_TEMPLATE_LANG;

  if (templateName) {
    return await sendWhatsAppTemplate(phone, templateName, templateLang, [
      { type: "text", text: otp },
    ]);
  }

  const message =
    `🔐 *ZuriApp - Código de Acceso*\n\n` +
    `Tu código de verificación para ingresar a ZuriApp es:\n\n` +
    `*${otp}*\n\n` +
    `Este código es válido por 10 minutos. No lo compartas con nadie.`;

  return await sendWhatsApp(phone, message);
}

/**
 * Envía invitación de acceso al Portal PWA por WhatsApp.
 * Enlace directo a `${env.CLIENT_URL}/portal/login` SIN token JWT en URL (flujo RUT + OTP).
 */
async function sendPortalMagicLink(staffId: string): Promise<boolean> {
  try {
    const staff = await Staff.findOne({
      _id: staffId,
      isDeleted: false,
      isActive: true,
    })
      .select("firstName lastName phone")
      .lean();

    if (!staff || !staff.phone) {
      logger.warn(
        `[SendPortalMagicLink] Omitiendo envío. Staff ${staffId} no encontrado, inactivo o sin teléfono.`,
      );
      return false;
    }

    const portalLoginUrl = `${env.CLIENT_URL.replace(/\/+$/, "")}/portal/login`;
    const fullName = `${staff.firstName} ${staff.lastName}`.trim();

    const message =
      `👋 Hola *${fullName}*, ya puedes acceder a tu Portal del Funcionario en *ZuriApp*.\n\n` +
      `📲 Ingresa con tu RUT y solicita tu código de verificación en:\n` +
      `${portalLoginUrl}`;

    return await notificationService.sendWhatsApp(staff.phone, message);
  } catch (error: unknown) {
    Sentry.captureException(error);
    logger.error(
      `[SendPortalMagicLink] Error enviando invitación PWA a staff ${staffId}: ${error}`,
    );
    return false;
  }
}

async function sendWebPush(
  staffId: string,
  payload: WebPushPayload,
  options?: SendWebPushOptions,
): Promise<WebPushSendResult> {
  return await webPushService.sendToStaff(staffId, payload, options);
}

/**
 * Envía recordatorio de turno del día siguiente vía Web Push (sin PII de saliente ni motivo).
 */
async function notifyUpcomingShift(
  staffId: string,
  details: UpcomingShiftDetails,
): Promise<WebPushSendResult> {
  const schedulePart =
    details.entryTime && details.exitTime
      ? ` (${details.entryTime}–${details.exitTime})`
      : "";
  const servicePart = details.serviceName ? ` en ${details.serviceName}` : "";

  const payload: WebPushPayload = {
    title: "Recordatorio de turno mañana",
    body: `Mañana (${details.date}) tienes turno ${details.shiftLabel}${schedulePart}${servicePart}.`,
    tag: `shift-reminder-${details.date}`,
    data: {
      url: "/portal/shifts",
      type: "shift_reminder",
    },
  };

  return await notificationService.sendWebPush(staffId, payload, {
    serviceId: details.serviceId,
    now: details.now,
  });
}

/**
 * Notifica asignación formal de turno/reemplazo vía Web Push (sin PII de saliente ni motivo).
 */
async function notifyShiftAssigned(
  staffId: string,
  details: ShiftAssignedDetails,
): Promise<WebPushSendResult> {
  const startLabel = formatCalendarDateEsCl(details.fechaInicio);
  const endLabel = details.fechaTermino
    ? ` al ${formatCalendarDateEsCl(details.fechaTermino)}`
    : "";
  const servicePart = details.serviceName ? ` en ${details.serviceName}` : "";

  const payload: WebPushPayload = {
    title: "Nuevo turno asignado",
    body: `Se te asignó turno ${details.tipoTurno}${servicePart} (${startLabel}${endLabel}). Revisa tu calendario.`,
    tag: `shift-assigned-${startLabel}`,
    data: {
      url: "/portal/shifts",
      type: "shift_assigned",
    },
  };

  return await notificationService.sendWebPush(staffId, payload, {
    serviceId: details.serviceId,
    now: details.now,
  });
}

/**
 * Envía alertas normativas/operativas críticas a coordinadores del servicio vía WhatsApp.
 * Resiliente: nunca lanza excepción ni expone PII sin enmascarar fuera de local.
 */
async function notifyNormativeAlert(
  staffIds: string[],
  details: NormativeAlertDetails,
): Promise<void> {
  try {
    const uniqueIds = Array.from(
      new Set(staffIds.map((id) => id.toString()).filter(Boolean)),
    );
    if (uniqueIds.length === 0) return;

    const coordinators = await Staff.find({
      _id: { $in: uniqueIds },
      isDeleted: false,
      isActive: true,
    })
      .select("firstName lastName phone notificationPreferences")
      .lean();

    const datePart = details.date
      ? `\n📅 *Fecha:* ${formatCalendarDateEsCl(details.date)}`
      : "";
    const servicePart = details.serviceName
      ? `\n🏥 *Servicio:* ${details.serviceName}`
      : "";

    const isCritical = details.severity === "critical";

    for (const coordinator of coordinators) {
      if (!coordinator.phone) {
        logger.warn(
          `[NotifyNormativeAlert] Coordinador ${coordinator._id.toString()} sin teléfono; omitido.`,
        );
        continue;
      }

      if (!isCritical && isQuietHoursActiveForStaff(coordinator)) {
        logger.info(
          `[NotifyNormativeAlert] Envío omitido por Quiet Hours para ${maskPhone(coordinator.phone)}`,
        );
        continue;
      }

      const text =
        `⚠️ *Alerta ZuriApp (${details.ruleId})*` +
        servicePart +
        datePart +
        `\n🔎 *Severidad:* ${details.severity.toUpperCase()}` +
        `\n📝 ${details.message}`;

      try {
        await notificationService.sendWhatsApp(coordinator.phone, text);
      } catch (sendErr: unknown) {
        Sentry.captureException(sendErr);
        logger.error(
          `[NotifyNormativeAlert] Fallo enviando WhatsApp a ${maskPhone(coordinator.phone)}: ${sendErr}`,
        );
      }
    }
  } catch (error: unknown) {
    Sentry.captureException(error);
    logger.error(
      `[NotifyNormativeAlert] Error general notificando alerta ${details.ruleId}: ${error}`,
    );
  }
}

const notificationService = {
  notifyReplacement,
  notifyShiftAssignment,
  sendWhatsApp,
  sendWhatsAppTemplate,
  sendOTP,
  sendPortalMagicLink,
  sendWebPush,
  notifyUpcomingShift,
  notifyShiftAssigned,
  notifyNormativeAlert,
};

export {
  sendWhatsApp,
  sendWhatsAppTemplate,
  notifyReplacement,
  notifyShiftAssignment,
  sendOTP,
  sendPortalMagicLink,
  sendWebPush,
  notifyUpcomingShift,
  notifyShiftAssigned,
  notifyNormativeAlert,
};

export default notificationService;
