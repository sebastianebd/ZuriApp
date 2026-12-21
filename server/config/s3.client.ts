import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import env from "./env.config";

/**
 * S3Client agnóstico: compatible con RustFS (desarrollo local) y AWS S3 (producción).
 * Si AWS_ENDPOINT está definido en env.config → usa RustFS local con forcePathStyle.
 * Si no → usa AWS S3 real directamente.
 * ponytail: inyección por variable de entorno — cero if/else en código de negocio.
 */
const s3Client = new S3Client({
  region: env.AWS_REGION,
  credentials: {
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
  },
  ...(env.AWS_ENDPOINT
    ? {
        endpoint: env.AWS_ENDPOINT,
        forcePathStyle: true, // Requerido por RustFS / S3 local para compatibilidad con SDK de AWS
      }
    : {}),
});

export const BUCKET_NAME = env.AWS_S3_BUCKET_NAME;

let localBucketEnsured = false;

async function ensureLocalBucketExists(): Promise<void> {
  if (!env.AWS_ENDPOINT || localBucketEnsured) {
    return;
  }

  try {
    await s3Client.send(new HeadBucketCommand({ Bucket: BUCKET_NAME }));
    localBucketEnsured = true;
  } catch {
    try {
      await s3Client.send(new CreateBucketCommand({ Bucket: BUCKET_NAME }));
    } catch (createErr: any) {
      if (
        createErr?.name !== "BucketAlreadyOwnedByYou" &&
        createErr?.name !== "BucketAlreadyExists"
      ) {
        throw createErr;
      }
    }
    localBucketEnsured = true;
  }
}

/**
 * Sube un buffer a S3 / RustFS.
 */
export async function uploadToS3(
  key: string,
  buffer: Buffer,
  contentType: string = 'application/pdf',
): Promise<void> {
  await ensureLocalBucketExists();

  await s3Client.send(
    new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    }),
  );
}

/**
 * Genera una URL firmada temporal para descarga directa desde S3 / RustFS.
 * @param key - Clave del objeto (ej: "reportes/2026/06/servicio_xyz.pdf")
 * @param expiresIn - Segundos de validez (default: 5 min = 300s)
 */
export async function getSignedDownloadUrl(
  key: string,
  expiresIn: number = 300,
): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });
  return getSignedUrl(s3Client, command, { expiresIn });
}

export default s3Client;
