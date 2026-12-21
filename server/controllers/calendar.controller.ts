import { Request, Response } from "express";
import calendarService from "../services/calendar.service";
import logger from "../config/logger.config";

async function downloadIcs(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const icsContent = await calendarService.generateIcs(id);

    if (!icsContent) {
      return res.status(404).json({ message: "Reemplazo no encontrado" });
    }

    const safeFilenameId = id.replace(/[^a-zA-Z0-9_-]/g, "");

    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="reemplazo-${safeFilenameId}.ics"`,
    );

    res.send(icsContent);
  } catch (error: unknown) {
    logger.error(`[CalendarController] Error generando archivo ICS: ${error}`);
    res.status(500).json({ message: "Error generando archivo de calendario" });
  }
}

async function viewEventPage(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const htmlContent = await calendarService.generateEventHtml(id);

    if (!htmlContent) {
      return res.status(404).send("<h1>Reemplazo no encontrado</h1>");
    }

    res.send(htmlContent);
  } catch (error: unknown) {
    logger.error(
      `[CalendarController] Error generando vista de evento: ${error}`,
    );
    res.status(500).send("Error interno");
  }
}

export default {
  downloadIcs,
  viewEventPage,
};
