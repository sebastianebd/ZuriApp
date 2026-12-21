import { Queue, Worker, Job } from "bullmq";
import emailService from "../services/email.service";
import logger from "../config/logger.config";
import bullmqConnection from "../config/bullmq-connection";
import * as Sentry from "@sentry/node";

const QUEUE_NAME = "email-queue";

// 1. Definición de la Cola (Producer)
// Centraliza la configuración de comportamiento de los trabajos encolados.
export const emailQueue = new Queue(QUEUE_NAME, {
  connection: bullmqConnection,
  defaultJobOptions: {
    attempts: 3, // Resiliencia: Reintentar hasta 3 veces ante fallos transitorios (ej: timeout SMTP)
    backoff: {
      type: "exponential", // Estrategia de espera incremental (1s, 2s, 4s) para no saturar al proveedor
      delay: 1000,
    },
    removeOnComplete: 100, // Mantenimiento: Conservar historial limitado para depuración sin llenar memoria
    removeOnFail: 50,
  },
});

// Helper para sanitizar tokens y enlaces sensibles en job.data
export const sanitizeJobData = async (job: Job) => {
  const sanitizedData = {
    ...job.data,
    ...(job.data?.context ? { context: { ...job.data.context } } : {}),
  };
  if (sanitizedData.resetLink) sanitizedData.resetLink = "[REDACTED]";
  if (sanitizedData.context?.token) {
    sanitizedData.context.token = "[REDACTED]";
  }
  if (sanitizedData.context?.resetLink) {
    sanitizedData.context.resetLink = "[REDACTED]";
  }

  await job.updateData(sanitizedData);
};

// Procesador de trabajos de email (exportado para testabilidad unitaria de reintentos)
export const processEmailJob = async (job: Job) => {
  logger.info(`[EmailWorker] Procesando trabajo ${job.id}: ${job.name}`);
  const { to, nombre, rut, resetLink, isReset, template, context, subject } = job.data;

  try {
    // Delegación al servicio de negocio
    if (template && context) {
      // Nuevo formato dinámico
      await emailService.sendTemplatedEmail(to, subject || "ZuriApp Notification", template, context);
    } else {
      // Formato legado retrocompatible
      await emailService.sendWelcomeEmail(to, nombre, rut, resetLink, isReset);
    }

    await sanitizeJobData(job);
    logger.info(`[EmailWorker] Trabajo ${job.id} completado exitosamente`);
  } catch (err) {
    // Solo redactar si ya se agotaron todos los reintentos configurados,
    // preservando el resetLink/token real para los reintentos intermedios de BullMQ.
    const maxAttempts = job.opts?.attempts ?? 1;
    if (job.attemptsMade + 1 >= maxAttempts) {
      await sanitizeJobData(job);
    }
    throw err;
  }
};

// 2. Definición del Worker (Consumer)
// Proceso en segundo plano que desacopla el envío de correos del ciclo de request/response HTTP principal.
export const setupEmailWorker = () => {
  const worker = new Worker(
    QUEUE_NAME,
    processEmailJob,
    {
      connection: bullmqConnection,
    },
  );

  worker.on("failed", (job, err) => {
    logger.error(
      `[EmailWorker] Trabajo ${job?.id} falló con error: ${err.message}`,
    );
    Sentry.captureException(err);
  });

  logger.info(
    `[EmailWorker] Worker inicializado y escuchando en '${QUEUE_NAME}'`,
  );
  return worker;
};
