import { NextFunction, Response } from "express";
import dashboardService from "../services/dashboard.service";
import { AuthRequest } from "../middleware/authentication.middleware";
import { getChileMonthYear } from "../utils/date.util";

export const getServiceKPIsHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { serviceId } = req.params;
    const chileNow = getChileMonthYear();
    const month =
      req.query.month !== undefined
        ? Number(req.query.month)
        : chileNow.month;
    const year =
      req.query.year !== undefined
        ? Number(req.query.year)
        : chileNow.year;

    const accountStaffId = req.staff?._id?.toString();
    const staffRole = req.staff?.roleId;
    const bypassCache = req.query.refresh === "true";

    const kpis = await dashboardService.getServiceKPIs(
      serviceId,
      month,
      year,
      accountStaffId,
      staffRole,
      bypassCache,
    );

    return res.status(200).json({
      success: true,
      data: kpis,
    });
  } catch (error) {
    next(error);
  }
};
