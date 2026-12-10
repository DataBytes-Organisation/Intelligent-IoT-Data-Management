require("dotenv").config({
  path: require("path").resolve(__dirname, "../.env"),
});
const app = require("./app");
const { startThingSpeakPolling } = require("./services/thingspeakService");
const { startDatasetCleanupJob } = require("./jobs/datasetCleanupJob");
const { startScheduledAnalysisJob } = require("./jobs/scheduledAnalysisJob");
const { startMqttIngestion } = require("./ingestion/mqttSubscriber");
const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
  startThingSpeakPolling();
  startScheduledAnalysisJob();
  startDatasetCleanupJob();
  startMqttIngestion().catch((error) =>
    console.error("MQTT ingestion failed to start:", error.message),
  );
});
