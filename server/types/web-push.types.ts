export type WebPushEventType =
  | "shift_assigned"
  | "shift_reminder"
  | "shift_cancelled"
  | "new_offer"
  | "offer_finalized";

export interface WebPushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  data: {
    url: string;
    type: WebPushEventType;
  };
}

export interface PushSubscriptionDTO {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface SendWebPushOptions {
  serviceId?: string;
  now?: Date | string;
}

export interface WebPushSendResult {
  sent: number;
  failed: number;
  pruned: number;
  skipped: boolean;
  reason?: string;
}
