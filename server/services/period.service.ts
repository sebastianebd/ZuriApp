import mongoose from "mongoose";
import Period from "../models/period.model";
import ReportSnapshot from "../models/report-snapshot.model";
import auditService from "../services/audit.service";
import { AppError } from "../errors/app-error";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";

/**
 * Servicio para gestionar los Períodos de reporte (cierre de mes y excepciones).
 */

async function getPeriod(month: number, year: number) {
  const period = await Period.findOne({ month, year }).lean();
  return period ?? { month, year, status: "OPEN", unlockedUsers: [] };
}

async function closePeriod(
  month: number,
  year: number,
  currentUser: unknown,
  staffId?: string,
) {
  if (!month || !year) {
    throw new AppError(400, "Se requieren month y year");
  }

  const period = await Period.findOneAndUpdate(
    { month, year },
    {
      $set: {
        status: "CLOSED",
        closedAt: new Date(),
        closedBy:
          staffId && mongoose.Types.ObjectId.isValid(staffId)
            ? new mongoose.Types.ObjectId(staffId)
            : undefined,
      },
      $setOnInsert: { unlockedUsers: [] },
    },
    { upsert: true, new: true },
  );

  if (currentUser) {
    await auditService.logAction(
      AUDIT_ACTIONS.CIERRE_MES,
      AUDIT_MODULES.PERIODOS,
      currentUser as any,
      `Período ${month}/${year} cerrado`,
      { period_id: period._id },
      period._id.toString(),
    );
  }

  return period;
}

async function addException(
  periodId: string,
  staffId: string,
  currentUser: unknown,
) {
  if (!staffId || !mongoose.Types.ObjectId.isValid(staffId)) {
    throw new AppError(400, "staffId inválido");
  }

  const period = await Period.findOneAndUpdate(
    { _id: periodId, status: "CLOSED" },
    { $addToSet: { unlockedUsers: new mongoose.Types.ObjectId(staffId) } },
    { new: true },
  );

  if (!period) {
    const existing = await Period.findById(periodId).lean();
    if (!existing) {
      throw new AppError(404, "Período no encontrado");
    }
    throw new AppError(
      400,
      "Solo se pueden agregar excepciones en períodos cerrados",
    );
  }

  // Invalidar snapshot previo del funcionario para forzar recálculo
  await ReportSnapshot.deleteOne({
    staffId: new mongoose.Types.ObjectId(staffId),
    period_id: period._id,
  });

  if (currentUser) {
    await auditService.logAction(
      AUDIT_ACTIONS.EXCEPCION_CREADA,
      AUDIT_MODULES.PERIODOS,
      currentUser as any,
      `Excepción de escritura otorgada al funcionario ${staffId} en período ${period.month}/${period.year}`,
      { period_id: period._id, staffId },
      period._id.toString(),
    );
  }

  return period;
}

async function removeException(
  periodId: string,
  staffId: string,
  currentUser: unknown,
) {
  if (!staffId || !mongoose.Types.ObjectId.isValid(staffId)) {
    throw new AppError(400, "staffId inválido");
  }

  const period = await Period.findByIdAndUpdate(
    periodId,
    { $pull: { unlockedUsers: new mongoose.Types.ObjectId(staffId) } },
    { new: true },
  );

  if (!period) throw new AppError(404, "Período no encontrado");

  if (currentUser) {
    await auditService.logAction(
      AUDIT_ACTIONS.EXCEPCION_REVOCADA,
      AUDIT_MODULES.PERIODOS,
      currentUser as any,
      `Excepción revocada para funcionario ${staffId} en período ${period.month}/${period.year}`,
      { period_id: period._id, staffId },
      period._id.toString(),
    );
  }

  return period;
}

export default {
  getPeriod,
  closePeriod,
  addException,
  removeException,
};
