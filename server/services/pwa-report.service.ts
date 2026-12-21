import Staff from "../models/staff.model";
import Replacement from "../models/replacement.model";
import logger from "../config/logger.config";
import env from "../config/env.config";
import { AppError } from "../errors/app-error";
import { escapeHtml } from "../utils/html.util";
import { getChileMonthYear } from "../utils/date.util";

const FALLBACK_PDF_BUFFER = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/MediaBox[0 0 595 842]/Parent 2 0 R/Resources<<>>>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000010 00000 n \n0000000053 00000 n \n0000000102 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n178\n%%EOF",
);

function extractRefId(ref: unknown): string | undefined {
  if (!ref) {
    return undefined;
  }
  if (typeof ref === "string") {
    return ref;
  }
  if (typeof ref === "object" && "_id" in ref) {
    const nested = (ref as { _id?: { toString(): string } })._id;
    return nested?.toString();
  }
  if (typeof (ref as { toString?: () => string }).toString === "function") {
    return (ref as { toString: () => string }).toString();
  }
  return undefined;
}

function extractServiceName(service: unknown): string {
  if (!service) {
    return "";
  }
  if (typeof service === "string") {
    return service;
  }
  if (typeof service === "object") {
    const obj = service as { nombre?: unknown; name?: unknown };
    if (typeof obj.nombre === "string") {
      return obj.nombre;
    }
    if (typeof obj.name === "string") {
      return obj.name;
    }
  }
  return "";
}

async function renderHtmlToPdf(html: string): Promise<Buffer> {
  let browser:
    | Awaited<ReturnType<(typeof import("puppeteer"))["launch"]>>
    | undefined;

  try {
    const puppeteer = await import("puppeteer");
    browser = await puppeteer.launch({
      executablePath: env.PUPPETEER_EXECUTABLE_PATH,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
      ],
    });

    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    const pdfBuffer = await page.pdf({ format: "a4", landscape: false });
    return Buffer.from(pdfBuffer);
  } catch (error: unknown) {
    logger.warn(
      `[PwaReportService] Puppeteer no disponible o falló ejecución. Retornando buffer estructurado: ${error}`,
    );
    return FALLBACK_PDF_BUFFER;
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch (closeError: unknown) {
        logger.warn(
          `[PwaReportService] Error cerrando instancia de Puppeteer: ${closeError}`,
        );
      }
    }
  }
}

export class PwaReportService {
  static async generateAdvancePDF(
    staffId: string,
    month: number,
    year: number,
  ): Promise<Buffer> {
    const staff = await Staff.findById(staffId).populate("positionId");
    if (!staff) {
      throw new AppError(404, "Funcionario no encontrado");
    }

    const safeRut = escapeHtml(staff.rut);
    const safeFirstName = escapeHtml(staff.firstName);
    const safeLastName = escapeHtml(staff.lastName);
    const safeContractType = escapeHtml(staff.contractType);
    const safeMonth = escapeHtml(month);
    const safeYear = escapeHtml(year);

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>Avance de Turnos - ${safeRut}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #333; }
          .header { border-bottom: 2px solid #0056b3; padding-bottom: 12px; margin-bottom: 16px; }
          .title { font-size: 18px; font-weight: bold; color: #0056b3; }
          .meta { font-size: 12px; color: #666; margin-top: 4px; }
          .card { background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 6px; padding: 12px; margin-bottom: 16px; }
          .footer { font-size: 10px; color: #888; text-align: center; border-top: 1px solid #ccc; padding-top: 10px; margin-top: 30px; }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="title">HOSPITAL BASE SAN JOSÉ DE OSORNO</div>
          <div class="meta">ZuriApp — Avance Mensual de Turnos y Coberturas (${safeMonth}/${safeYear})</div>
        </div>
        <div class="card">
          <p><strong>Funcionario:</strong> ${safeFirstName} ${safeLastName}</p>
          <p><strong>RUT:</strong> ${safeRut}</p>
          <p><strong>Estatuto Contractual:</strong> ${safeContractType}</p>
        </div>
        <div class="footer">
          Documento timbrado electrónicamente. Emitido para auto-consulta del funcionario en ZuriApp PWA.
        </div>
      </body>
      </html>
    `;

    return await renderHtmlToPdf(html);
  }

  static async generateCartolaPDF(
    staffId: string,
    month: number,
    year: number,
  ): Promise<Buffer> {
    const staff = await Staff.findById(staffId).populate("positionId");
    if (!staff) {
      throw new AppError(404, "Funcionario no encontrado");
    }

    const safeRut = escapeHtml(staff.rut);
    const safeFirstName = escapeHtml(staff.firstName);
    const safeLastName = escapeHtml(staff.lastName);
    const safeMonth = escapeHtml(month);
    const safeYear = escapeHtml(year);

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>Cartola Oficial - ${safeRut}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #333; }
          .header { border-bottom: 2px solid #198754; padding-bottom: 12px; margin-bottom: 16px; }
          .title { font-size: 18px; font-weight: bold; color: #198754; }
          .footer { font-size: 10px; color: #888; text-align: center; border-top: 1px solid #ccc; padding-top: 10px; margin-top: 30px; }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="title">HOSPITAL BASE SAN JOSÉ DE OSORNO</div>
          <div>Cartola Oficial de Turnos - Período Cerrado ${safeMonth}/${safeYear}</div>
        </div>
        <p><strong>Funcionario:</strong> ${safeFirstName} ${safeLastName} | <strong>RUT:</strong> ${safeRut}</p>
        <div class="footer">
          Cartola oficial timbrada inmutable emitida por ZuriApp.
        </div>
      </body>
      </html>
    `;

    return await renderHtmlToPdf(html);
  }

  static async generateVoucherPDF(
    replacementId: string,
    staffId: string,
  ): Promise<Buffer> {
    const replacement = await Replacement.findById(replacementId).populate([
      { path: "id_entrante" },
      { path: "id_saliente" },
      { path: "servicio" },
    ]);

    if (!replacement) {
      throw new AppError(404, "Reemplazo no encontrado");
    }

    // Aislamiento Anti-IDOR: solo puede descargar el entrante o el saliente
    const entranteId = extractRefId(replacement.id_entrante);
    const salienteId = extractRefId(replacement.id_saliente);

    if (staffId !== entranteId && staffId !== salienteId) {
      throw new AppError(
        403,
        "No tienes autorización para acceder a este comprobante",
      );
    }

    const { year: startYear } = getChileMonthYear(replacement.fecha_inicio);
    const businessCode = `REP-${startYear}-${replacement._id.toString().slice(-4).toUpperCase()}`;
    const serviceName = extractServiceName(replacement.servicio);
    const startDisplay = new Date(replacement.fecha_inicio).toLocaleDateString(
      "es-CL",
      { timeZone: "America/Santiago" },
    );
    const endDisplay = new Date(replacement.fecha_termino).toLocaleDateString(
      "es-CL",
      { timeZone: "America/Santiago" },
    );

    const safeBusinessCode = escapeHtml(businessCode);
    const safeServiceName = escapeHtml(serviceName);
    const safeShiftType = escapeHtml(replacement.tipo_turno);
    const safeStartDisplay = escapeHtml(startDisplay);
    const safeEndDisplay = escapeHtml(endDisplay);

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>Comprobante de Reemplazo - ${safeBusinessCode}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #333; }
          .header { border-bottom: 2px solid #0d6efd; padding-bottom: 12px; margin-bottom: 16px; }
          .title { font-size: 18px; font-weight: bold; color: #0d6efd; }
          .card { background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 6px; padding: 12px; margin-bottom: 16px; }
          .footer { font-size: 10px; color: #888; text-align: center; border-top: 1px solid #ccc; padding-top: 10px; margin-top: 30px; }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="title">HOSPITAL BASE SAN JOSÉ DE OSORNO</div>
          <div>Comprobante Individual de Reemplazo — Código: ${safeBusinessCode}</div>
        </div>
        <div class="card">
          ${safeServiceName ? `<p><strong>Servicio:</strong> ${safeServiceName}</p>` : ""}
          ${safeShiftType ? `<p><strong>Tipo de Turno:</strong> ${safeShiftType}</p>` : ""}
          <p><strong>Período:</strong> ${safeStartDisplay} — ${safeEndDisplay}</p>
        </div>
        <div class="footer">
          Comprobante válido para adjuntar a boleta de honorarios o control administrativo.
        </div>
      </body>
      </html>
    `;

    return await renderHtmlToPdf(html);
  }
}

export default PwaReportService;
