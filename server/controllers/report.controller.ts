import { Response, NextFunction } from "express";
import * as ReportService from "../services/report.service";
import * as ExcelReportService from "../services/excel-report.service";
import { getSignedDownloadUrl } from "../config/s3.client";
import { AuthRequest } from "../middleware/authentication.middleware";
import { AppError } from "../errors/app-error";
import Service from "../models/service.model";

function isGlobalAdmin(req: AuthRequest): boolean {
  const role = req.staff?.roleId as
    | { level?: number; code?: string }
    | undefined;
  return role?.level === 100 || role?.code === "ADMIN";
}

async function assertServicePdfAccess(
  req: AuthRequest,
  serviceId: string,
): Promise<void> {
  if (isGlobalAdmin(req)) return;

  const staffId = req.staff?._id?.toString();
  if (!staffId) {
    throw new AppError(
      403,
      "No tiene permisos para acceder al PDF de este servicio",
    );
  }

  const authorizedService = await Service.findOne({
    _id: serviceId,
    activo: true,
    deleted_at: null,
    $or: [
      { jefe_servicio: staffId },
      { supervisor: staffId },
      { coordinadores: staffId },
      { jefes_turno: staffId },
    ],
  })
    .select("_id")
    .lean();

  if (!authorizedService) {
    throw new AppError(
      403,
      "No tiene permisos para acceder al PDF de este servicio",
    );
  }
}

/**
 * Lazy Evaluation: Si el mes está CLOSED, devuelve el Snapshot guardado (o lo crea).
 * Si el mes está abierto, calcula en tiempo real.
 * Dominio: sin excepciones, sin reaperturas. El período cerrado es inmutable.
 */
export const getMonthlySummary = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const reqMonth = Number(req.query.month);
    const reqYear = Number(req.query.year);
    const userIdStr = String(req.query.userId);

    const data = await ReportService.getMonthlySummaryWithSnapshot(
      reqMonth,
      reqYear,
      userIdStr,
    );
    res.json(data);
  } catch (error: unknown) {
    next(error);
  }
};

/**
 * Exportación de Excel por Servicio con Chunking (protección de memoria).
 * Procesa usuarios en lotes de 10 para mantener RAM plana y estable.
 */
export const exportExcelByService = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const reqMonth = Number(req.query.month);
    const reqYear = Number(req.query.year);
    const safeServiceId = String(req.query.serviceId).replace(
      /[^a-fA-F0-9]/g,
      "",
    );

    const period = await ReportService.getPeriod(reqMonth, reqYear);

    const workbook = await ExcelReportService.generateServiceExcelReport({
      month: reqMonth,
      year: reqYear,
      serviceId: safeServiceId,
      period,
    });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Reporte_Servicio_${safeServiceId}_${reqMonth}_${reqYear}.xlsx"`,
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (error: unknown) {
    next(error);
  }
};

/**
 * Exportación de Excel Individual (Cartola)
 * Permite descargar la cartola tanto de mes abierto como cerrado.
 */
export const exportIndividualExcel = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const reqMonth = Number(req.query.month);
    const reqYear = Number(req.query.year);
    const safeUserId = String(req.query.userId).replace(/[^a-fA-F0-9]/g, "");

    const period = await ReportService.getPeriod(reqMonth, reqYear);

    const workbook = await ExcelReportService.generateIndividualExcelReport(
      reqMonth,
      reqYear,
      safeUserId,
      period,
    );

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Cartola_${safeUserId}_${reqMonth}_${reqYear}.xlsx"`,
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (error: unknown) {
    next(error);
  }
};

/**
 * Devuelve una URL firmada S3 (5 min) para descargar el PDF oficial de un servicio.
 * Solo disponible en períodos cerrados (la URL del PDF fue generada por el Worker).
 */
export const getServicePDFUrl = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const reqMonth = Number(req.query.month);
    const reqYear = Number(req.query.year);
    const serviceIdStr = String(req.query.serviceId);

    await assertServicePdfAccess(req, serviceIdStr);

    const period = await ReportService.getPeriod(reqMonth, reqYear);

    if (!period || period.status !== "CLOSED") {
      throw new AppError(
        400,
        "El PDF oficial solo está disponible para períodos cerrados.",
      );
    }

    const s3Key = period.pdfUrls?.get(serviceIdStr);
    if (!s3Key) {
      throw new AppError(404, "PDF no encontrado para este servicio.");
    }

    const signedUrl = await getSignedDownloadUrl(s3Key, 300);
    res.json({ signedUrl });
  } catch (error: unknown) {
    next(error);
  }
};
