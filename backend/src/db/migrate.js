const fs = require("fs");
const path = require("path");

const MIGRATIONS_DIR = path.resolve(__dirname, "migrations");
const BASE_SCHEMA_FILE = path.resolve(__dirname, "schema.sql");
const BASE_TABLES = ["datasets", "timeseries_long", "timeseries"];

// Migration files are named NNN_description.sql and run in number order.
function listMigrationFiles(dir = MIGRATIONS_DIR) {
  return fs
    .readdirSync(dir)
    .filter((file) => /^\d{3}_.+\.sql$/.test(file))
    .sort();
}

async function findMissingBaseTables(db) {
  const result = await db.query(
    "SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(name) IS NULL",
    [BASE_TABLES],
  );
  return result.rows.map((row) => row.name);
}

// schema.sql drops and recreates the base tables, so it only runs on a
// database where none of them exist yet.
async function ensureBaseSchema(db, schemaFile, log) {
  const missing = await findMissingBaseTables(db);
  if (missing.length === 0) return false;
  if (missing.length < BASE_TABLES.length) {
    throw new Error(
      `Database has some base tables but not ${missing.join(", ")}. ` +
        "schema.sql was not run because it drops tables. Fix the database by hand.",
    );
  }
  await db.query(fs.readFileSync(schemaFile, "utf8"));
  log("Base schema created from schema.sql.");
  return true;
}

// Every migration must be safe to run again: this runs on each backend start.
async function runMigrations(db, options = {}) {
  const dir = options.dir || MIGRATIONS_DIR;
  const schemaFile = options.schemaFile || BASE_SCHEMA_FILE;
  const log = options.log || console.log;
  const files = listMigrationFiles(dir);
  let baseChecked = false;

  for (const file of files) {
    // 001 creates auth_users, which the base schema references.
    if (!baseChecked && !file.startsWith("001_")) {
      await ensureBaseSchema(db, schemaFile, log);
      baseChecked = true;
    }
    try {
      await db.query(fs.readFileSync(path.join(dir, file), "utf8"));
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${error.message}`);
    }
  }
  if (!baseChecked) await ensureBaseSchema(db, schemaFile, log);

  log(`Database migrations applied (${files.length} files).`);
  return files;
}

module.exports = { runMigrations, listMigrationFiles, BASE_TABLES };
