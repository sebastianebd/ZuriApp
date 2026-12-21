import "./config/instrument.config";
import env from "./config/env.config";
import allowedOrigins from "./config/allowedOrigins.config";
import { setupEmailWorker } from "./queues/email.queue";
import mongoose from "mongoose";
import connectDB from "./config/db.config";
import app from "./app";
import http from "http";
import socketIO from "./config/socket";
import logger from "./config/logger.config";

const PORT = env.PORT;

const server = http.createServer(app);

socketIO.init(server, allowedOrigins);

// Inicializar Workers
setupEmailWorker();

connectDB();

// Solo iniciar el servidor HTTP una vez que la conexión a la Base de Datos esté establecida
// para asegurar que la aplicación esté completamente lista para manejar solicitudes de negocio.
mongoose.connection.once("open", () => {
  logger.info(`✅ Conectado a DB: ${mongoose.connection.name}`);
  server.listen(PORT, () =>
    logger.info(`✅ Server corriendo en puerto: ${PORT}`),
  );
});

// Manejadores de errores globales:
// Registramos estos errores críticos pero decidimos NO cerrar el proceso inmediatamente aquí
// para confiar en el gestor de procesos (ej: PM2, Docker) para manejar la política de reinicios si es necesario.
process.on("unhandledRejection", (reason, promise) => {
  logger.error("❌ Unhandled Rejection at:", promise, "reason:", reason);
});

process.on("uncaughtException", (error) => {
  logger.error("❌ Uncaught Exception:", error);
});
