import { Request, Response } from "express";
import { AuthRequest } from "../middleware/authentication.middleware";
import { checkPeriodLockRange } from "../middleware/period-lock.middleware";
import turnAssignmentService from "../services/turn-assignment.service";
import { TurnAssignmentModel } from "../models/turn-assignment.model";

export const createAssignment = async (req: Request, res: Response) => {
  try {
    const { staffId, start_date, end_date } = req.body;

    // Verificación de Período Cerrado en todo el rango
    const allowed = await checkPeriodLockRange(
      req as AuthRequest,
      res,
      start_date,
      end_date || start_date,
      staffId,
    );
    if (!allowed) return;

    const userRoleLevel = (req as AuthRequest).staff?.roleId?.level || 0;
    const assignment = await turnAssignmentService.createAssignment(
      req.body,
      (req as AuthRequest).account,
      userRoleLevel,
    );
    res.json(assignment);
  } catch (error: unknown) {
    const err = error as {
      statusCode?: number;
      status?: number;
      message?: string;
      context?: { overlapId?: unknown };
    };
    const statusCode = err.statusCode || err.status || 500;
    const errorResponse: Record<string, unknown> = {
      success: false,
      message: err.message || "Error creating assignment",
    };
    if (err.context?.overlapId) {
      errorResponse.overlapId = err.context.overlapId;
    }
    res.status(statusCode).json(errorResponse);
  }
};

export const getAssignments = async (req: Request, res: Response) => {
  try {
    const filters: Record<string, unknown> = {};
    const staffId = (req.query.staffId || req.query.user_id) as string;
    if (staffId) filters.staffId = staffId;
    if (req.query.service) filters.service = req.query.service;

    const assignments = await turnAssignmentService.getAssignments(filters);
    res.json(assignments);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error fetching assignments",
    });
  }
};

export const getAssignmentById = async (req: Request, res: Response) => {
  try {
    const assignment = await turnAssignmentService.getAssignmentById(req.params.id);
    res.json(assignment);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error fetching assignment",
    });
  }
};

export const updateAssignment = async (req: Request, res: Response) => {
  try {
    const existing = await TurnAssignmentModel.findById(req.params.id).populate({
      path: "staffId",
      select: "_id",
    });

    if (existing) {
      const existingStaff = existing.staffId as { _id?: unknown } | unknown;
      const staffId =
        req.body.staffId ||
        (existingStaff && typeof existingStaff === "object" && "_id" in existingStaff
          ? String((existingStaff as { _id: unknown })._id)
          : String(existingStaff || ""));

      const origAllowed = await checkPeriodLockRange(
        req as AuthRequest,
        res,
        existing.start_date,
        existing.end_date || existing.start_date,
        staffId,
      );
      if (!origAllowed) return;

      if (req.body.start_date || req.body.end_date) {
        const newAllowed = await checkPeriodLockRange(
          req as AuthRequest,
          res,
          req.body.start_date || existing.start_date,
          req.body.end_date || existing.end_date || existing.start_date,
          staffId,
        );
        if (!newAllowed) return;
      }
    }

    const userRoleLevel = (req as AuthRequest).staff?.roleId?.level || 0;
    const assignment = await turnAssignmentService.updateAssignment(
      req.params.id,
      req.body,
      userRoleLevel,
    );
    res.json(assignment);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error updating assignment",
    });
  }
};

export const deleteAssignment = async (req: Request, res: Response) => {
  try {
    const existing = await TurnAssignmentModel.findById(req.params.id).populate({
      path: "staffId",
      select: "_id",
    });

    if (existing) {
      const existingStaff = existing.staffId as { _id?: unknown } | unknown;
      const staffId =
        existingStaff && typeof existingStaff === "object" && "_id" in existingStaff
          ? String((existingStaff as { _id: unknown })._id)
          : String(existingStaff || "");

      const allowed = await checkPeriodLockRange(
        req as AuthRequest,
        res,
        existing.start_date,
        existing.end_date || existing.start_date,
        staffId,
      );
      if (!allowed) return;
    }

    const userRoleLevel = (req as AuthRequest).staff?.roleId?.level || 0;
    await turnAssignmentService.deleteAssignment(req.params.id, userRoleLevel);
    res.json({ message: "Assignment deleted successfully" });
  } catch (error: unknown) {
    const err = error as { statusCode?: number; status?: number; message?: string };
    const statusCode = err.statusCode || err.status || 500;
    res.status(statusCode).json({
      success: false,
      message: err.message || "Error deleting assignment",
    });
  }
};
