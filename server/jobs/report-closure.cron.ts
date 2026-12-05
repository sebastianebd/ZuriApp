import cron from "node-cron";
import * as Sentry from "@sentry/node";
import env from "../config/env.config";
import logger from "../config/logger.config";
import { reportClosureQueue } from "../queues/report.queue";
import { CHILE_TIMEZONE, nowInChile } from "../utils/date.util";

/**
 * Cronjob de Cierre Mensual Automático.
 * Se dispara el día 5 de cada mes a las 00:00 hrs (America/Santiago).
 * Inserta un job en la cola BullMQ para procesar el cierre del mes ANTERIOR.
 */
export function registerReportClosureCron(): void {
  if (env.isTest) return;

  cron.schedule(
    "0 0 5 * *",
    async () => {
      try {
        // El mes a cerrar es el mes anterior al día 5 en que se dispara (hora Chile)
        const targetMonth = nowInChile().subtract(1, "month");
        const month = targetMonth.month() + 1; // dayjs.month() es 0-indexed
        const year = targetMonth.year();
        const jobId = `monthly-closure-${year}-${String(month).padStart(2, "0")}`;

        logger.info(
          `[ReportCron] 🗓️ Iniciando cierre automático del período ${month}/${year}`,
        );

        const job = await reportClosureQueue.add(
          "monthly-closure",
          {
            month,
            year,
          },
          { jobId },
        );

        logger.info(
          `[ReportCron] ✅ Job ${job.id} encolado para cierre de ${month}/${year}`,
        );
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : String(error);
        logger.error(
          `[ReportCron] ❌ Error al encolar el cierre mensual: ${message}`,
        );
        Sentry.captureException(error);
      }
    },
    { timezone: CHILE_TIMEZONE },
  );

  logger.info(
    "[ReportCron] Cronjob de cierre mensual registrado (día 5 de cada mes a las 00:00)",
  );
}

registerReportClosureCron();
