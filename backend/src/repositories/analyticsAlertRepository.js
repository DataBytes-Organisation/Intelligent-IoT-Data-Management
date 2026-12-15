
const db = require("../db/pool");

class AnalyticsAlertRepository {
  /**
   * Save a batch of analytics alerts permanently.
   * All alerts are saved in one transaction.
   */
  async createMany({ alerts, userId, datasetId = null }) {
    if (!Array.isArray(alerts) || alerts.length === 0) {
      return [];
    }

    if (!userId) {
      throw new Error("A user ID is required to persist analytics alerts.");
    }

    const client = await db.connect();

    try {
      await client.query("BEGIN");

      const savedAlerts = [];

      for (const alert of alerts) {
        const result = await client.query(
          `
          WITH generated AS (
            SELECT gen_random_uuid() AS id
          )
          INSERT INTO analytics_alerts (
            id, user_id, dataset_id, alert_timestamp, alert_type,
            target, method, score, score_metadata, severity,
            message, time_window, supporting_values, source, alert_data
          )
          SELECT
            generated.id, $1, $2, $3, $4, $5::jsonb, $6, $7,
            $8::jsonb, $9, $10, $11::jsonb, $12::jsonb,
            $13::jsonb,
            $14::jsonb || jsonb_build_object(
              'alert_id', generated.id::text
            )
          FROM generated
          RETURNING id
          `,
          [
            userId,
            datasetId,
            alert.timestamp,
            alert.alert_type,
            JSON.stringify(alert.target),
            alert.method,
            alert.score ?? null,
            alert.score_metadata == null
              ? null
              : JSON.stringify(alert.score_metadata),
            alert.severity ?? null,
            alert.message,
            alert.time_window == null
              ? null
              : JSON.stringify(alert.time_window),
            alert.supporting_values == null
              ? null
              : JSON.stringify(alert.supporting_values),
            JSON.stringify(alert.source),
            JSON.stringify(alert),
          ]
        );

        savedAlerts.push({
          ...alert,
          alert_id: result.rows[0].id,
        });
      }

      await client.query("COMMIT");
      return savedAlerts;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Save one complete analysis run and all its alerts.
   * The run is saved even when there are zero alerts.
   */
  async createAnalysisRun({
    analyticsResponse,
    userId,
    datasetId = null,
    analysisConfig = {},
  }) {
    if (!userId) {
      throw new Error("A user ID is required to persist an analysis run.");
    }

    if (
      !analyticsResponse ||
      typeof analyticsResponse !== "object" ||
      Array.isArray(analyticsResponse)
    ) {
      throw new Error("A valid analytics response is required.");
    }

    const alerts = analyticsResponse.alerts;

    if (!Array.isArray(alerts)) {
      throw new Error("Analytics response must contain an alerts array.");
    }

    const summary = analyticsResponse.summary ?? {};
    const processedItems = Number(summary.processed_items ?? 0);

    if (
      !Number.isInteger(processedItems) ||
      processedItems < 0
    ) {
      throw new Error("The processed item count must be a non-negative integer.");
    }

    const status = analyticsResponse.status ?? "success";

    if (!["success", "partial", "failed"].includes(status)) {
      throw new Error("Invalid analysis run status.");
    }

    const client = await db.connect();

    try {
      await client.query("BEGIN");

      // Create the analysis run, including runs with no alerts.
      const runResult = await client.query(
        `
        INSERT INTO analysis_runs (
          user_id,
          dataset_id,
          generated_at,
          status,
          processed_items,
          alert_count,
          summary,
          analysis_config,
          result_data
        )
        VALUES (
          $1, $2, COALESCE($3::timestamptz, CURRENT_TIMESTAMP),
          $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb
        )
        RETURNING *
        `,
        [
          userId,
          datasetId,
          analyticsResponse.generated_at ?? null,
          status,
          processedItems,
          alerts.length,
          JSON.stringify(summary),
          JSON.stringify(analysisConfig),
          JSON.stringify(analyticsResponse),
        ]
      );

      const run = runResult.rows[0];
      const savedAlerts = [];

      // Save every alert and associate it with this run.
      for (const alert of alerts) {
        const alertResult = await client.query(
          `
          WITH generated AS (
            SELECT gen_random_uuid() AS id
          )
          INSERT INTO analytics_alerts (
            id,
            user_id,
            dataset_id,
            analysis_run_id,
            alert_timestamp,
            alert_type,
            target,
            method,
            score,
            score_metadata,
            severity,
            message,
            time_window,
            supporting_values,
            source,
            alert_data
          )
          SELECT
            generated.id,
            $1,
            $2,
            $3,
            $4,
            $5,
            $6::jsonb,
            $7,
            $8,
            $9::jsonb,
            $10,
            $11,
            $12::jsonb,
            $13::jsonb,
            $14::jsonb,
            $15::jsonb || jsonb_build_object(
              'alert_id', generated.id::text,
              'analysis_run_id', $3::uuid
            )
          FROM generated
          RETURNING id
          `,
          [
            userId,
            datasetId,
            run.id,
            alert.timestamp,
            alert.alert_type,
            JSON.stringify(alert.target),
            alert.method,
            alert.score ?? null,
            alert.score_metadata == null
              ? null
              : JSON.stringify(alert.score_metadata),
            alert.severity ?? null,
            alert.message,
            alert.time_window == null
              ? null
              : JSON.stringify(alert.time_window),
            alert.supporting_values == null
              ? null
              : JSON.stringify(alert.supporting_values),
            JSON.stringify(alert.source),
            JSON.stringify(alert),
          ]
        );

        savedAlerts.push({
          ...alert,
          alert_id: alertResult.rows[0].id,
          analysis_run_id: run.id,
        });
      }

      await client.query("COMMIT");

      return {
        run,
        alerts: savedAlerts,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }


  /**
   * Retrieve analysis history for one user.
   * Optionally filter by dataset and paginate the results.
   */
  async getAnalysisHistory({
    userId,
    datasetId = null,
    limit = 20,
    offset = 0,
  }) {
    if (!userId) {
      throw new Error("A user ID is required to retrieve analysis history.");
    }

    const countResult = await db.query(
      `
      SELECT COUNT(*)::integer AS total
      FROM analysis_runs
      WHERE user_id = $1
        AND ($2::integer IS NULL OR dataset_id = $2::integer)
      `,
      [userId, datasetId]
    );

    const historyResult = await db.query(
      `
      SELECT
        runs.*,
        COALESCE(
          (
            SELECT jsonb_agg(
              alerts.alert_data
              ORDER BY alerts.alert_timestamp DESC, alerts.created_at DESC
            )
            FROM analytics_alerts AS alerts
            WHERE alerts.analysis_run_id = runs.id
              AND alerts.user_id = runs.user_id
          ),
          '[]'::jsonb
        ) AS alerts
      FROM analysis_runs AS runs
      WHERE runs.user_id = $1
        AND ($2::integer IS NULL OR runs.dataset_id = $2::integer)
      ORDER BY runs.generated_at DESC, runs.created_at DESC
      LIMIT $3 OFFSET $4
      `,
      [userId, datasetId, limit, offset]
    );

    return {
      runs: historyResult.rows,
      total: countResult.rows[0].total,
    };
  }
}

module.exports = new AnalyticsAlertRepository();
