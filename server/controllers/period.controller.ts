import { Response } from "express";
import { AuthRequest } from "../middleware/authentication.middleware";
import periodService from "../services/period.service";
import { getChileMonthYear } from "../utils/date.util";

/**
 * GET /periods?month=&year=
 * Devuelve el período del mes solicitado (o el actual en America/Santiago si no se especifica).
 */
export const getPeriod = async (req: AuthRequest, res: Response) => {
  try {
    const defaults = getChileMonthYear();
    const month = Number(req.query.month) || defaults.month;
    const year = Number(req.query.year) || defaults.year;
    const period = await periodService.getPeriod(month, year);
    res.json(period);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error al obtener período",
    });
  }
};

/**
 * PUT /periods/close
 * Cierra globalmente el período. Costo O(1).
 */
export const closePeriod = async (req: AuthRequest, res: Response) => {
  try {
    const { month, year } = req.body;
    const staffId = req.staff?._id?.toString();
    const period = await periodService.closePeriod(
      month,
      year,
      req.account,
      staffId,
    );
    res.json(period);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error al cerrar período",
    });
  }
};

/**
 * POST /periods/:id/exceptions
 * Agrega un funcionario a la lista de excepciones (unlockedUsers).
 */
export const addException = async (req: AuthRequest, res: Response) => {
  try {
    const targetStaffId = req.body.staffId || req.body.userId;
    const period = await periodService.addException(
      req.params.id,
      targetStaffId,
      req.account,
    );
    res.json(period);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error al agregar excepción",
    });
  }
};

/**
 * DELETE /periods/:id/exceptions/:staffId
 * Revoca la excepción de un funcionario (lo sella nuevamente).
 */
export const removeException = async (req: AuthRequest, res: Response) => {
  try {
    const { staffId } = req.params;
    const period = await periodService.removeException(
      req.params.id,
      staffId,
      req.account,
    );
    res.json(period);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error al revocar excepción",
    });
  }
};
