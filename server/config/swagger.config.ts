import swaggerJsdoc from "swagger-jsdoc";
import path from "path";

const configDir =
  typeof __dirname !== "undefined"
    ? __dirname
    : path.resolve(process.cwd(), "config");

// Configuración de OpenAPI 3.0 (Swagger)
// Define la estructura base de la documentación viva de la API.
// Utiliza JSDoc en los controladores y rutas para generar la especificación final.
const options: swaggerJsdoc.Options = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "ZuriApp API",
      version: "1.0.0",
      description:
        "Documentación de la API para ZuriApp (Gestión de Reemplazos)",
      contact: {
        name: "Soporte ZuriApp",
      },
    },
    servers: [
      {
        url: "http://localhost:3500/api",
        description: "Servidor de Desarrollo",
      },
      // TODO: Agregar servidor de Producción/Staging cuando esté disponible
    ],
    components: {
      // Definición de Esquemas de Seguridad Reutilizables
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
        cookieAuth: {
          type: "apiKey",
          in: "cookie",
          name: "refresh_token", // Nombre de la cookie para renovar sesión
        },
      },
    },
    // Seguridad Global
    // Aplica bearerAuth a todos los endpoints por defecto.
    security: [{ bearerAuth: [] }],
  },
  // Descubrimiento de Documentación
  // Escanea rutas y modelos buscando anotaciones @swagger / @openapi
  // Soporta ejecución en desarrollo (*.ts) y build compilado (dist/**/*.js)
  apis: [
    path.join(configDir, "../routes/api/*.{ts,js}"),
    path.join(configDir, "../models/*.{ts,js}"),
  ],
};

const specs = swaggerJsdoc(options);
export default specs;
