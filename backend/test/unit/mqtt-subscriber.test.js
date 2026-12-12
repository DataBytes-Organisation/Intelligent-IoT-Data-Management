const test = require("node:test");
const assert = require("node:assert/strict");
const { parseMessage, entryIdFor, WEATHER_MAPPINGS } = require("../../src/ingestion/mqttSubscriber");

const message = (body) => Buffer.from(JSON.stringify(body));

test("a contract message becomes one wide row", () => {
  const row = parseMessage(message({
    created_at: "2026-12-01T01:00:00.123Z",
    field1: 11.7, field2: "67", field3: 1024.5, field4: null,
  }));
  assert.equal(row.createdAt, "2026-12-01T01:00:00.123Z");
  assert.deepEqual(row.fields, { field1: 11.7, field2: 67, field3: 1024.5, field4: null });
});

test("a missing or invalid timestamp is rejected", () => {
  assert.throws(() => parseMessage(message({ field1: 1 })), /created_at/);
  assert.throws(() => parseMessage(message({ created_at: "soon", field1: 1 })), /created_at/);
});

test("a non numeric reading is rejected", () => {
  assert.throws(
    () => parseMessage(message({ created_at: "2026-12-01T01:00:00Z", field1: "hot" })),
    /field1 must be numeric/,
  );
});

test("weather fields map to logical metric names", () => {
  assert.deepEqual(
    WEATHER_MAPPINGS.map((mapping) => mapping.sourceField),
    ["temperature", "humidity", "pressure", "wind_speed"],
  );
});

test("weather fields include display units", () => {
  assert.deepEqual(
    WEATHER_MAPPINGS.map((mapping) => ({
      sourceField: mapping.sourceField,
      displayName: mapping.displayName,
      unit: mapping.unit,
    })),
    [
      { sourceField: "temperature", displayName: "Temperature", unit: "°C" },
      { sourceField: "humidity", displayName: "Humidity", unit: "%" },
      { sourceField: "pressure", displayName: "Pressure", unit: "hPa" },
      { sourceField: "wind_speed", displayName: "Wind speed", unit: "km/h" },
    ],
  );
});

test("the same reading time always gets the same entry_id", () => {
  assert.equal(entryIdFor("2026-09-01T00:00:00Z"), 1788220800);
  assert.equal(entryIdFor("2026-09-01T00:00:00.000Z"), entryIdFor("2026-09-01T00:00:00Z"));
  assert.notEqual(entryIdFor("2026-09-01T01:00:00Z"), entryIdFor("2026-09-01T00:00:00Z"));
});
