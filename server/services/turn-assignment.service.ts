import { TurnAssignmentModel } from "../models/turn-assignment.model";
import auditService from "../services/audit.service";
import TurnType from "../models/turn-type.model";
import notificationService from "../services/notification.service";
import { AppError } from "../errors/app-error";
import { escapeRegex } from "../utils/regex";
import Staff from "../models/staff.model";
import logger from "../config/logger.config";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";

/**
 * Servicio para gestionar Asignaciones de Turnos (Snapshotting, Overlaps).
 */

async function validateTargetStaff(
  staffId: string,
  userRoleLevel: number,
  hierarchyMessage: string,
) {
  const targetStaff = await Staff.findById(staffId).populate("roleId");
  if (!targetStaff || (targetStaff as { isDeleted?: boolean }).isDeleted) {
    throw new AppError(404, "Funcionario no encontrado");
  }
  if ((targetStaff as { contractType?: string }).contractType === "HONORARIO") {
    throw new AppError(
      400,
      "Los funcionarios con contrato HONORARIO no pueden tener asignaciones fijas (TurnAssignment)",
    );
  }
  const targetRole = targetStaff.roleId as { level?: number } | undefined;
  if (targetRole && typeof targetRole.level === "number" && userRoleLevel <= targetRole.level) {
    throw new AppError(403, hierarchyMessage);
  }
  return targetStaff;
}

function buildOverlapQuery(
  staffId: string,
  newStart: Date,
  newEnd: Date,
  excludeId?: string,
) {
  const query: Record<string, unknown> = {
    staffId,
    $or: [
      {
        start_date: { $lte: newEnd },
        end_date: { $ne: null, $gte: newStart },
      },
      {
        end_date: null,
        start_date: { $lte: newEnd },
      },
    ],
  };
  if (excludeId) {
    query._id = { $ne: excludeId };
  }
  return query;
}

async function createAssignment(
  payload: any,
  currentUser: any,
  userRoleLevel: number,
) {
  const { staffId, turn_type, start_date, end_date } = payload;

  await validateTargetStaff(
    staffId,
    userRoleLevel,
    "No tienes jerarquía suficiente para asignar turnos a este funcionario",
  );

  const turnTypeDoc = await TurnType.findOne({
    nombre: { $regex: new RegExp(`^${escapeRegex(turn_type)}$`, "i") },
    deleted_at: null,
  });

  if (!turnTypeDoc) {
    throw new AppError(404, "Tipo de turno no encontrado o eliminado");
  }

  const newStart = new Date(start_date);
  const newEnd = end_date ? new Date(end_date) : new Date(9999, 11, 31);

  const existingOverlap = await TurnAssignmentModel.findOne(
    buildOverlapQuery(staffId, newStart, newEnd),
  );

  if (existingOverlap) {
    throw new AppError(
      409,
      "El funcionario ya tiene un turno asignado que se traslapa con estas fechas.",
      { overlapId: existingOverlap._id },
    );
  }

  const assignmentPayload = {
    ...payload,
    turn_type: turnTypeDoc._id,
    snapshot_secuencia: turnTypeDoc.toObject().secuencia.map((item: any) => {
      const { color, ...rest } = item;
      return rest;
    }),
  };

  const assignment = await TurnAssignmentModel.create(assignmentPayload);
  await assignment.populate("staffId", "firstName lastName rut");

  if (currentUser) {
    const populatedStaff = assignment.staffId as any;
    await auditService.logAction(
      AUDIT_ACTIONS.CREAR,
      AUDIT_MODULES.TURNOS_ACTUALES,
      currentUser,
      `Asignación de turno creada para ${populatedStaff.firstName} ${populatedStaff.lastName} (${turn_type})`,
      {
        assignment_id: assignment._id,
        target_staffId: populatedStaff._id,
        turn_type: assignment.turn_type,
        start_date: assignment.start_date,
        end_date: assignment.end_date,
      },
      assignment._id.toString(),
    );
  }

  notificationService
    .notifyShiftAssignment({
      ...assignment.toObject(),
      staffId: assignment.staffId,
      turn_type_name: turnTypeDoc.nombre,
    })
    .catch((err) =>
      logger.error("Error sending WhatsApp notification:", err),
    );

  if (assignment.service) {
    const dashboardService = (await import("./dashboard.service")).default;
    await dashboardService.invalidateDashboardCache(assignment.service.toString());
    const populatedStaff = assignment.staffId as any;
    const targetId = populatedStaff?._id?.toString() || populatedStaff?.toString();
    if (targetId) {
      const alertService = (await import("./alert.service")).default;
      alertService
        .evaluateForStaff(targetId, assignment.service.toString(), assignment.start_date)
        .catch((err) => logger.error("Error evaluating alerts:", err));
    }
  }

  return assignment;
}

async function getAssignments(filters: any) {
  return await TurnAssignmentModel.find(filters)
    .populate({
      path: "staffId",
      select: "firstName lastName rut positionId",
      populate: { path: "positionId", select: "name" },
    })
    .sort({ start_date: 1 })
    .lean();
}

async function getAssignmentById(id: string) {
  const assignment = await TurnAssignmentModel.findById(id).populate("staffId");
  if (!assignment) {
    throw new AppError(404, "Assignment not found");
  }
  return assignment;
}

async function updateAssignment(
  id: string,
  payload: any,
  userRoleLevel: number,
) {
  const assignmentToUpdate = await TurnAssignmentModel.findById(id).populate({
    path: "staffId",
    populate: { path: "roleId" },
  });
  if (!assignmentToUpdate) throw new AppError(404, "Assignment not found");

  const currentTargetStaff = assignmentToUpdate.staffId as any;
  if (currentTargetStaff && currentTargetStaff.roleId) {
    const targetRole = currentTargetStaff.roleId as any;
    if (userRoleLevel <= targetRole.level) {
      throw new AppError(
        403,
        "No tienes jerarquía suficiente para modificar los turnos de este funcionario",
      );
    }
  }

  if (payload.staffId) {
    await validateTargetStaff(
      payload.staffId,
      userRoleLevel,
      "No tienes jerarquía suficiente para reasignar turnos a este funcionario",
    );
  }

  if (payload.start_date || payload.end_date || payload.staffId) {
    const effectiveStaffId =
      payload.staffId ||
      currentTargetStaff?._id?.toString() ||
      currentTargetStaff?.toString();
    const effectiveStart = new Date(
      payload.start_date || assignmentToUpdate.start_date,
    );
    const effectiveEnd = new Date(
      payload.end_date || assignmentToUpdate.end_date || new Date(9999, 11, 31),
    );

    if (effectiveStaffId) {
      const overlap = await TurnAssignmentModel.findOne(
        buildOverlapQuery(effectiveStaffId, effectiveStart, effectiveEnd, id),
      );
      if (overlap) {
        throw new AppError(
          409,
          "El funcionario ya tiene un turno asignado que se traslapa con estas fechas.",
          { overlapId: overlap._id },
        );
      }
    }
  }

  const previousService = assignmentToUpdate.service?.toString();

  const assignment = await TurnAssignmentModel.findByIdAndUpdate(
    id,
    payload,
    { new: true },
  ).populate("staffId");

  if (!assignment) {
    throw new AppError(404, "Assignment not found");
  }

  const newService = assignment.service?.toString();
  if (previousService || newService) {
    const dashboardService = (await import("./dashboard.service")).default;
    if (previousService && previousService !== newService) {
      await dashboardService.invalidateDashboardCache(previousService);
    }
    if (newService) {
      await dashboardService.invalidateDashboardCache(newService);
      const populatedStaff = assignment.staffId as any;
      const targetId =
        populatedStaff?._id?.toString() || populatedStaff?.toString();
      if (targetId) {
        const alertService = (await import("./alert.service")).default;
        alertService
          .evaluateForStaff(targetId, newService, assignment.start_date)
          .catch((err) => logger.error("Error evaluating alerts:", err));
      }
    }
  }

  return assignment;
}

async function deleteAssignment(id: string, userRoleLevel: number) {
  const assignmentToDelete = await TurnAssignmentModel.findById(id).populate({
    path: "staffId",
    populate: { path: "roleId" },
  });
  if (!assignmentToDelete) throw new AppError(404, "Assignment not found");

  const targetStaff = assignmentToDelete.staffId as any;
  if (targetStaff && targetStaff.roleId) {
    const targetRole = targetStaff.roleId as any;
    if (userRoleLevel <= targetRole.level) {
      throw new AppError(
        403,
        "No tienes jerarquía suficiente para eliminar los turnos de este funcionario",
      );
    }
  }
  const assignment = await TurnAssignmentModel.findByIdAndDelete(id);
  if (!assignment) {
    throw new AppError(404, "Assignment not found");
  }

  if (assignment.service) {
    const dashboardService = (await import("./dashboard.service")).default;
    await dashboardService.invalidateDashboardCache(assignment.service.toString());
  }

  return assignment;
}

export default {
  createAssignment,
  getAssignments,
  getAssignmentById,
  updateAssignment,
  deleteAssignment,
};
