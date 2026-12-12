const db = require("../src/db/pool");
const { runMigrations } = require("../src/db/migrate");

runMigrations(db)
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
