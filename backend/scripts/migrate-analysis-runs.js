const fs = require('fs');
const path = require('path');
const pool = require('../src/db/pool');

async function runMigration() {
  let client;

  try {
    const migrationPath = path.join(
      __dirname,
      '../src/db/migrations/006_create_analysis_runs.sql'
    );

    const sql = fs.readFileSync(migrationPath, 'utf8');

    console.log('Running analysis runs migration...');

    client = await pool.connect();

    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');

    console.log('Analysis runs migration completed successfully.');
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error(
          'Analysis runs migration rollback failed:',
          rollbackError.message
        );
      }
    }

    console.error('Analysis runs migration failed:', error.message);
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

runMigration();
