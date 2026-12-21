import { NextFunction, Request, Response } from "express";
import publicService from "../services/public.service";

export const getPublicUserShifts = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { userId, month, year } = req.query;

    const data = await publicService.getPublicUserShifts(
      String(userId),
      month ? String(month) : undefined,
      year ? String(year) : undefined,
    );

    return res.json(data);
  } catch (error) {
    next(error);
  }
};
