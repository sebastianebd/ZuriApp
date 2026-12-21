import ExcelJS from "exceljs";
import mongoose from "mongoose";
import { dayjs } from "../utils/date.util";
import Staff from "../models/staff.model";
import Replacement, {
  EXCLUDED_REPLACEMENT_STATUSES,
} from "../models/replacement.model";
import { AppError } from "../errors/app-error";
import {
  getMonthlyReport,
  calculateMonthlyReportSync,
  calculateDayNightMetrics,
} from "./report.service";

// ponytail: exception - Mantener export const en lugar de export default debido al gran tamaño y acoplamiento interno
export const generateIndividualExcelReport = async (
  month: number,
  year: number,
  staffId: string,
  period: any,
) => {
  let data: any;
  const isClosed = period && period.status === "CLOSED";

  if (isClosed) {
    const ReportSnapshotModel = (
      await import("../models/report-snapshot.model")
    ).default;
    const snapshot = await ReportSnapshotModel.findOne({
      staffId: staffId,
      period_id: period._id,
    });
    if (snapshot) {
      data = snapshot.snapshot_data;
    } else {
      data = await getMonthlyReport({ month, year, staffId });
      await ReportSnapshotModel.findOneAndUpdate(
        {
          staffId,
          period_id: period._id,
        },
        {
          $setOnInsert: {
            snapshot_data: data,
            generated_at: new Date(),
          },
        },
        { upsert: true },
      );
    }
  } else {
    data = await getMonthlyReport({ month, year, staffId });
  }

  if (!data.staff.email) {
    const staffDoc = await Staff.findById(staffId).select("email");
    if (staffDoc) data.staff.email = staffDoc.email;
  }

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Cartola Funcionario", {
    views: [{ showGridLines: false }],
  });

  // 1. Tamaños de columnas milimétricos
  sheet.columns = [
    { width: 17 }, // A (Fecha Entrada)
    { width: 27 }, // B (Hora Entrada)
    { width: 17 }, // C (Fecha Salida)
    { width: 27 }, // D (Hora Salida)
    { width: 30 }, // E (Servicio)
    { width: 30 }, // F (Tipo Turno)
    { width: 20 }, // G (Hrs Diurnas)
    { width: 20 }, // H (Hrs Nocturnas)
    { width: 20 }, // I (Total Hrs)
  ];

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: "FF000000" } },
    left: { style: "thin", color: { argb: "FF000000" } },
    bottom: { style: "thin", color: { argb: "FF000000" } },
    right: { style: "thin", color: { argb: "FF000000" } },
  };

  // 2. Encabezado Zuri App (Fila 1)
  sheet.mergeCells("A1:B1");
  sheet.mergeCells("G1:I1");
  const row1 = sheet.getRow(1);
  row1.height = 40;
  row1.getCell(1).value = "Zuri App";
  row1.getCell(1).font = { bold: true, color: { argb: "FF006DFC" }, size: 20 };
  row1.getCell(1).alignment = { vertical: "middle", horizontal: "center" };

  const startD = dayjs
    .utc(`${year}-${String(month).padStart(2, "0")}-01`)
    .startOf("month");
  const endD = startD.endOf("month");

  const monthName = new Intl.DateTimeFormat("es-ES", {
    month: "long",
    timeZone: "UTC",
  })
    .format(startD.toDate())
    .toUpperCase();

  const titlePrefix = isClosed
    ? "CARTOLA DE TURNOS"
    : "CARTOLA PARCIAL DE TURNOS";
  row1.getCell(7).value = `${titlePrefix} - ${monthName} ${year}`;
  row1.getCell(7).font = { bold: true, color: { argb: "FF006DFC" }, size: 17 };
  row1.getCell(7).alignment = { vertical: "middle", horizontal: "left" };

  // Borde inferior medio en la Fila 1 (columnas 1 a 9)
  for (let i = 1; i <= 9; i++) {
    row1.getCell(i).border = {
      bottom: { style: "medium", color: { argb: "FF4A86E8" } },
    };
  }

  // 3. Datos del Funcionario (Filas 3 a 5)
  const boldFont = { bold: true };

  const staffNombre = data.staff.nombre ?? data.staff.firstName ?? "";
  const staffApellido = data.staff.apellido ?? data.staff.lastName ?? "";
  const staffRut = data.staff.dv
    ? `${data.staff.rut}-${data.staff.dv}`
    : (data.staff.rut ?? "");

  sheet.getCell("A3").value = "Sr(a)";
  sheet.getCell("A3").font = boldFont;
  sheet.getCell("B3").value = `${staffNombre} ${staffApellido}`.trim();
  sheet.getCell("G3").value = "Desde";
  sheet.getCell("G3").font = boldFont;
  sheet.getCell("H3").value = startD.format("DD/MM/YYYY");

  sheet.getCell("A4").value = "Rut";
  sheet.getCell("A4").font = boldFont;
  sheet.getCell("B4").value = staffRut;
  sheet.getCell("G4").value = "Hasta";
  sheet.getCell("G4").font = boldFont;
  sheet.getCell("H4").value = endD.format("DD/MM/YYYY");

  sheet.getCell("A5").value = "E-mail";
  sheet.getCell("A5").font = boldFont;
  sheet.getCell("B5").value = `${data.staff.email}` || "N/A";

  // 4. Cabeceras de Tabla (Fila 8)
  sheet.mergeCells("A8:B8");
  sheet.mergeCells("C8:D8");
  const row8 = sheet.getRow(8);
  row8.height = 36;

  const headers = [
    { col: 1, val: "ENTRADA" },
    { col: 3, val: "SALIDA" },
    { col: 5, val: "SERVICIO" },
    { col: 6, val: "TIPO TURNO" },
    { col: 7, val: "HRS DIURNAS" },
    { col: 8, val: "HRS NOCTURNAS" },
    { col: 9, val: "TOTAL HORAS" },
  ];

  headers.forEach((h) => {
    const cell = row8.getCell(h.col);
    cell.value = h.val;
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF006DFC" },
    };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } }; // Blanco
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = thinBorder;
  });

  // Asegurar bordes para las celdas combinadas B8 y D8
  row8.getCell(2).border = thinBorder;
  row8.getCell(4).border = thinBorder;

  let currentRow = 9;

  // 5. Filas de Datos
  data.timeline.forEach((dayEntry: any) => {
    if (dayEntry.isOutOfContract) return;

    if (dayEntry.items.length === 0) {
      const row = sheet.getRow(currentRow++);
      row.values = [
        dayjs(dayEntry.date).format("DD/MM"),
        "-",
        "-",
        "-",
        "-",
        "LIBRE",
        "-",
        "-",
        "-",
      ];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        if (colNumber <= 9) {
          cell.alignment = { vertical: "middle", horizontal: "center" };
          cell.border = thinBorder;
        }
      });
    } else {
      dayEntry.items.forEach((item: any) => {
        const isFree = item.sigla === "X" || item.sigla === "-";

        let outDateStr = "-";
        let outTimeStr = "-";

        if (!isFree) {
          outDateStr = dayjs(dayEntry.date).format("DD/MM");
          outTimeStr = item.endTime;
          if (item.endTime <= item.startTime && item.endTime !== "-") {
            outDateStr = dayjs(dayEntry.date).add(1, "day").format("DD/MM");
          }
        }

        const row = sheet.getRow(currentRow++);
        row.values = [
          dayjs(dayEntry.date).format("DD/MM"),
          isFree ? "-" : item.startTime,
          isFree ? "-" : outDateStr,
          isFree ? "-" : outTimeStr,
          isFree ? "-" : item.service,
          isFree ? "LIBRE" : item.sigla,
          isFree ? "-" : item.dayHrs,
          isFree ? "-" : item.nightHrs,
          isFree ? "-" : item.hours,
        ];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          if (colNumber <= 9) {
            cell.alignment = { vertical: "middle", horizontal: "center" };
            cell.border = thinBorder;
          }
        });
      });
    }
  });

  currentRow += 3;

  // 6. Totales Globales
  sheet.mergeCells(`A${currentRow}:B${currentRow}`);
  const totalHeader = sheet.getRow(currentRow);
  totalHeader.height = 36;
  totalHeader.getCell(1).value = "TOTALES GENERALES";
  totalHeader.getCell(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF006DFC" },
  };
  totalHeader.getCell(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  totalHeader.getCell(1).alignment = {
    vertical: "middle",
    horizontal: "center",
  };
  totalHeader.getCell(1).border = thinBorder;
  totalHeader.getCell(2).border = thinBorder;

  currentRow++;

  const renderTotalRow = (label: string, value: any) => {
    const row = sheet.getRow(currentRow++);
    row.getCell(1).value = label;
    row.getCell(2).value = value;
    row.getCell(1).alignment = { horizontal: "center" };
    row.getCell(2).alignment = { horizontal: "center" };
    row.getCell(1).border = thinBorder;
    row.getCell(2).border = thinBorder;
  };

  renderTotalRow("Días Trabajados", data.totals.daysWorked);
  renderTotalRow("Días Libres", data.totals.freeDays);
  renderTotalRow("Total Horas", data.totals.hours);

  if (data.totals.siglasCounts) {
    Object.entries(data.totals.siglasCounts).forEach(([sigla, count]) => {
      if (sigla === "-" || sigla === "?") return;
      renderTotalRow(`Total ${sigla}`, count);
    });
  }

  if (!isClosed) {
    currentRow += 2;
    sheet.mergeCells(`A${currentRow}:I${currentRow}`);
    const warningRow = sheet.getRow(currentRow);
    warningRow.getCell(1).value =
      "** Esta cartola corresponde a un período en curso. La información puede sufrir modificaciones hasta el cierre mensual **";
    warningRow.getCell(1).font = { bold: true };
    warningRow.getCell(1).alignment = {
      horizontal: "center",
      vertical: "middle",
    };
  }

  return workbook;
};

/**
 * Genera un Excel consolidado por Servicio con Chunking interno.
 * Procesa usuarios de a 10 para mantener la RAM plana y evitar OOM.
 * Reutiliza Snapshots existentes; crea nuevos solo si no hay.
 */
export const generateServiceExcelReport = async ({
  month,
  year,
  serviceId,
  period,
}: {
  month: number;
  year: number;
  serviceId: string;
  period: any;
}) => {
  const startOfMonth = dayjs
    .utc(`${year}-${String(month).padStart(2, "0")}-01`)
    .startOf("month")
    .toDate();
  const endOfMonth = dayjs.utc(startOfMonth).endOf("month").toDate();

  const ServiceModel = (await import("../models/service.model")).default;
  const serviceDoc = await ServiceModel.findOne({
    _id: serviceId,
    deleted_at: null,
  });
  if (!serviceDoc) {
    throw new AppError(404, "Servicio no encontrado");
  }

  const { TurnAssignmentModel } = await import(
    "../models/turn-assignment.model"
  );
  const [assignedIds, replacementStaffIds] = await Promise.all([
    TurnAssignmentModel.find({
      service: serviceId,
      start_date: { $lte: endOfMonth },
      $or: [{ end_date: { $gte: startOfMonth } }, { end_date: null }],
    }).distinct("staffId"),
    Replacement.find({
      servicio: serviceId,
      fecha_inicio: { $lte: endOfMonth },
      fecha_termino: { $gte: startOfMonth },
      status: { $nin: EXCLUDED_REPLACEMENT_STATUSES },
    }).distinct("id_entrante"),
  ]);

  const staffIdMap = new Map<string, mongoose.Types.ObjectId>();
  for (const id of [...assignedIds, ...replacementStaffIds]) {
    if (id) {
      staffIdMap.set(id.toString(), id as mongoose.Types.ObjectId);
    }
  }
  const assignments = Array.from(staffIdMap.values());

  if (assignments.length === 0) {
    throw new AppError(
      404,
      "No se encontraron registros para este servicio en el periodo seleccionado.",
    );
  }

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(
    `Servicio ${serviceId} ${month}-${year}`,
    {
      views: [{ showGridLines: false }],
    },
  );

  // Configurar anchos de las 12 columnas
  sheet.columns = [
    { width: 17 }, // 1. RUT
    { width: 27 }, // 2. NOMBRE
    { width: 28 }, // 3. APELLIDO
    { width: 29.29 }, // 4. CARGO
    { width: 30.29 }, // 5. TIPO CONTRATO
    { width: 24.29 }, // 6. HORAS DIURNAS
    { width: 24.29 }, // 7. HORAS NOCTURNAS
    { width: 24.29 }, // 8. TOTAL HORAS
    { width: 24.71 }, // 9. DIAS TRABAJADOS
    { width: 24.71 }, // 10. DIAS LIBRES
    { width: 24.71 }, // 11. DIAS NO ASIGNADOS
  ];

  const isClosed = period && period.status === "CLOSED";

  // 1. Encabezado Zuri App (Fila 1)
  sheet.mergeCells("A1:C1");
  sheet.mergeCells("J1:K1");
  const row1 = sheet.getRow(1);
  row1.height = 47.25;
  row1.getCell(1).value = "Zuri App";
  row1.getCell(1).font = { bold: true, color: { argb: "FF006DFC" }, size: 22 };
  row1.getCell(1).alignment = { vertical: "middle", horizontal: "center" };

  const startD = dayjs.utc(startOfMonth);
  const endD = dayjs.utc(endOfMonth);
  const monthName = new Intl.DateTimeFormat("es-ES", {
    month: "long",
    timeZone: "UTC",
  })
    .format(startD.toDate())
    .toUpperCase();

  const titlePrefix = isClosed
    ? "CARTOLA DE SERVICIOS"
    : "CARTOLA DE SERVICIOS PARCIAL";
  row1.getCell(10).value = `${titlePrefix} - ${monthName} ${year}`;
  row1.getCell(10).font = { bold: true, color: { argb: "FF006DFC" }, size: 20 };
  row1.getCell(10).alignment = { vertical: "middle", horizontal: "left" };

  // 2. Metadatos (Filas 3, 4, 5)
  const boldFont = { bold: true };
  sheet.getCell("B3").value = "Servicio";
  sheet.getCell("B3").font = boldFont;
  sheet.getCell("C3").value = serviceDoc.nombre;
  sheet.getCell("J3").value = "Desde";
  sheet.getCell("J3").font = boldFont;
  sheet.getCell("K3").value = startD.format("DD/MM/YYYY");

  sheet.getCell("B4").value = "Codigo";
  sheet.getCell("B4").font = boldFont;
  sheet.getCell("C4").value = serviceDoc.codigo || "S/N";
  sheet.getCell("J4").value = "Hasta";
  sheet.getCell("J4").font = boldFont;
  sheet.getCell("K4").value = endD.format("DD/MM/YYYY");

  sheet.getCell("B5").value = "E-mail";
  sheet.getCell("B5").font = boldFont;
  sheet.getCell("C5").value = serviceDoc.email || "S/N";

  // 3. Cabeceras de la Tabla (Fila 8)
  const headersRow = sheet.getRow(8);
  headersRow.height = 36;
  const headers = [
    "RUT",
    "NOMBRE",
    "APELLIDO",
    "CARGO",
    "TIPO CONTRATO",
    "HORAS DIURNAS",
    "HORAS NOCTURNAS",
    "TOTAL HORAS",
    "DIAS TRABAJADOS",
    "DIAS LIBRES",
    "DIAS NO ASIGNADOS",
  ];

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: "thin" },
    left: { style: "thin" },
    bottom: { style: "thin" },
    right: { style: "thin" },
  };

  headers.forEach((h, i) => {
    const cell = headersRow.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF006DFC" },
    };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = thinBorder;
  });

  const missingStaffIds: string[] = [];
  const dataMap = new Map<string, any>();
  const staffIdsStr = assignments.map((id: any) => id.toString());

  if (isClosed) {
    const ReportSnapshotModel = (
      await import("../models/report-snapshot.model")
    ).default;
    const snapshots = await ReportSnapshotModel.find({
      period_id: period._id,
      staffId: { $in: assignments },
    });

    snapshots.forEach((s: any) =>
      dataMap.set(s.staffId.toString(), s.snapshot_data),
    );

    for (const id of staffIdsStr) {
      if (!dataMap.has(id)) missingStaffIds.push(id);
    }
  } else {
    missingStaffIds.push(...staffIdsStr);
  }

  // Obtener datos nativos de Staff asignados (tipo_contrato, servicio)
  const allStaffInDb = await Staff.find({ _id: { $in: staffIdsStr } });
  const staffDbMap = new Map<string, any>();
  allStaffInDb.forEach((u) => staffDbMap.set(u._id.toString(), u));

  if (missingStaffIds.length > 0) {
    // Carga en lote: filtrar los staff sin snapshot aún
    const staffList = allStaffInDb.filter((u) =>
      missingStaffIds.includes(u._id.toString()),
    );
    const TurnSigla = (await import("../models/turn-sigla.model")).TurnSigla;
    const siglasDocs = await TurnSigla.find({ deleted_at: null });
    const siglaMap = new Map();
    siglasDocs.forEach((s) => {
      const metrics = calculateDayNightMetrics(s.turno_entrada, s.turno_salida);
      siglaMap.set(s.sigla, {
        hours: metrics.totalHours,
        dayHours: metrics.dayHours,
        nightHours: metrics.nightHours,
        start: s.turno_entrada || "",
        end: s.turno_salida || "",
        color: s.color,
      });
    });

    const TurnAssignmentModel = (
      await import("../models/turn-assignment.model")
    ).TurnAssignmentModel;
    const allAssignments = await TurnAssignmentModel.find({
      staffId: { $in: missingStaffIds },
      start_date: { $lte: endOfMonth },
      $or: [{ end_date: { $gte: startOfMonth } }, { end_date: null }],
    }).populate("turn_type");

    const allReplacements = await Replacement.find({
      id_entrante: { $in: missingStaffIds },
      fecha_inicio: { $lte: endOfMonth },
      fecha_termino: { $gte: startOfMonth },
      status: { $nin: EXCLUDED_REPLACEMENT_STATUSES },
    }).populate("turn_type_id");

    const allServiceIds = new Set<string>();
    allAssignments.forEach((a: any) => {
      if (a.service) allServiceIds.add(a.service.toString());
    });
    allReplacements.forEach((r: any) => {
      if (r.servicio) allServiceIds.add(r.servicio.toString());
    });

    const servicesInDb = await ServiceModel.find({
      _id: { $in: Array.from(allServiceIds) },
    });
    const serviceNameMap = new Map<string, string>();
    servicesInDb.forEach((s) => serviceNameMap.set(s._id.toString(), s.nombre));

    const startDate = dayjs.utc(startOfMonth);
    const endDate = dayjs.utc(endOfMonth);
    const daysInMonth = endDate.date();

    const ReportSnapshotModel = isClosed
      ? (await import("../models/report-snapshot.model")).default
      : null;

    for (const staff of staffList) {
      const staffIdStr = staff._id.toString();
      const staffAssignments = allAssignments.filter(
        (a: any) => a.staffId.toString() === staffIdStr,
      );
      const staffReplacements = allReplacements.filter(
        (r: any) => r.id_entrante.toString() === staffIdStr,
      );

      const serviceSet = new Set<string>();
      staffAssignments.forEach((a: any) => {
        if (a.service) serviceSet.add(a.service.toString());
      });
      staffReplacements.forEach((r: any) => {
        if (r.servicio) serviceSet.add(r.servicio.toString());
      });

      if (serviceSet.size > 0) {
        const data = calculateMonthlyReportSync({
          staff,
          month,
          year,
          startDate,
          endDate,
          daysInMonth,
          assignments: staffAssignments,
          replacements: staffReplacements,
          siglaMap,
          serviceSet,
          serviceNameMap,
        });

        // Save flags for Replacements purely to fallback if tipo_contrato is missing
        (data as any)._isReplacementOnly =
          staffAssignments.filter(
            (a) => a.service?.toString() === serviceId.toString(),
          ).length === 0 &&
          staffReplacements.filter(
            (r) => r.servicio?.toString() === serviceId.toString(),
          ).length > 0;

        dataMap.set(staffIdStr, data);

        if (ReportSnapshotModel && isClosed) {
          await ReportSnapshotModel.findOneAndUpdate(
            {
              staffId: staff._id,
              period_id: period._id,
            },
            {
              $setOnInsert: {
                snapshot_data: data as Record<string, unknown>,
                generated_at: new Date(),
              },
            },
            { upsert: true },
          );
        }
      }
    }
  }

  // Ordenar por Nombre Alfabéticamente
  staffIdsStr.sort((idA: string, idB: string) => {
    const staffA = dataMap.get(idA)?.staff;
    const staffB = dataMap.get(idB)?.staff;
    const nameA = staffA?.nombre ?? staffA?.firstName ?? "";
    const nameB = staffB?.nombre ?? staffB?.firstName ?? "";
    return nameA.localeCompare(nameB, "es");
  });

  // Escribir Filas (desde la fila 9)
  let currentRow = 9;
  const daysInMonthTotal = dayjs.utc(endOfMonth).date();

  for (const id of staffIdsStr) {
    const data = dataMap.get(id);
    if (!data) continue;

    const row = sheet.getRow(currentRow++);

    const dbStaff = staffDbMap.get(id);
    let tipoContrato = dbStaff?.contractType || "PLANTA";

    // Fallback if missing
    if (
      (data as any)._isReplacementOnly &&
      (!dbStaff?.contractType || dbStaff?.contractType === "")
    ) {
      tipoContrato = "REEMPLAZO";
    }

    const unassignedDays =
      daysInMonthTotal - (data.totals.daysWorked + data.totals.freeDays);

    row.getCell(1).value = data.staff.rut;
    row.getCell(2).value = data.staff.nombre ?? data.staff.firstName ?? "";
    row.getCell(3).value = data.staff.apellido ?? data.staff.lastName ?? "";
    row.getCell(4).value = data.staff.cargo;
    row.getCell(5).value = tipoContrato;
    row.getCell(6).value = data.totals.dayHours;
    row.getCell(7).value = data.totals.nightHours;
    row.getCell(8).value = data.totals.hours;
    row.getCell(9).value = data.totals.daysWorked;
    row.getCell(10).value = data.totals.freeDays;
    row.getCell(11).value = unassignedDays;

    for (let i = 1; i <= 11; i++) {
      const cell = row.getCell(i);
      cell.border = thinBorder;
      cell.alignment = { horizontal: "center", vertical: "bottom" };
      cell.font = { size: 11 };
    }
  }

  if (!isClosed) {
    currentRow += 2;
    sheet.mergeCells(`A${currentRow}:K${currentRow}`);
    const warningRow = sheet.getRow(currentRow);
    warningRow.getCell(1).value =
      "** Esta cartola corresponde a un período en curso. La información puede sufrir modificaciones hasta el cierre mensual **";
    warningRow.getCell(1).font = { bold: true };
    warningRow.getCell(1).alignment = {
      horizontal: "center",
      vertical: "middle",
    };
  }

  return workbook;
};
