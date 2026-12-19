import { Request, Response, NextFunction } from "express";
import { AppError } from "../errors/app-error";
import webPushService from "../services/web-push.service";
import type { PushSubscriptionDTO } from "../types/web-push.types";

const getAuthenticatedStaffId = (req: Request): string => {
  const staff = req.staff as { _id?: { toString(): string } } | undefined;
  const staffId = staff?._id?.toString();
  if (!staffId) {
    throw new AppError(401, "Sesión expirada o no autorizada");
  }
  return staffId;
};

export const getVapidPublicKeyHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    getAuthenticatedStaffId(req);
    const publicKey = webPushService.getVapidPublicKey();
    return res.status(200).json({
      success: true,
      data: { publicKey },
    });
  } catch (error) {
    next(error);
  }
};

export const subscribePushHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const staffId = getAuthenticatedStaffId(req);
    const { endpoint, keys } = req.body as PushSubscriptionDTO;
    await webPushService.subscribe(staffId, { endpoint, keys });
    return res.status(200).json({
      success: true,
      message: "Suscripción registrada",
    });
  } catch (error) {
    next(error);
  }
};

export const unsubscribePushHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const staffId = getAuthenticatedStaffId(req);
    const { endpoint } = req.body as { endpoint: string };
    await webPushService.unsubscribe(staffId, endpoint);
    return res.status(200).json({
      success: true,
      message: "Suscripción eliminada",
    });
  } catch (error) {
    next(error);
  }
};

export default {
  getVapidPublicKeyHandler,
  subscribePushHandler,
  unsubscribePushHandler,
};
