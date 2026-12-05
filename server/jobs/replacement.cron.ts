import cron from "node-cron";
import * as Sentry from "@sentry/node";
import env from "../config/env.config";
import Replacement, { REPLACEMENT_STATUS } from "../models/replacement.model";
import logger from "../config/logger.config";
import socketService from "../services/socket.service";
import { delPattern } from "../config/redis.config";
import { CHILE_TIMEZONE, todayUtcDate } from "../utils/date.util";

export function registerReplacementCron(): void {
  if (env.isTest) return;

  cron.schedule(
    "53 11 * * *",
    async () => {
      try {
        const fechaActual = todayUtcDate();

        const transicionEnCurso = await Replacement.updateMany(
          {
            status: REPLACEMENT_STATUS.PENDIENTE,
            fecha_inicio: { $lte: fechaActual },
          },
          {
            $set: { status: REPLACEMENT_STATUS.EN_CURSO },
          },
        );

        const transicionFinalizada = await Replacement.updateMany(
          {
            status: REPLACEMENT_STATUS.EN_CURSO,
            corte_anticipado: { $ne: true },
            fecha_termino: { $lt: fechaActual },
          },
          {
            $set: { status: REPLACEMENT_STATUS.FINALIZADO },
          },
        );

        const transicionInterrumpida = await Replacement.updateMany(
          {
            status: REPLACEMENT_STATUS.EN_CURSO,
            corte_anticipado: true,
            fecha_termino: { $lt: fechaActual },
          },
          {
            $set: { status: REPLACEMENT_STATUS.INTERRUMPIDO },
          },
        );

        const totalModificados =
          transicionEnCurso.modifiedCount +
          transicionFinalizada.modifiedCount +
          transicionInterrumpida.modifiedCount;

        if (totalModificados > 0) {
          socketService.emitReplacementsUpdated({
            message: "Estados de reemplazos actualizados automáticamente",
            count: totalModificados,
          });
          await Promise.all([
            delPattern("replacements:*"),
            delPattern("kpi:service:*"),
          ]);
        }
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : String(error);
        logger.error(`❌ Error en cron de estados: ${message}`);
        Sentry.captureException(error);
      }
    },
    { timezone: CHILE_TIMEZONE },
  );
}

registerReplacementCron();
