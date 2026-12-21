import { describe, it, expect, vi, beforeEach } from "vitest";

const workerHandlers: Record<string, (...args: unknown[]) => unknown> = {};
let capturedProcessor: ((job: { id?: string; name: string; data: { offerId?: string } }) => Promise<void>) | null = null;
const mockWorkerOn = vi.fn((event: string, handler: (...args: unknown[]) => unknown) => {
  workerHandlers[event] = handler;
});
const mockWorkerConstructor = vi.fn();
const mockQueueConstructor = vi.fn();

class MockWorker {
  on = mockWorkerOn;
  constructor(
    name: string,
    processor: (job: { id?: string; name: string; data: { offerId?: string } }) => Promise<void>,
    opts: unknown,
  ) {
    capturedProcessor = processor;
    mockWorkerConstructor(name, processor, opts);
  }
}

class MockQueue {
  constructor(...args: unknown[]) {
    mockQueueConstructor(...args);
  }
}

const mockProcessOfferExpiration = vi.fn();
const mockCaptureException = vi.fn();
const mockLoggerInfo = vi.fn();
const mockLoggerError = vi.fn();

describe("replacement-offer.queue", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    capturedProcessor = null;
    for (const key of Object.keys(workerHandlers)) {
      delete workerHandlers[key];
    }

    vi.doUnmock("../../queues/replacement-offer.queue");

    vi.doMock("bullmq", () => ({
      Queue: MockQueue,
      Worker: MockWorker,
    }));
    vi.doMock("@sentry/node", () => ({
      captureException: mockCaptureException,
    }));
    vi.doMock("../../config/logger.config", () => ({
      default: {
        info: mockLoggerInfo,
        error: mockLoggerError,
        warn: vi.fn(),
        debug: vi.fn(),
      },
    }));
    vi.doMock("../../config/bullmq-connection", () => ({
      default: {},
    }));
    vi.doMock("../../services/replacement-offer.service", () => ({
      default: {
        processOfferExpiration: mockProcessOfferExpiration,
      },
    }));
  });

  it("retorna null y no instancia Worker cuando env.isTest es true", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: { isTest: true },
    }));

    const { REPLACEMENT_OFFER_QUEUE, setupReplacementOfferWorker } = await import(
      "../../queues/replacement-offer.queue"
    );

    expect(REPLACEMENT_OFFER_QUEUE).toBe("replacement-offer-queue");
    expect(setupReplacementOfferWorker()).toBeNull();
    expect(mockWorkerConstructor).not.toHaveBeenCalled();
  });

  it("procesa expireOffer con offerId y delega a ReplacementOfferService.processOfferExpiration", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: { isTest: false },
    }));
    mockProcessOfferExpiration.mockResolvedValue(undefined);

    const { setupReplacementOfferWorker, REPLACEMENT_OFFER_QUEUE } = await import(
      "../../queues/replacement-offer.queue"
    );

    const worker = setupReplacementOfferWorker();
    expect(worker).not.toBeNull();
    expect(mockWorkerConstructor).toHaveBeenCalledWith(
      REPLACEMENT_OFFER_QUEUE,
      expect.any(Function),
      expect.objectContaining({ connection: {} }),
    );
    expect(capturedProcessor).not.toBeNull();

    await capturedProcessor!({ id: "job-1", name: "expireOffer", data: { offerId: "offer-123" } });

    expect(mockProcessOfferExpiration).toHaveBeenCalledWith("offer-123");
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.stringContaining("job-1"),
    );
  });

  it("ignora jobs con otro nombre o sin offerId", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: { isTest: false },
    }));

    const { setupReplacementOfferWorker } = await import(
      "../../queues/replacement-offer.queue"
    );

    setupReplacementOfferWorker();

    await capturedProcessor!({ id: "job-2", name: "otherJob", data: { offerId: "offer-123" } });
    await capturedProcessor!({ id: "job-3", name: "expireOffer", data: {} });

    expect(mockProcessOfferExpiration).not.toHaveBeenCalled();
  });

  it("registra callbacks completed y failed (con Sentry.captureException)", async () => {
    vi.doMock("../../config/env.config", () => ({
      default: { isTest: false },
    }));

    const { setupReplacementOfferWorker } = await import(
      "../../queues/replacement-offer.queue"
    );

    setupReplacementOfferWorker();

    expect(typeof workerHandlers.completed).toBe("function");
    expect(typeof workerHandlers.failed).toBe("function");

    workerHandlers.completed({ id: "job-ok", name: "expireOffer", data: {} });
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.stringContaining("job-ok"),
    );

    const boom = new Error("Redis timeout");
    workerHandlers.failed({ id: "job-fail" }, boom);
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.stringContaining("job-fail"),
      expect.objectContaining({ stack: boom.stack }),
    );
    expect(mockCaptureException).toHaveBeenCalledWith(boom);

    workerHandlers.failed(undefined, boom);
    expect(mockCaptureException).toHaveBeenCalledTimes(2);
  });
});
