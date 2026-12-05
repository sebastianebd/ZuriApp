import * as ReportService from "./report.service";
import { getChileMonthYear } from "../utils/date.util";

/**
 * Servicio para gestionar las integraciones y vistas públicas.
 */

async function getPublicUserShifts(userId: string, monthStr?: string, yearStr?: string) {
  const { month: defaultMonth, year: defaultYear } = getChileMonthYear();
  const month = monthStr ? Number(monthStr) : defaultMonth;
  const year = yearStr ? Number(yearStr) : defaultYear;

  try {
    const data = await ReportService.getMonthlyReport({
      month,
      year,
      staffId: userId,
    });

    return {
      user: data.staff,
      timeline: data.timeline,
      metadata: data.metadata,
    };
  } catch (svcError: any) {
    if (
      svcError.status === 404 ||
      (svcError.message && svcError.message.includes("No se encontraron"))
    ) {
      return {
        user: null,
        timeline: [],
        metadata: { month, year },
      };
    }
    throw svcError;
  }
}

export default {
  getPublicUserShifts,
};
