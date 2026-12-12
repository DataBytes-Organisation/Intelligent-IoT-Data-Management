const fs = require("fs");
const path = require("path");
const db = require("../src/db/pool");

async function migrate() {
  try {
    await db.query(
      fs.readFileSync(
        path.resolve(
          __dirname,
          "../src/db/migrations/007_add_unit_to_dataset_field_mappings.sql",
        ),
        "utf8",
      ),
    );
    console.log("Dataset field unit PostgreSQL migration applied.");
  } finally {
    await db.end();
  }
}

migrate().catch((error) => {
  console.error("Dataset field unit migration failed:", error);
  process.exitCode = 1;
});
