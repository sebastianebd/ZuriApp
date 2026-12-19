import net from "net";
import { z } from "zod";
import env from "../config/env.config";

const ALLOWED_EXACT_HOSTS = new Set(["fcm.googleapis.com"]);
const ALLOWED_SUBDOMAIN_SUFFIXES = [
  ".push.services.mozilla.com",
  ".notify.windows.com",
  ".push.apple.com",
];
const VALID_HOSTNAME_REGEX = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function isBlockedHostOrIp(hostname: string): boolean {
  if (!hostname) return true;
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    return true;
  }
  const normalizedIp = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(normalizedIp) !== 0 || hostname.includes(":")) {
    return true;
  }
  return false;
}

export function isAllowedPushEndpointHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (isBlockedHostOrIp(normalized)) {
    return false;
  }
  if (!VALID_HOSTNAME_REGEX.test(normalized)) {
    return false;
  }
  if (ALLOWED_EXACT_HOSTS.has(normalized)) {
    return true;
  }
  return ALLOWED_SUBDOMAIN_SUFFIXES.some(
    (suffix) =>
      normalized.endsWith(suffix) && normalized.length > suffix.length,
  );
}

const pushEndpointSchema = z
  .string()
  .trim()
  .min(1, "El endpoint de suscripción es requerido")
  .max(2048, "El endpoint de suscripción excede el largo máximo")
  .superRefine((value, ctx) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(value);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Endpoint de suscripción inválido",
      });
      return;
    }

    if (env.isDeployed) {
      if (parsedUrl.protocol !== "https:") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El endpoint push debe utilizar protocolo HTTPS",
        });
        return;
      }
      if (parsedUrl.username || parsedUrl.password) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El endpoint push no puede incluir credenciales",
        });
        return;
      }
      if (parsedUrl.port && parsedUrl.port !== "443") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Puerto no permitido en el endpoint push",
        });
        return;
      }
      if (!isAllowedPushEndpointHost(parsedUrl.hostname)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Dominio de servicio Push no permitido",
        });
      }
      return;
    }

    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Protocolo de endpoint inválido",
      });
    }
  });

const unsubscribeEndpointSchema = z
  .string()
  .trim()
  .min(1, "El endpoint de suscripción es requerido")
  .max(2048, "El endpoint de suscripción excede el largo máximo")
  .superRefine((value, ctx) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(value);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Endpoint de suscripción inválido",
      });
      return;
    }

    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Protocolo de endpoint inválido",
      });
    }
  });

export const pushSubscriptionSchema = z.object({
  body: z.object({
    endpoint: pushEndpointSchema,
    keys: z.object({
      p256dh: z
        .string()
        .trim()
        .min(1, "La clave p256dh es requerida")
        .max(512, "La clave p256dh excede el largo máximo"),
      auth: z
        .string()
        .trim()
        .min(1, "La clave auth es requerida")
        .max(256, "La clave auth excede el largo máximo"),
    }),
  }),
});

export const pushUnsubscribeSchema = z.object({
  body: z.object({
    endpoint: unsubscribeEndpointSchema,
  }),
});
