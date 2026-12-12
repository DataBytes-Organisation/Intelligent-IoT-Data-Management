const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { runMigrations, listMigrationFiles } = require("../../src/db/migrate");

function makeMigrationsDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrations-"));
  fs.writeFileSync(path.join(dir, "010_last.sql"), "-- 010");
  fs.writeFileSync(path.join(dir, "001_auth.sql"), "-- 001");
  fs.writeFileSync(path.join(dir, "002_next.sql"), "-- 002");
  fs.writeFileSync(path.join(dir, "notes.txt"), "-- not a migration");
  const schemaFile = path.join(dir, "schema.sql");
  fs.writeFileSync(schemaFile, "-- schema");
  return { dir, schemaFile };
}

function fakeDb({ missingTables = [], failOn = null } = {}) {
  const ran = [];
  return {
    ran,
    async query(sql) {
      if (sql.includes("to_regclass")) {
        return { rows: missingTables.map((name) => ({ name })) };
      }
      ran.push(sql);
      if (failOn && sql === failOn) throw new Error("syntax error");
      return { rows: [] };
    },
  };
}

const quiet = () => {};
const ALL_BASE = ["datasets", "timeseries_long", "timeseries"];

test("runs numbered migrations in order and ignores other files", async () => {
  const { dir, schemaFile } = makeMigrationsDir();
  const db = fakeDb();
  await runMigrations(db, { dir, schemaFile, log: quiet });
  assert.deepEqual(db.ran, ["-- 001", "-- 002", "-- 010"]);
});

test("creates the base schema after 001 only on an empty database", async () => {
  const { dir, schemaFile } = makeMigrationsDir();
  const db = fakeDb({ missingTables: ALL_BASE });
  await runMigrations(db, { dir, schemaFile, log: quiet });
  assert.deepEqual(db.ran, ["-- 001", "-- schema", "-- 002", "-- 010"]);
});

test("never runs schema.sql when some base tables already exist", async () => {
  const { dir, schemaFile } = makeMigrationsDir();
  const db = fakeDb({ missingTables: ["timeseries"] });
  await assert.rejects(
    runMigrations(db, { dir, schemaFile, log: quiet }),
    /schema.sql was not run/,
  );
  assert.deepEqual(db.ran, ["-- 001"]);
});

test("stops at a failing migration and names the file", async () => {
  const { dir, schemaFile } = makeMigrationsDir();
  const db = fakeDb({ failOn: "-- 002" });
  await assert.rejects(
    runMigrations(db, { dir, schemaFile, log: quiet }),
    /Migration 002_next.sql failed: syntax error/,
  );
  assert.deepEqual(db.ran, ["-- 001", "-- 002"]);
});

test("repository migrations start with 001_auth and include the unit column", () => {
  const files = listMigrationFiles();
  assert.equal(files[0], "001_auth.sql");
  assert.ok(files.includes("007_add_unit_to_dataset_field_mappings.sql"));
});
