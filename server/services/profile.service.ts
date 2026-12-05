import Replacement, {
  EXCLUDED_REPLACEMENT_STATUSES,
} from "../models/replacement.model";
import AuditLog from "../models/audit.model";
import mongoose from "mongoose";
import { nowInChile } from "../utils/date.util";

// Servicio de Perfil (Staff/Account):
// Agrega estadísticas y actividades recientes para el dashboard personal del funcionario.
// Separado de staff.service para mantener alta cohesión en lógica de reporting/stats.

/**
 * Devuelve conteos de reemplazos creados por el staff dado (total y del mes actual).
 * @param staffId - ID del documento Staff (no Account) del funcionario.
 */
async function getStaffReplacementStats(staffId: string) {
  const chileNow = nowInChile();
  const startOfMonth = chileNow.startOf("month").toDate();
  const endOfMonth = chileNow.endOf("month").toDate();

  const [total, monthly] = await Promise.all([
    Replacement.countDocuments({
      creado_por: staffId,
      status: { $nin: EXCLUDED_REPLACEMENT_STATUSES },
    }),
    Replacement.countDocuments({
      creado_por: staffId,
      status: { $nin: EXCLUDED_REPLACEMENT_STATUSES },
      created_at: { $gte: startOfMonth, $lte: endOfMonth },
    }),
  ]);

  return {
    total,
    monthly,
  };
}

async function getStaffServiceStats(staffId: string) {
  const stats = await Replacement.aggregate([
    {
      $match: {
        creado_por: new mongoose.Types.ObjectId(staffId),
        status: { $nin: [...EXCLUDED_REPLACEMENT_STATUSES] },
      },
    },
    {
      $group: {
        _id: "$servicio",
        count: { $sum: 1 },
      },
    },
    {
      $sort: { count: -1 }, // Más frecuentes primero
    },
  ]);

  return stats.map((item) => ({
    servicio: item._id,
    cantidad: item.count,
  }));
}

async function getAccountRecentActivity(accountId: string, limit: number = 5) {
  return await AuditLog.find({ accountId })
    .sort({ created_at: -1 })
    .limit(limit)
    .select("action module description created_at");
}

export default {
  getStaffReplacementStats,
  getStaffServiceStats,
  getAccountRecentActivity,
};
