/**
 * MQTT LIVE INGESTION (Sprint 2, weather replay)
 * ----------------------------------------------
 * Subscribes to the weather replay topic and stores every message as a
 * wide-format row, the same storage path ThingSpeak uses. The dataset is
 * owned by the shared system account, so every signed in user can see it.
 *
 * Message contract: docs/contracts/mqtt-weather-message-contract-v0.1.md
 */
const mqtt = require("mqtt");
const pool = require("../db/pool");
const datasetRepository = require("../repositories/datasetRepository");
const TimeseriesRepository = require("../repositories/timeseriesRepository");

const timeseriesRepository = new TimeseriesRepository();

// field number -> logical metric used by Analytics and the Frontend.
const WEATHER_MAPPINGS = Object.freeze([
  { storageField: "field1", sourceField: "temperature", displayName: "Temperature", unit: "°C" },
  { storageField: "field2", sourceField: "humidity", displayName: "Humidity", unit: "%" },
  { storageField: "field3", sourceField: "pressure", displayName: "Pressure", unit: "hPa" },
  { storageField: "field4", sourceField: "wind_speed", displayName: "Wind speed", unit: "km/h" },
]);
const FIELDS = WEATHER_MAPPINGS.map((mapping) => mapping.storageField);

function config() {
  return {
    url: process.env.MQTT_URL,
    topic: process.env.MQTT_TOPIC || "iiotdm/replay/#",
    datasetName: process.env.MQTT_DATASET_NAME || "weather-live",
    ownerId: process.env.THINGSPEAK_DATASET_OWNER_ID,
  };
}

async function ensureWeatherDataset({ datasetName, ownerId }) {
  if (!ownerId) throw new Error("THINGSPEAK_DATASET_OWNER_ID is required for MQTT ingestion");
  const result = await pool.query(
    `INSERT INTO datasets (name, created_by, updated_by)
     VALUES ($1, $2, $2)
     ON CONFLICT (created_by, name) WHERE deleted_at IS NULL
     DO UPDATE SET updated_at = CURRENT_TIMESTAMP
     RETURNING id`,
    [datasetName, ownerId],
  );
  const datasetId = result.rows[0].id;
  await datasetRepository.ensureSystemMappings(datasetId, WEATHER_MAPPINGS);
  return datasetId;
}

// One row per reading time: the entry_id is the reading's Unix time in
// seconds, so replaying the same file again adds nothing twice.
function entryIdFor(createdAt) {
  return Math.floor(Date.parse(createdAt) / 1000);
}

// Returns { createdAt, fields } or throws with a short reason.
function parseMessage(buffer) {
  const message = JSON.parse(buffer.toString("utf8"));
  const createdAt = new Date(message.created_at);
  if (!message.created_at || Number.isNaN(createdAt.getTime())) {
    throw new Error("created_at must be an ISO 8601 timestamp");
  }
  const fields = {};
  for (const field of FIELDS) {
    const value = message[field];
    if (value === undefined || value === null || value === "") {
      fields[field] = null;
    } else if (Number.isFinite(Number(value))) {
      fields[field] = Number(value);
    } else {
      throw new Error(`${field} must be numeric or null`);
    }
  }
  return { createdAt: createdAt.toISOString(), fields };
}

async function startMqttIngestion() {
  const settings = config();
  if (!settings.url) {
    console.log("MQTT ingestion off (MQTT_URL not set)");
    return null;
  }

  const datasetId = await ensureWeatherDataset(settings);
  // Messages are stored one at a time, in arrival order.
  let queue = Promise.resolve();

  const client = mqtt.connect(settings.url, { reconnectPeriod: 5000 });
  client.on("connect", () => {
    client.subscribe(settings.topic, { qos: 1 });
    console.log(`MQTT: subscribed to ${settings.topic} -> dataset ${settings.datasetName} (id ${datasetId})`);
  });
  client.on("error", (error) => console.error("MQTT error:", error.message));
  client.on("message", (topic, payload) => {
    queue = queue.then(async () => {
      try {
        const { createdAt, fields } = parseMessage(payload);
        await timeseriesRepository.insertWideRow(datasetId, createdAt, entryIdFor(createdAt), fields);
      } catch (error) {
        console.error(`MQTT: rejected message on ${topic}: ${error.message}`);
      }
    });
  });
  return client;
}

module.exports = { startMqttIngestion, parseMessage, entryIdFor, WEATHER_MAPPINGS };
