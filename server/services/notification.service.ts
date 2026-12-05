import axios from "axios";
import * as Sentry from "@sentry/node";
import logger from "../config/logger.config";
import staffService from "./staff.service";
import { IReplacement } from "../models/replacement.model";
import env from "../config/env.config";
import { maskPhone } from "../utils/mask.util";
import {
  getChileMonthYear,
  isWithinQuietHoursChile,
} from "../utils/date.util";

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

export {
  sendWhatsApp,
  sendWhatsAppTemplate,
  notifyReplacement,
  notifyShiftAssignment,
  sendOTP,
};

export default {
  notifyReplacement,
  notifyShiftAssignment,
  sendWhatsApp,
  sendWhatsAppTemplate,
  sendOTP,
};
