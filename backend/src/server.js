require("dotenv").config({
  path: require("path").resolve(__dirname, "../.env"),
});
const app = require("./app");
const db = require("./db/pool");
const { runMigrations } = require("./db/migrate");
const { startThingSpeakPolling } = require("./services/thingspeakService");
const { startDatasetCleanupJob } = require("./jobs/datasetCleanupJob");
const { startMqttIngestion } = require("./ingestion/mqttSubscriber");
const port = process.env.PORT || 3000;

async function start() {
  // Bring the schema up to date before anything reads or writes data.
  if (process.env.SKIP_DB_MIGRATIONS !== "true") {
    await runMigrations(db);
  }
  app.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
    startThingSpeakPolling();
    startDatasetCleanupJob();
    startMqttIngestion().catch((error) =>
      console.error("MQTT ingestion failed to start:", error.message),
    );
  });
}

start().catch((error) => {
  console.error("Backend did not start:", error.message);
  process.exit(1);
});
