import { Request, Response } from "express";
import shiftExceptionService from "../services/shift-exception.service";
import { AuthRequest } from "../middleware/authentication.middleware";
import { checkPeriodLockRange } from "../middleware/period-lock.middleware";
import { TurnAssignmentModel } from "../models/turn-assignment.model";
import ReplacementModel from "../models/replacement.model";
import { ShiftExceptionModel } from "../models/shift-exception.model";

async function resolveStaffIdFromAssignment(
  assignmentId: string,
): Promise<string> {
  const [ta, rep] = await Promise.all([
    TurnAssignmentModel.findById(assignmentId).select("staffId").lean(),
    ReplacementModel.findById(assignmentId).select("id_entrante").lean(),
  ]);
  if (ta?.staffId) return ta.staffId.toString();
  if (rep?.id_entrante) return rep.id_entrante.toString();
  return "";
}

export const createException = async (req: Request, res: Response) => {
  try {
    const { assignment_id, date } = req.body;
    if (assignment_id && date) {
      const staffId = await resolveStaffIdFromAssignment(String(assignment_id));
      const allowed = await checkPeriodLockRange(
        req as AuthRequest,
        res,
        date,
        date,
        staffId,
      );
      if (!allowed) return;
    }

    const exception = await shiftExceptionService.createException(
      req.body,
      (req as AuthRequest).account,
    );
    res.json(exception);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error creating/updating exception",
    });
  }
};

export const getExceptions = async (req: Request, res: Response) => {
  try {
    const exceptions = await shiftExceptionService.getExceptions(req.query);
    res.json(exceptions);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error fetching exceptions",
    });
  }
};

export const getExceptionById = async (req: Request, res: Response) => {
  try {
    const exception = await shiftExceptionService.getExceptionById(req.params.id);
    res.json(exception);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error fetching exception",
    });
  }
};

export const deleteException = async (req: Request, res: Response) => {
  try {
    const existing = await ShiftExceptionModel.findById(req.params.id)
      .populate("assignment_id")
      .lean();

    if (existing) {
      const assignmentObj = existing.assignment_id as
        | { staffId?: unknown; id_entrante?: unknown }
        | null;
      const staffId = assignmentObj?.staffId
        ? String(assignmentObj.staffId)
        : assignmentObj?.id_entrante
          ? String(assignmentObj.id_entrante)
          : "";
      const allowed = await checkPeriodLockRange(
        req as AuthRequest,
        res,
        existing.date,
        existing.date,
        staffId,
      );
      if (!allowed) return;
    }

    await shiftExceptionService.deleteException(
      req.params.id,
      (req as AuthRequest).account,
    );
    res.json({ message: "Exception deleted successfully" });
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error deleting exception",
    });
  }
};
