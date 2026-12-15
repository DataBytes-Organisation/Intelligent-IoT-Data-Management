const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('crypto');

require('dotenv').config();

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is not configured.');
}

// Use the isolated test database.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const db = require('../../src/db/pool');
const analyticsAlertRepository = require('../../src/repositories/analyticsAlertRepository');

test('analysis runs and their alerts are persisted together', async (t) => {
  const userId = randomUUID();
  let datasetId;

  try {
    // Create a test user.
    await db.query(
      `INSERT INTO auth_users (id, email, password_hash)
       VALUES ($1, $2, $3)`,
      [
        userId,
        `analysis-run-test-${userId}@example.com`,
        'test-password-hash',
      ]
    );

    // Create a test dataset.
    const datasetResult = await db.query(
      `INSERT INTO datasets (name, created_by)
       VALUES ($1, $2)
       RETURNING id`,
      ['Analysis run persistence test', userId]
    );

    datasetId = datasetResult.rows[0].id;

    const alert = {
      timestamp: '2026-12-14T10:00:00.000Z',
      alert_type: 'POINTWISE_ANOMALY',
      target: {
        entity: 'sensor-001',
        metric: 'temperature',
      },
      method: 'Z_SCORE',
      score: 3.5,
      score_metadata: {
        threshold: 3,
      },
      severity: 'HIGH',
      message: 'Temperature anomaly detected',
      time_window: {
        start: '2026-12-14T09:55:00.000Z',
        end: '2026-12-14T10:00:00.000Z',
      },
      supporting_values: {
        temperature: 38.5,
      },
      source: {
        service: 'analytics',
      },
    };

    // Test 1: Save a run containing alerts.
    await t.test('saves a run and links its alerts', async () => {
      const response = {
        status: 'success',
        generated_at: '2026-12-14T10:00:00.000Z',
        summary: {
          processed_items: 100,
          alert_count: 1,
        },
        alerts: [alert],
      };

      const result = await analyticsAlertRepository.createAnalysisRun({
        analyticsResponse: response,
        userId,
        datasetId,
        analysisConfig: {
          model: {
            detector: 'isolationforest',
          },
          correlation: {
            method: 'pearson',
          },
        },
      });

      assert.ok(result.run.id);
      assert.equal(result.run.user_id, userId);
      assert.equal(result.run.dataset_id, datasetId);
      assert.equal(result.run.status, 'success');
      assert.equal(result.run.processed_items, 100);
      assert.equal(result.run.alert_count, 1);

      assert.equal(result.alerts.length, 1);
      assert.equal(result.alerts[0].analysis_run_id, result.run.id);
      assert.ok(result.alerts[0].alert_id);

      const storedAlerts = await db.query(
        `SELECT *
         FROM analytics_alerts
         WHERE analysis_run_id = $1 AND user_id = $2`,
        [result.run.id, userId]
      );

      assert.equal(storedAlerts.rows.length, 1);
      assert.equal(storedAlerts.rows[0].alert_type, alert.alert_type);
      assert.equal(storedAlerts.rows[0].message, alert.message);
      assert.equal(
        storedAlerts.rows[0].alert_data.analysis_run_id,
        result.run.id
      );

      const storedRun = await db.query(
        `SELECT *
         FROM analysis_runs
         WHERE id = $1 AND user_id = $2`,
        [result.run.id, userId]
      );

      assert.equal(storedRun.rows.length, 1);
      assert.deepEqual(storedRun.rows[0].summary, response.summary);
    });

    // Test 2: Save a successful run with zero alerts.
    await t.test('saves a successful run with no alerts', async () => {
      const response = {
        status: 'success',
        generated_at: '2026-12-14T11:00:00.000Z',
        summary: {
          processed_items: 100,
          alert_count: 0,
        },
        alerts: [],
      };

      const result = await analyticsAlertRepository.createAnalysisRun({
        analyticsResponse: response,
        userId,
        datasetId,
      });

      assert.ok(result.run.id);
      assert.equal(result.run.alert_count, 0);
      assert.equal(result.run.processed_items, 100);
      assert.deepEqual(result.alerts, []);

      const storedRun = await db.query(
        `SELECT id, alert_count
         FROM analysis_runs
         WHERE id = $1`,
        [result.run.id]
      );

      assert.equal(storedRun.rows.length, 1);
      assert.equal(storedRun.rows[0].alert_count, 0);

      const storedAlerts = await db.query(
        `SELECT id
         FROM analytics_alerts
         WHERE analysis_run_id = $1`,
        [result.run.id]
      );

      assert.equal(storedAlerts.rows.length, 0);
    });

    // Test 3: Verify failed alert insertion rolls back the run.
    await t.test('rolls back the run when an alert insert fails', async () => {
      const before = await db.query(
        `SELECT COUNT(*)::integer AS count
         FROM analysis_runs
         WHERE user_id = $1`,
        [userId]
      );

      const response = {
        status: 'success',
        generated_at: '2026-12-14T12:00:00.000Z',
        summary: {
          processed_items: 50,
        },
        alerts: [
          {
            ...alert,
            alert_type: 'INVALID_ALERT_TYPE',
          },
        ],
      };

      await assert.rejects(
        analyticsAlertRepository.createAnalysisRun({
          analyticsResponse: response,
          userId,
          datasetId,
        })
      );

      const after = await db.query(
        `SELECT COUNT(*)::integer AS count
         FROM analysis_runs
         WHERE user_id = $1`,
        [userId]
      );

      assert.equal(after.rows[0].count, before.rows[0].count);
    });
  } finally {
    // Remove all test records.
    if (datasetId !== undefined) {
      await db.query('DELETE FROM datasets WHERE id = $1', [datasetId]);
    }

    await db.query('DELETE FROM auth_users WHERE id = $1', [userId]);
  }
});

test.after(async () => {
  await db.end();
});
