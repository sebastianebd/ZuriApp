import mongoose from "mongoose";
import Alert from "../models/alert.model";
import logger from "../config/logger.config";

export interface DeduplicateAlertsResult {
  resolvedDuplicates: number;
}

/**
 * Migración idempotente previa a sincronizar índices únicos parciales en Alert.
 * Conserva la alerta activa más reciente por clave (OPS-01 e individuales)
 * y marca las duplicadas como `resolved`.
 */
export async function deduplicateActiveAlerts(): Promise<DeduplicateAlertsResult> {
  let resolvedDuplicates = 0;

  const opsDuplicates = await Alert.aggregate([
    { $match: { ruleId: "OPS-01", status: "active" } },
    { $sort: { created_at: -1, _id: -1 } },
    {
      $group: {
        _id: {
          serviceId: "$serviceId",
          ruleId: "$ruleId",
          date: "$date",
          shiftSlot: "$shiftSlot",
          positionId: "$positionId",
        },
        ids: { $push: "$_id" },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ]);

  const individualDuplicates = await Alert.aggregate([
    { $match: { ruleId: { $ne: "OPS-01" }, staffId: { $ne: null }, status: "active" } },
    { $sort: { created_at: -1, _id: -1 } },
    {
      $group: {
        _id: {
          staffId: "$staffId",
          ruleId: "$ruleId",
          date: "$date",
        },
        ids: { $push: "$_id" },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ]);

  const idsToResolve: mongoose.Types.ObjectId[] = [];
  for (const group of [...opsDuplicates, ...individualDuplicates]) {
    if (Array.isArray(group.ids) && group.ids.length > 1) {
      idsToResolve.push(...group.ids.slice(1));
    }
  }

  if (idsToResolve.length > 0) {
    const res = await Alert.updateMany(
      { _id: { $in: idsToResolve }, status: "active" },
      {
        $set: {
          status: "resolved",
          resolutionNote: "Auto-resuelto por migración: alerta duplicada",
          resolvedAt: new Date(),
        },
      },
    );
    resolvedDuplicates = res.modifiedCount ?? idsToResolve.length;
  }

  logger.info(
    `[Migration:deduplicate-active-alerts] Duplicados resueltos: ${resolvedDuplicates}`,
  );
  return { resolvedDuplicates };
}

if (require.main === module) {
  import("../config/env.config").then(async ({ default: env }) => {
    try {
      await mongoose.connect(env.DATABASE_URI);
      await deduplicateActiveAlerts();
      await Alert.syncIndexes();
      await mongoose.disconnect();
      process.exit(0);
    } catch (error) {
      logger.error("[Migration:deduplicate-active-alerts] Error ejecutando migración", error);
      process.exit(1);
    }
  });
}
