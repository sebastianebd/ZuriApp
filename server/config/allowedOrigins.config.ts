import env from "./env.config";

export function getAllowedOrigins(): string[] {
  const origins: string[] = [];

  if (env.isLocal) {
    origins.push(
      "http://127.0.0.1:5500",
      "http://localhost:5173",
      "http://localhost:4173",
      "http://localhost:5174",
      "http://localhost:8080",
    );
  }

  if (env.CLIENT_URL) {
    const clientUrls = env.CLIENT_URL.split(",")
      .map((url) => url.trim().replace(/\/$/, ""))
      .filter(
        (url) =>
          Boolean(url) &&
          (env.isLocal || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url)),
      );
    for (const url of clientUrls) {
      if (!origins.includes(url)) {
        origins.push(url);
      }
    }
  }

  return origins;
}

const allowedOrigins: string[] = getAllowedOrigins();

export default allowedOrigins;

