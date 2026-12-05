import { NextFunction, Response } from "express";
import { AuthRequest } from "../middleware/authentication.middleware";
import alertService from "../services/alert.service";

function extractUserContext(req: AuthRequest): { staffId?: string; isAdmin: boolean } {
  const role = req.staff?.roleId as { level?: number; code?: string } | undefined;
  const isAdmin = role?.level === 100 || role?.code === "ADMIN";
  const staffId = req.staff?._id?.toString() || (req.staff as { id?: string } | undefined)?.id;
  return { staffId, isAdmin };
}

export const getAlertsHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const serviceId = req.query.serviceId as string | undefined;
    const status = req.query.status as string | undefined;

    const data = await alertService.getAlerts({
      serviceId,
      status,
      user: extractUserContext(req),
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
};

export const acknowledgeAlertHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { id } = req.params;
    const alert = await alertService.acknowledgeAlert(id, extractUserContext(req));

    return res.status(200).json({
      success: true,
      data: alert,
    });
  } catch (error) {
    next(error);
  }
};

export const resolveAlertHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { id } = req.params;
    const { resolutionNote } = req.body;
    const alert = await alertService.resolveAlert(
      id,
      resolutionNote,
      extractUserContext(req),
    );

    return res.status(200).json({
      success: true,
      data: alert,
    });
  } catch (error) {
    next(error);
  }
};
