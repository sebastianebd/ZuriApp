import * as webpush from "web-push";
import * as Sentry from "@sentry/node";
import Staff, { IStaff } from "../models/staff.model";
import env from "../config/env.config";
import logger from "../config/logger.config";
import { isWithinQuietHoursChile } from "../utils/date.util";
import type {
  PushSubscriptionDTO,
  SendWebPushOptions,
  WebPushEventType,
  WebPushPayload,
  WebPushSendResult,
} from "../types/web-push.types";

const MAX_PUSH_SUBSCRIPTIONS_PER_STAFF = 5;
const WEB_PUSH_TIMEOUT_MS = 10_000;

interface WebPushLikeError {
  statusCode?: number;
  message?: string;
}

type StaffPushProjection = Pick<
  IStaff,
  "isActive" | "isDeleted" | "notificationPreferences" | "pushSubscriptions"
>;

function getWebPushStatusCode(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "statusCode" in error) {
    const code = (error as WebPushLikeError).statusCode;
    return typeof code === "number" ? code : undefined;
  }
  return undefined;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function safeEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return "invalid-endpoint";
  }
}

function sanitizePayload(payload: WebPushPayload): WebPushPayload {
  const safeUrl =
    typeof payload.data?.url === "string" &&
    payload.data.url.startsWith("/portal/")
      ? payload.data.url
      : "/portal/home";

  const sanitized: WebPushPayload = {
    title: payload.title,
    body: payload.body,
    data: {
      url: safeUrl,
      type: payload.data.type,
    },
  };

  if (payload.icon) sanitized.icon = payload.icon;
  if (payload.badge) sanitized.badge = payload.badge;
  if (payload.tag) sanitized.tag = payload.tag;

  return sanitized;
}

function evaluateDeliveryRules(
  staff: StaffPushProjection,
  eventType: WebPushEventType,
  options?: SendWebPushOptions,
): { allowed: boolean; reason?: string } {
  const prefs = staff.notificationPreferences;

  const isQuietNow = (): boolean => {
    const qh = prefs?.quietHours;
    if (qh?.enabled === false) {
      return false;
    }
    return isWithinQuietHoursChile(
      qh?.start ?? "22:00",
      qh?.end ?? "07:00",
      options?.now,
    );
  };

  switch (eventType) {
    case "shift_assigned":
      // Obligatorio, ignora Quiet Hours
      return { allowed: true };

    case "shift_cancelled":
      if (prefs?.shiftChanges === false) {
        return { allowed: false, reason: "preference_disabled" };
      }
      // Ignora Quiet Hours si shiftChanges !== false
      return { allowed: true };

    case "shift_reminder":
      if (prefs?.shiftReminders === false) {
        return { allowed: false, reason: "preference_disabled" };
      }
      if (isQuietNow()) {
        return { allowed: false, reason: "quiet_hours" };
      }
      return { allowed: true };

    case "new_offer": {
      if (prefs?.openCallsEnabled === false) {
        return { allowed: false, reason: "preference_disabled" };
      }
      if (
        options?.serviceId &&
        Array.isArray(prefs?.preferredServices) &&
        prefs.preferredServices.length > 0
      ) {
        const targetServiceId = options.serviceId.toString();
        const matchesPreferred = prefs.preferredServices.some(
          (svcId) => svcId.toString() === targetServiceId,
        );
        if (!matchesPreferred) {
          return { allowed: false, reason: "service_not_preferred" };
        }
      }
      if (isQuietNow()) {
        return { allowed: false, reason: "quiet_hours" };
      }
      return { allowed: true };
    }

    case "offer_finalized":
      if (prefs?.openCallsEnabled === false) {
        return { allowed: false, reason: "preference_disabled" };
      }
      if (isQuietNow()) {
        return { allowed: false, reason: "quiet_hours" };
      }
      return { allowed: true };

    default:
      return { allowed: false, reason: "unknown_event_type" };
  }
}

export class WebPushService {
  private configuredVapidSignature: string | null = null;

  getVapidPublicKey(): string {
    return env.VAPID_PUBLIC_KEY;
  }

  private ensureVapidConfigured(): boolean {
    const publicKey = env.VAPID_PUBLIC_KEY;
    const privateKey = env.VAPID_PRIVATE_KEY;
    const subject = env.VAPID_SUBJECT;

    if (!publicKey || !privateKey || !subject) {
      logger.warn(
        "[WebPush] Llaves VAPID no configuradas; se omite envío real de Web Push.",
      );
      return false;
    }

    const signature = `${subject}|${publicKey}|${privateKey}`;
    if (this.configuredVapidSignature !== signature) {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.configuredVapidSignature = signature;
    }

    return true;
  }

  async subscribe(
    staffId: string,
    subscription: PushSubscriptionDTO,
  ): Promise<void> {
    await Staff.updateOne(
      { _id: staffId, isDeleted: false },
      {
        $pull: {
          pushSubscriptions: { endpoint: subscription.endpoint },
        },
      },
    );

    await Staff.updateOne(
      { _id: staffId, isDeleted: false },
      {
        $push: {
          pushSubscriptions: {
            $each: [
              {
                endpoint: subscription.endpoint,
                keys: {
                  p256dh: subscription.keys.p256dh,
                  auth: subscription.keys.auth,
                },
                createdAt: new Date(),
              },
            ],
            $slice: -MAX_PUSH_SUBSCRIPTIONS_PER_STAFF,
          },
        },
      },
    );
  }

  async unsubscribe(staffId: string, endpoint: string): Promise<void> {
    await Staff.updateOne(
      { _id: staffId, isDeleted: false },
      {
        $pull: {
          pushSubscriptions: { endpoint },
        },
      },
    );
  }

  async sendToStaff(
    staffId: string,
    payload: WebPushPayload,
    options?: SendWebPushOptions,
  ): Promise<WebPushSendResult> {
    try {
      const staff = await Staff.findOne({
        _id: staffId,
        isDeleted: false,
        isActive: true,
      })
        .select("+pushSubscriptions notificationPreferences isActive isDeleted")
        .lean<StaffPushProjection | null>();

      if (!staff) {
        return {
          sent: 0,
          failed: 0,
          pruned: 0,
          skipped: true,
          reason: "staff_not_found",
        };
      }

      const sanitizedPayload = sanitizePayload(payload);
      const evaluation = evaluateDeliveryRules(
        staff,
        sanitizedPayload.data.type,
        options,
      );
      if (!evaluation.allowed) {
        return {
          sent: 0,
          failed: 0,
          pruned: 0,
          skipped: true,
          reason: evaluation.reason,
        };
      }

      const subscriptions = staff.pushSubscriptions ?? [];
      if (subscriptions.length === 0) {
        return {
          sent: 0,
          failed: 0,
          pruned: 0,
          skipped: true,
          reason: "no_subscriptions",
        };
      }

      if (env.isLocal && !env.ALLOW_REAL_EXTERNAL_APIS) {
        logger.info(
          `[WebPush][MOCK] Simulado para staff ${staffId} (${subscriptions.length} suscripción(es)) tipo=${sanitizedPayload.data.type} url=${sanitizedPayload.data.url}`,
        );
        return {
          sent: subscriptions.length,
          failed: 0,
          pruned: 0,
          skipped: false,
          reason: "mock_local",
        };
      }

      if (!this.ensureVapidConfigured()) {
        return {
          sent: 0,
          failed: 0,
          pruned: 0,
          skipped: true,
          reason: "vapid_not_configured",
        };
      }

      const serializedPayload = JSON.stringify(sanitizedPayload);
      const expiredEndpoints: string[] = [];
      let sent = 0;
      let failed = 0;
      let pruned = 0;

      for (const sub of subscriptions) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth,
              },
            },
            serializedPayload,
            { timeout: WEB_PUSH_TIMEOUT_MS },
          );
          sent += 1;
        } catch (error: unknown) {
          const statusCode = getWebPushStatusCode(error);
          const endpointHost = safeEndpointHost(sub.endpoint);

          if (statusCode === 410 || statusCode === 404) {
            expiredEndpoints.push(sub.endpoint);
            pruned += 1;
            logger.info(
              `[WebPush] Suscripción expirada (${statusCode}) marcada para poda en staff ${staffId} (host=${endpointHost})`,
            );
          } else {
            failed += 1;
            logger.error(
              `[WebPush] Fallo enviando push a staff ${staffId} (status=${statusCode ?? "unknown"}, host=${endpointHost}): ${getErrorMessage(error)}`,
            );
            Sentry.captureException(error, {
              tags: {
                module: "web-push",
                eventType: sanitizedPayload.data.type,
              },
              extra: {
                staffId,
                statusCode,
                endpointHost,
              },
            });
          }
        }
      }

      if (expiredEndpoints.length > 0) {
        await Staff.updateOne(
          { _id: staffId },
          {
            $pull: {
              pushSubscriptions: { endpoint: { $in: expiredEndpoints } },
            },
          },
        );
      }

      return {
        sent,
        failed,
        pruned,
        skipped: false,
      };
    } catch (error: unknown) {
      logger.error(
        `[WebPush] Error inesperado enviando push a staff ${staffId}: ${getErrorMessage(error)}`,
      );
      Sentry.captureException(error, {
        tags: {
          module: "web-push",
          eventType: payload.data.type,
        },
        extra: { staffId },
      });
      return {
        sent: 0,
        failed: 1,
        pruned: 0,
        skipped: false,
        reason: "unexpected_error",
      };
    }
  }
}

const webPushService = new WebPushService();
export default webPushService;
