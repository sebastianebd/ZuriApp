import { Queue, Worker, Job } from "bullmq";
import mongoose from "mongoose";
import * as Sentry from "@sentry/node";
import env from "../config/env.config";
import logger from "../config/logger.config";
import { getMonthlyReport } from "../services/report.service";
import ReportSnapshot from "../models/report-snapshot.model";
import Period from "../models/period.model";
import Service from "../models/service.model";
import Replacement, {
  EXCLUDED_REPLACEMENT_STATUSES,
} from "../models/replacement.model";
import { TurnAssignmentModel } from "../models/turn-assignment.model";
import { uploadToS3 } from "../config/s3.client";
import bullmqConnection from "../config/bullmq-connection";
import { dayjs, nowInChile } from "../utils/date.util";
import { escapeHtml } from "../utils/html.util";

export const REPORT_CLOSURE_QUEUE = "report-closure-queue";

// 1. Definición de la Cola de Cierre Mensual (Producer)
export const reportClosureQueue = new Queue(REPORT_CLOSURE_QUEUE, {
  connection: bullmqConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 5000, // 5s, 10s, 20s — más conservador que email porque los PDFs son pesados
    },
    removeOnComplete: 50,
    removeOnFail: 100, // Conservar más fallos para diagnóstico en bull-board
  },
});

export interface ServicePDFUserItem {
  staff?: {
    rut?: string;
    nombre?: string;
    apellido?: string;
    cargo?: string;
    firstName?: string;
    lastName?: string;
  };
  totals?: {
    hours?: number;
    dayHours?: number;
    nightHours?: number;
  };
}

/**
 * Genera un PDF simple como HTML para la cartola de servicio.
 * Exportado para verificación unitaria de escape HTML y cierre seguro de Puppeteer.
 */
export async function generateServicePDF(
  _serviceId: string,
  serviceName: string,
  month: number,
  year: number,
  usersData: ServicePDFUserItem[],
): Promise<Buffer> {
  const rows = usersData
    .map((u) => {
      const rut = escapeHtml(u.staff?.rut ?? "");
      const nombre = escapeHtml(u.staff?.nombre ?? u.staff?.firstName ?? "");
      const apellido = escapeHtml(
        u.staff?.apellido ?? u.staff?.lastName ?? "",
      );
      const cargo = escapeHtml(u.staff?.cargo ?? "");
      const hours = Number(u.totals?.hours ?? 0).toFixed(2);
      const dayHours = Number(u.totals?.dayHours ?? 0).toFixed(2);
      const nightHours = Number(u.totals?.nightHours ?? 0).toFixed(2);

      return `<tr>
      <td>${rut}</td>
      <td>${nombre} ${apellido}</td>
      <td>${cargo}</td>
      <td style="text-align:center">${hours}</td>
      <td style="text-align:center">${dayHours}</td>
      <td style="text-align:center">${nightHours}</td>
    </tr>`;
    })
    .join("");

  const safeServiceName = escapeHtml(serviceName);
  const periodLabel = escapeHtml(
    dayjs
      .utc(`${year}-${String(month).padStart(2, "0")}-01`)
      .format("MMMM YYYY"),
  );
  const generatedLabel = escapeHtml(
    nowInChile().format("DD/MM/YYYY HH:mm"),
  );

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8"/>
      <style>
        body { font-family: Arial, sans-serif; font-size: 11px; padding: 20px; }
        h1 { color: #1e3a5f; font-size: 16px; }
        h2 { color: #2563eb; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; margin-top: 12px; }
        th { background: #1e3a5f; color: white; padding: 6px 8px; text-align: left; }
        td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; }
        tr:nth-child(even) { background: #f8fafc; }
        .footer { margin-top: 30px; font-size: 10px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 10px; }
      </style>
    </head>
    <body>
      <h1>🏥 Hospital Base San José de Osorno</h1>
      <h2>Cartola Oficial de Servicio — ${safeServiceName}</h2>
      <p>Período: ${periodLabel} | Generado: ${generatedLabel}</p>
      <table>
        <thead>
          <tr>
            <th>RUT</th><th>Funcionario</th><th>Cargo</th>
            <th>Hrs Totales</th><th>Hrs Diurnas</th><th>Hrs Nocturnas</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="footer">
        ZuriApp — Sistema de Gestión de Turnos y Reemplazos | Documento oficial inmutable
      </div>
    </body>
    </html>
  `;

  const puppeteer = await import("puppeteer");
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
  try {
    browser = await puppeteer.launch({
      executablePath:
        env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/chromium-browser",
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
      ],
    });

    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    const pdfBuffer = await page.pdf({ format: "a4", landscape: false });

    // page.pdf returns a Uint8Array in newer puppeteer, convert to Buffer
    return Buffer.from(pdfBuffer);
  } finally {
    await browser?.close();
  }
}

// 2. Definición del Worker de Cierre Mensual (Consumer)
export const setupReportClosureWorker = () => {
  if (env.isTest) return null;

  const worker = new Worker(
    REPORT_CLOSURE_QUEUE,
    async (job: Job) => {
      const { month, year } = job.data as { month: number; year: number };
      logger.info(
        `[ReportWorker] Iniciando cierre mensual ${month}/${year} — Job ${job.id}`,
      );

      // 1. Obtener o crear el Period del mes a cerrar
      let period = await Period.findOne({ month, year });
      if (!period) {
        period = await Period.create({ month, year, status: "OPEN" });
      }
      if (period.status === "CLOSED") {
        logger.info(
          `[ReportWorker] Período ${month}/${year} ya está cerrado — saltando`,
        );
        return;
      }

      // 2. Obtener todos los servicios activos y no eliminados
      const services = await Service.find({ activo: true, deleted_at: null });
      logger.info(`[ReportWorker] Procesando ${services.length} servicios`);

      const pdfUrls = new Map<string, string>();
      const startOfMonth = dayjs
        .utc(`${year}-${String(month).padStart(2, "0")}-01`)
        .startOf("month")
        .toDate();
      const endOfMonth = dayjs.utc(startOfMonth).endOf("month").toDate();

      // 3. Procesar servicios de a 1 (secuencial — protección de RAM)
      for (const service of services) {
        const serviceId = service._id.toString();

        // Obtener funcionarios de planta (TurnAssignment) y HONORARIO/reemplazos vigentes
        const [assignedIds, replacementIds] = await Promise.all([
          TurnAssignmentModel.find({
            service: service._id,
            start_date: { $lte: endOfMonth },
            $or: [{ end_date: { $gte: startOfMonth } }, { end_date: null }],
          }).distinct("staffId"),
          Replacement.find({
            servicio: service._id,
            fecha_inicio: { $lte: endOfMonth },
            fecha_termino: { $gte: startOfMonth },
            status: { $nin: EXCLUDED_REPLACEMENT_STATUSES },
          }).distinct("id_entrante"),
        ]);

        const staffIdMap = new Map<string, mongoose.Types.ObjectId>();
        for (const id of [...assignedIds, ...replacementIds]) {
          if (id) {
            staffIdMap.set(id.toString(), id as mongoose.Types.ObjectId);
          }
        }
        const staffIds = Array.from(staffIdMap.values());

        if (staffIds.length === 0) {
          logger.info(
            `[ReportWorker] Servicio ${service.nombre}: sin usuarios, saltando`,
          );
          continue;
        }

        const usersData: ServicePDFUserItem[] = [];

        // 4. Calcular y guardar Snapshot por usuario (upsert atómico)
        for (const staffId of staffIds) {
          const staffIdStr = staffId.toString();
          try {
            const existing = await ReportSnapshot.findOne({
              staffId,
              period_id: period._id,
            });

            let data: ServicePDFUserItem;
            if (existing) {
              data = existing.snapshot_data as unknown as ServicePDFUserItem;
            } else {
              const computed = await getMonthlyReport({
                month,
                year,
                staffId: staffIdStr,
              });
              await ReportSnapshot.findOneAndUpdate(
                { staffId, period_id: period._id },
                {
                  $setOnInsert: {
                    snapshot_data: computed as Record<string, unknown>,
                    generated_at: new Date(),
                  },
                },
                { upsert: true },
              );
              data = computed as unknown as ServicePDFUserItem;
            }
            usersData.push(data);
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            logger.warn(
              `[ReportWorker] Error procesando usuario ${staffIdStr} en ${service.nombre}: ${message}`,
            );
          }
        }

        // 5. Generar PDF de la Cartola del Servicio
        try {
          const pdfBuffer = await generateServicePDF(
            serviceId,
            service.nombre,
            month,
            year,
            usersData,
          );

          // 6. Subir PDF a S3 / RustFS
          const s3Key = `reportes/${year}/${String(month).padStart(2, "0")}/${serviceId}.pdf`;
          await uploadToS3(s3Key, pdfBuffer, "application/pdf");
          pdfUrls.set(serviceId, s3Key);

          logger.info(
            `[ReportWorker] ✅ Servicio ${service.nombre}: PDF generado y subido → ${s3Key}`,
          );
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : JSON.stringify(err);
          logger.error(
            `[ReportWorker] ❌ Error generando PDF para ${service.nombre}: ${message}`,
          );
          // Continuar con el siguiente servicio — no abortar todo el Job
        }

        // Reportar progreso en bull-board
        await job.updateProgress(
          Math.round(((services.indexOf(service) + 1) / services.length) * 100),
        );
      }

      // 7. Actualizar el Period a CLOSED con las URLs de S3
      await Period.findByIdAndUpdate(period._id, {
        status: "CLOSED",
        closedAt: new Date(),
        pdfUrls,
      });

      logger.info(
        `[ReportWorker] ✅ Cierre mensual ${month}/${year} completado. ${pdfUrls.size} PDFs generados.`,
      );
    },
    { connection: bullmqConnection },
  );

  worker.on("failed", (job, err) => {
    logger.error(
      `[ReportWorker] Job ${job?.id} falló tras reintentos: ${err.message}`,
    );
    Sentry.captureException(err);
  });

  worker.on("completed", (job) => {
    logger.info(`[ReportWorker] Job ${job.id} completado exitosamente`);
  });

  logger.info(
    `[ReportWorker] Worker inicializado en '${REPORT_CLOSURE_QUEUE}'`,
  );
  return worker;
};
