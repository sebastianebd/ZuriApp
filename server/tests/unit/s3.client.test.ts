import { describe, it, expect, vi, beforeEach } from "vitest";

const mockSend = vi.fn();
const mockGetSignedUrl = vi.fn();

class MockS3Client {
  config: Record<string, unknown>;
  constructor(config: Record<string, unknown>) {
    this.config = config;
  }
  send = mockSend;
}

class MockCommand {
  input: Record<string, unknown>;
  constructor(input: Record<string, unknown>) {
    this.input = input;
  }
}

describe("s3.client", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    vi.doMock("@aws-sdk/client-s3", () => ({
      S3Client: MockS3Client,
      GetObjectCommand: class GetObjectCommand extends MockCommand {},
      PutObjectCommand: class PutObjectCommand extends MockCommand {},
      HeadBucketCommand: class HeadBucketCommand extends MockCommand {},
      CreateBucketCommand: class CreateBucketCommand extends MockCommand {},
    }));
    vi.doMock("@aws-sdk/s3-request-presigner", () => ({
      getSignedUrl: mockGetSignedUrl,
    }));
  });

  it("uploadToS3 sin AWS_ENDPOINT omite HeadBucket/CreateBucket y envía PutObjectCommand", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: {
        AWS_REGION: "us-east-1",
        AWS_ACCESS_KEY_ID: "key",
        AWS_SECRET_ACCESS_KEY: "secret",
        AWS_S3_BUCKET_NAME: "zuri-bucket",
        AWS_ENDPOINT: undefined,
      },
    }));
    mockSend.mockResolvedValue({});

    const { uploadToS3, BUCKET_NAME } = await import("../../config/s3.client");
    expect(BUCKET_NAME).toBe("zuri-bucket");

    await uploadToS3("reportes/2026/06/a.pdf", Buffer.from("pdf"));

    expect(mockSend).toHaveBeenCalledTimes(1);
    const cmd = mockSend.mock.calls[0][0];
    expect(cmd.constructor.name).toBe("PutObjectCommand");
    expect(cmd.input).toEqual(
      expect.objectContaining({
        Bucket: "zuri-bucket",
        Key: "reportes/2026/06/a.pdf",
        ContentType: "application/pdf",
      }),
    );
  });

  it("uploadToS3 con AWS_ENDPOINT verifica bucket con HeadBucketCommand solo una vez", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: {
        AWS_REGION: "us-east-1",
        AWS_ACCESS_KEY_ID: "key",
        AWS_SECRET_ACCESS_KEY: "secret",
        AWS_S3_BUCKET_NAME: "local-bucket",
        AWS_ENDPOINT: "http://localhost:9000",
      },
    }));
    mockSend.mockResolvedValue({});

    const { uploadToS3 } = await import("../../config/s3.client");

    await uploadToS3("file1.pdf", Buffer.from("1"), "application/pdf");
    await uploadToS3("file2.txt", Buffer.from("2"), "text/plain");

    // 1era llamada: HeadBucket + PutObject; 2da llamada: solo PutObject (localBucketEnsured = true)
    expect(mockSend).toHaveBeenCalledTimes(3);
    expect(mockSend.mock.calls[0][0].constructor.name).toBe("HeadBucketCommand");
    expect(mockSend.mock.calls[1][0].constructor.name).toBe("PutObjectCommand");
    expect(mockSend.mock.calls[2][0].constructor.name).toBe("PutObjectCommand");
  });

  it("uploadToS3 crea el bucket con CreateBucketCommand cuando HeadBucketCommand falla", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: {
        AWS_REGION: "us-east-1",
        AWS_ACCESS_KEY_ID: "key",
        AWS_SECRET_ACCESS_KEY: "secret",
        AWS_S3_BUCKET_NAME: "local-bucket",
        AWS_ENDPOINT: "http://localhost:9000",
      },
    }));
    mockSend
      .mockRejectedValueOnce(Object.assign(new Error("NotFound"), { name: "NotFound" }))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});

    const { uploadToS3 } = await import("../../config/s3.client");
    await uploadToS3("file.pdf", Buffer.from("data"));

    expect(mockSend).toHaveBeenCalledTimes(3);
    expect(mockSend.mock.calls[0][0].constructor.name).toBe("HeadBucketCommand");
    expect(mockSend.mock.calls[1][0].constructor.name).toBe("CreateBucketCommand");
    expect(mockSend.mock.calls[2][0].constructor.name).toBe("PutObjectCommand");
  });

  it.each(["BucketAlreadyOwnedByYou", "BucketAlreadyExists"])(
    "uploadToS3 ignora %s al crear el bucket local",
    async (errName) => {
      vi.doMock("../../config/env.config", () => ({
        default: {
          AWS_REGION: "us-east-1",
          AWS_ACCESS_KEY_ID: "key",
          AWS_SECRET_ACCESS_KEY: "secret",
          AWS_S3_BUCKET_NAME: "local-bucket",
          AWS_ENDPOINT: "http://localhost:9000",
        },
      }));
      mockSend
        .mockRejectedValueOnce(new Error("Head failed"))
        .mockRejectedValueOnce(Object.assign(new Error(errName), { name: errName }))
        .mockResolvedValueOnce({});

      const { uploadToS3 } = await import("../../config/s3.client");
      await expect(uploadToS3("file.pdf", Buffer.from("data"))).resolves.toBeUndefined();
      expect(mockSend.mock.calls[2][0].constructor.name).toBe("PutObjectCommand");
    },
  );

  it("uploadToS3 propaga errores inesperados de CreateBucketCommand", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: {
        AWS_REGION: "us-east-1",
        AWS_ACCESS_KEY_ID: "key",
        AWS_SECRET_ACCESS_KEY: "secret",
        AWS_S3_BUCKET_NAME: "local-bucket",
        AWS_ENDPOINT: "http://localhost:9000",
      },
    }));
    const accessDenied = Object.assign(new Error("AccessDenied"), { name: "AccessDenied" });
    mockSend
      .mockRejectedValueOnce(new Error("Head failed"))
      .mockRejectedValueOnce(accessDenied);

    const { uploadToS3 } = await import("../../config/s3.client");
    await expect(uploadToS3("file.pdf", Buffer.from("data"))).rejects.toThrow("AccessDenied");
  });

  it("getSignedDownloadUrl genera URL prefirmada con expiresIn por defecto y personalizado", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: {
        AWS_REGION: "us-east-1",
        AWS_ACCESS_KEY_ID: "key",
        AWS_SECRET_ACCESS_KEY: "secret",
        AWS_S3_BUCKET_NAME: "zuri-bucket",
        AWS_ENDPOINT: undefined,
      },
    }));
    mockGetSignedUrl.mockResolvedValue("https://signed.example.com/file.pdf");

    const { getSignedDownloadUrl } = await import("../../config/s3.client");

    const defaultUrl = await getSignedDownloadUrl("reportes/a.pdf");
    expect(defaultUrl).toBe("https://signed.example.com/file.pdf");
    expect(mockGetSignedUrl).toHaveBeenLastCalledWith(
      expect.any(MockS3Client),
      expect.objectContaining({
        input: { Bucket: "zuri-bucket", Key: "reportes/a.pdf" },
      }),
      { expiresIn: 300 },
    );

    await getSignedDownloadUrl("reportes/b.pdf", 120);
    expect(mockGetSignedUrl).toHaveBeenLastCalledWith(
      expect.any(MockS3Client),
      expect.objectContaining({
        input: { Bucket: "zuri-bucket", Key: "reportes/b.pdf" },
      }),
      { expiresIn: 120 },
    );
  });
});
