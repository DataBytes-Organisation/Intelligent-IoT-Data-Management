const { ensureThingSpeakDataset } = require("../services/thingspeakService");
const analyseService = require("../services/analyseService");
const analysisRepository = require("../repositories/analysisRepository");

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

function resolveIntervalMs() {
  const value = Number(
    process.env.SCHEDULED_ANALYSIS_INTERVAL_MS || DEFAULT_INTERVAL_MS,
  );

  if (!Number.isSafeInteger(value) || value < 60000) {
    throw new Error("SCHEDULED_ANALYSIS_INTERVAL_MS must be at least 60000");
  }

  return value;
}

function startScheduledAnalysisJob({
  enabled = process.env.SCHEDULED_ANALYSIS_ENABLED === "true",
  intervalMs = resolveIntervalMs(),
  logger = console,
} = {}) {
  if (!enabled) {
    logger.info("Scheduled analysis is disabled.");
    return { stop() {} };
  }

  let running = false;

  const run = async () => {
    if (running) return;
    running = true;

    try {
      const ownerId = process.env.THINGSPEAK_DATASET_OWNER_ID;

      if (!ownerId) {
        throw new Error("THINGSPEAK_DATASET_OWNER_ID is missing.");
      }

      // Use a stable time slot so a restart cannot create another run
      // for the same scheduled interval.
      const slot = Math.floor(Date.now() / intervalMs);
      const scheduledFor = new Date(slot * intervalMs);

      const dataset = await ensureThingSpeakDataset();
      const alreadyProcessed = await analysisRepository.hasScheduledRun({
        userId: ownerId,
        datasetId: dataset.id,
        scheduledFor,
      });

      if (alreadyProcessed) {
        logger.info("Scheduled analysis slot already processed.");
        return;
      }

      const request = {
        datasetId: dataset.id,
        model: {
          detector: "isolationforest",
          metric: "temperature",
        },
        correlation: {
          method: "pearson",
          streams: ["temperature", "humidity"],
          window_size: 20,
          step_size: 10,
        },
      };

      const { result, datasetName, storedRequest } =
        await analyseService.runAnalysis(request, ownerId);

      if (result?.status !== "success") {
        logger.warn("Scheduled analysis did not succeed.");
        return;
      }

      const alerts = Array.isArray(result.alerts) ? result.alerts : [];

      const saved = await analysisRepository.saveAnalysisRun({
        userId: ownerId,
        datasetId: dataset.id,
        datasetName,
        streams: storedRequest.correlation?.streams || [],
        settings: {
          model: request.model,
          correlation: request.correlation,
        },
        request: storedRequest,
        result: { ...result, alerts },
        status: result.status,
        contractVersion: "0.1",
        generatedAt: result.generated_at ?? null,
        scheduledFor,
        alerts,
      });

      logger.info("Scheduled analysis saved:", {
        runId: saved.runId,
        scheduledFor: scheduledFor.toISOString(),
      });
    } catch (error) {
      // PostgreSQL unique violation means this slot was already saved.
      if (error.code === "23505") {
        logger.info("Scheduled analysis slot already processed.");
      } else {
        logger.error("Scheduled analysis failed:", error.message);
      }
    } finally {
      running = false;
    }
  };

  void run();

  const timer = setInterval(run, intervalMs);
  timer.unref();

  logger.info("Scheduled analysis started:", intervalMs, "ms");

  return {
    stop() {
      clearInterval(timer);
    },
  };
}

module.exports = {
  DEFAULT_INTERVAL_MS,
  resolveIntervalMs,
  startScheduledAnalysisJob,
};
