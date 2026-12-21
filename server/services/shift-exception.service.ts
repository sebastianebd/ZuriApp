import { ShiftExceptionModel } from "../models/shift-exception.model";
import { TurnAssignmentModel } from "../models/turn-assignment.model";
import ReplacementModel from "../models/replacement.model";
import auditService from "../services/audit.service";
import socketService from "../services/socket.service";
import { AppError } from "../errors/app-error";
import logger from "../config/logger.config";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";

function extractStaffId(ref: unknown): string {
  if (!ref) return "";
  if (typeof ref === "object" && ref !== null && "_id" in ref) {
    const id = (ref as { _id?: { toString(): string } })._id;
    return id ? id.toString() : "";
  }
  return String(ref);
}

/**
 * Servicio para gestionar Excepciones de Turno (Polymorphic: Asignaciones o Reemplazos).
 */

async function createException(payload: any, currentUser: any) {
  const {
    assignment_id,
    date,
    original_type,
    override_type,
    reason,
    created_by,
  } = payload;

  if (original_type === override_type) {
    throw new AppError(400, "El turno original y el nuevo no pueden ser iguales (excepción redundante).");
  }

  let assignment_model = "TurnAssignment";
  const [turnAssignment, replacement] = await Promise.all([
    TurnAssignmentModel.findById(assignment_id),
    ReplacementModel.findById(assignment_id),
  ]);

  if (turnAssignment) {
    assignment_model = "TurnAssignment";
  } else if (replacement) {
    assignment_model = "Replacement";
  } else {
    throw new AppError(404, "Assignment not found in TurnAssignment or Replacement");
  }

  const authorId = created_by || currentUser?._id;

  const exception = await ShiftExceptionModel.findOneAndUpdate(
    { assignment_id, date: new Date(date) },
    {
      assignment_model,
      original_type,
      override_type,
      reason,
      created_by: authorId,
      created_at: new Date(),
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).populate({ path: "assignment_id" });

  await exception.populate("created_by", "firstName lastName");

  if (exception.assignment_model === "TurnAssignment") {
    await exception.populate({
      path: "assignment_id.staffId",
      select: "firstName lastName roleId positionId",
      model: "Staff",
    });
  } else if (exception.assignment_model === "Replacement") {
    await exception.populate({
      path: "assignment_id.id_entrante",
      select: "firstName lastName roleId positionId",
      model: "Staff",
    });
  }

  if (currentUser) {
    let targetName = "Desconocido";
    const assignment: any = exception.assignment_id;

    if (exception.assignment_model === "Replacement") {
      targetName = `${assignment.nombre_entrante} ${assignment.apellido_entrante}`;
    } else {
      const u = assignment.staffId;
      if (u) {
        targetName = `${u.firstName} ${u.lastName}`;
      }
    }

    const formattedDate = new Date(date).toLocaleDateString("es-CL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    });

    await auditService.logAction(
      AUDIT_ACTIONS.MODIFICAR,
      AUDIT_MODULES.EXCEPCIONES_TURNO,
      currentUser,
      `Se modificó el turno de ${targetName} (Cambios: turno: ${original_type} -> ${override_type} para el día ${formattedDate})`,
      {
        exception_id: exception._id,
        assignment_id: assignment_id,
        assignment_model,
        date: new Date(date),
        original_type,
        override_type,
        reason,
      },
      exception._id.toString()
    );
  }

  if (exception.assignment_id) {
    let targetId = "";
    const assignment: any = exception.assignment_id;

    if (exception.assignment_model === "TurnAssignment" && assignment.staffId) {
      targetId = extractStaffId(assignment.staffId);
    } else if (exception.assignment_model === "Replacement" && assignment.id_entrante) {
      targetId = extractStaffId(assignment.id_entrante);
    }

    if (targetId) {
      socketService.emitTurnUpdate(targetId);
    }
  }

  const relatedService =
    (turnAssignment as any)?.service || (replacement as any)?.servicio;
  if (relatedService) {
    const dashboardService = (await import("./dashboard.service")).default;
    await dashboardService.invalidateDashboardCache(relatedService.toString());
    let targetStaffId = "";
    const assignmentObj: any = exception.assignment_id;
    if (exception.assignment_model === "TurnAssignment" && assignmentObj?.staffId) {
      targetStaffId = extractStaffId(assignmentObj.staffId);
    } else if (exception.assignment_model === "Replacement" && assignmentObj?.id_entrante) {
      targetStaffId = extractStaffId(assignmentObj.id_entrante);
    }
    if (targetStaffId) {
      const alertService = (await import("./alert.service")).default;
      alertService
        .evaluateForStaff(targetStaffId, relatedService.toString(), new Date(date))
        .catch((err) => logger.error("Error evaluating alerts:", err));
    }
  }

  return exception;
}

async function getExceptions(filters: any) {
  const { assignment_id, start_date, end_date } = filters;

  const query: any = {};
  if (assignment_id) query.assignment_id = assignment_id;
  if (start_date && end_date) {
    const startStr = (start_date as string).includes('T') ? (start_date as string).split('T')[0] : (start_date as string);
    const endStr = (end_date as string).includes('T') ? (end_date as string).split('T')[0] : (end_date as string);

    query.date = {
      $gte: new Date(`${startStr}T00:00:00.000Z`),
      $lte: new Date(`${endStr}T23:59:59.999Z`),
    };
  }

  const exceptions = await ShiftExceptionModel.find(query)
    .populate("created_by", "firstName lastName")
    .populate({ path: "assignment_id" })
    .sort({ date: 1 })
    .lean();

  const turnAssignmentExceptions = exceptions.filter(
    (e) => e.assignment_model === "TurnAssignment"
  );

  if (turnAssignmentExceptions.length > 0) {
    await ShiftExceptionModel.populate(turnAssignmentExceptions, {
      path: "assignment_id.staffId",
      select: "firstName lastName roleId positionId",
      model: "Staff",
    });
  }

  const replacementExceptions = exceptions.filter(
    (e) => e.assignment_model === "Replacement"
  );

  if (replacementExceptions.length > 0) {
    await ShiftExceptionModel.populate(replacementExceptions, {
      path: "assignment_id.id_entrante",
      select: "firstName lastName roleId positionId",
      model: "Staff",
    });
  }

  return exceptions;
}

async function getExceptionById(id: string) {
  const exception = await ShiftExceptionModel.findById(id)
    .populate("assignment_id")
    .populate("created_by", "firstName lastName");

  if (!exception) {
    throw new AppError(404, "Exception not found");
  }
  return exception;
}

async function deleteException(id: string, currentUser: any) {
  const exception = await ShiftExceptionModel.findById(id).populate("assignment_id");

  if (!exception) {
    throw new AppError(404, "Exception not found");
  }

  if (exception.assignment_model === "TurnAssignment") {
    await exception.populate({
      path: "assignment_id.staffId",
      select: "firstName lastName",
      model: "Staff",
    });
  }

  if (currentUser) {
    let targetName = "Desconocido";
    const assignment: any = exception.assignment_id;

    if (exception.assignment_model === "Replacement") {
      targetName = `${assignment.nombre_entrante} ${assignment.apellido_entrante}`;
    } else {
      const u = assignment?.staffId;
      if (u) targetName = `${u.firstName} ${u.lastName}`;
    }

    const formattedDate = new Date(exception.date).toLocaleDateString("es-CL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    });

    await auditService.logAction(
      AUDIT_ACTIONS.MODIFICAR,
      AUDIT_MODULES.EXCEPCIONES_TURNO,
      currentUser,
      `Se modificó el turno de ${targetName} (Cambios: turno: ${exception.override_type} -> ${exception.original_type} para el día ${formattedDate})`,
      {
        exception_id: exception._id,
        assignment_id: exception.assignment_id,
        date: exception.date,
        reverted_override: exception.override_type,
        restored_original: exception.original_type,
        reason: exception.reason,
      },
      exception._id.toString()
    );
  }

  await ShiftExceptionModel.findByIdAndDelete(id);

  const relatedService =
    (exception.assignment_id as any)?.service ||
    (exception.assignment_id as any)?.servicio;
  if (relatedService) {
    const dashboardService = (await import("./dashboard.service")).default;
    await dashboardService.invalidateDashboardCache(relatedService.toString());

    let targetStaffId = "";
    const assignmentObj: any = exception.assignment_id;
    if (
      exception.assignment_model === "TurnAssignment" &&
      assignmentObj?.staffId
    ) {
      const staff = assignmentObj.staffId;
      targetStaffId = staff._id ? staff._id.toString() : staff.toString();
    } else if (
      exception.assignment_model === "Replacement" &&
      assignmentObj?.id_entrante
    ) {
      targetStaffId = assignmentObj.id_entrante.toString();
    }

    if (targetStaffId) {
      const alertService = (await import("./alert.service")).default;
      alertService
        .evaluateForStaff(
          targetStaffId,
          relatedService.toString(),
          new Date(exception.date),
        )
        .catch((err) =>
          logger.error("Error evaluating alerts on deleteException:", err),
        );
    }
  }
}

export default {
  createException,
  getExceptions,
  getExceptionById,
  deleteException,
};
