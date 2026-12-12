const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mappingsForChannel,
} = require("../../src/services/thingSpeakFieldMappings");

test("ThingSpeak channel 12397 weather fields include standard names and units", () => {
  assert.deepEqual(
    mappingsForChannel("12397").map((mapping) => ({
      storageField: mapping.storageField,
      sourceField: mapping.sourceField,
      displayName: mapping.displayName,
      unit: mapping.unit,
    })),
    [
      {
        storageField: "field3",
        sourceField: "humidity",
        displayName: "Humidity",
        unit: "%",
      },
      {
        storageField: "field4",
        sourceField: "temperature",
        displayName: "Temperature",
        unit: "°C",
      },
      {
        storageField: "field6",
        sourceField: "pressure",
        displayName: "Pressure",
        unit: "hPa",
      },
    ],
  );
});

test("ThingSpeak channel 1350261 includes units for known metrics", () => {
  const bySource = Object.fromEntries(
    mappingsForChannel("1350261").map((mapping) => [
      mapping.sourceField,
      mapping.unit,
    ]),
  );

  assert.equal(bySource.temperature, "°C");
  assert.equal(bySource.humidity, "%");
  assert.equal(bySource.air_pressure, "hPa");
  assert.equal(bySource.eco2, "ppm");
  assert.equal(bySource.etvoc, "ppb");
  assert.equal(bySource.conductance, null);
});
