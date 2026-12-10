const db = require("../db/pool");

const repositoryError = (code, status, message) =>
  Object.assign(new Error(message), { code, status });

function runQuery(client, text, params) {
  if (client) return client.query(text, params);
  return db.query(text, params);
}

const SEVERITY_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3 };

function countByType(alerts) {
  const counts = { POINTWISE_ANOMALY: 0, CORRELATION_CHANGE: 0 };
  for (const alert of alerts) {
    counts[alert.alert_type] = (counts[alert.alert_type] || 0) + 1;
  }
  return counts;
}

function highestSeverity(alerts) {
  let best = null;
  let bestRank = 0;
  for (const alert of alerts) {
    const rank = SEVERITY_RANK[alert.severity] || 0;
    if (rank > bestRank) {
      bestRank = rank;
      best = alert.severity;
    }
  }
  return best;
}

function toAlert(row) {
  return {
    timestamp: row.timestamp.toISOString(),
    alert_type: row.alert_type,
    target: row.target,
    method: row.method,
    score: row.score == null ? null : Number(row.score),
    score_metadata: row.score_metadata,
    severity: row.severity,
    message: row.message,
    time_window: row.time_window,
    supporting_values: row.supporting_values,
    source: row.source,
    alert_id: row.id,
  };
}

const iso = (value) => (value == null ? null : new Date(value).toISOString());

// The stored result is the Analytics envelope (ENG-02 rule 1). Runs saved
// before result was stored fall back to the alert rows.
function storedResult(row, alerts) {
  const result = row.result || {};
  if (Array.isArray(result.alerts)) return result;
  return {
    status: row.status || "success",
    generated_at: iso(row.generated_at),
    alerts: alerts.map(toAlert),
    summary: { processed_items: null, alert_count: alerts.length },
    errors: [],
  };
}

function toSummary(row, alerts) {
  const result = storedResult(row, alerts);
  const resultAlerts = result.alerts || [];
  const request =
    row.request && Object.keys(row.request).length
      ? row.request
      : row.settings || {};
  return {
    id: row.id,
    datasetId: row.dataset_id,
    datasetName: row.dataset_name,
    datasetDeleted: row.dataset_deleted,
    status: result.status || row.status || "success",
    streams: Array.isArray(row.streams) ? row.streams : [],
    modelMetric: request.model ? (request.model.metric ?? null) : null,
    processedItems: result.summary?.processed_items ?? null,
    alertCount: result.summary?.alert_count ?? resultAlerts.length,
    alertCountByType: countByType(resultAlerts),
    highestSeverity: highestSeverity(resultAlerts),
    generatedAt: result.generated_at ?? iso(row.generated_at),
    createdAt: iso(row.created_at),
  };
}

function toDetail(row, alerts) {
  const request =
    row.request && Object.keys(row.request).length
      ? row.request
      : row.settings || {};
  return {
    ...toSummary(row, alerts),
    contractVersion: row.contract_version || "0.1",
    request,
    result: storedResult(row, alerts),
  };
}

async function loadAlerts(client, runId) {
  const result = await runQuery(
    client,
    `SELECT * FROM analysis_alerts WHERE run_id = $1 ORDER BY timestamp`,
    [runId],
  );
  return result.rows;
}

const RUN_COLUMNS = `
  r.id, r.user_id, r.dataset_id, r.streams, r.settings, r.request, r.result,
  r.status, r.contract_version, r.generated_at, r.created_at,
  COALESCE(r.dataset_name, d.name) AS dataset_name,
  (d.deleted_at IS NOT NULL OR (r.dataset_id IS NULL AND r.dataset_name IS NOT NULL)) AS dataset_deleted
`;

class AnalysisRepository {
  async saveAnalysisRun({
    userId,
    datasetId = null,
    datasetName = null,
    streams = [],
    settings = {},
    request = {},
    result = {},
    status = "success",
    contractVersion = null,
    generatedAt = null,
    scheduledFor = null,
    alerts = [],
    client: providedClient,
  }) {
    const client = providedClient || (await db.connect());
    const ownsClient = !providedClient;

    try {
      if (ownsClient) {
        await client.query("BEGIN");
      }

      const runResult = await client.query(
        `INSERT INTO analysis_runs
          (
            user_id,
            dataset_id,
            dataset_name,
            streams,
            settings,
            request,
            result,
            status,
            contract_version,
            generated_at,
            scheduled_for
          )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id`,
        [
          userId,
          datasetId,
          datasetName,
          JSON.stringify(streams),
          JSON.stringify(settings),
          JSON.stringify(request),
          JSON.stringify(result),
          status,
          contractVersion,
          generatedAt,
          scheduledFor,
        ],
      );

      const runId = runResult.rows[0].id;
      const savedAlerts = [];

      for (const alert of alerts) {
        const alertResult = await client.query(
          `INSERT INTO analysis_alerts
            (
              id,
              run_id,
              timestamp,
              alert_type,
              target,
              method,
              message,
              source,
              score,
              score_metadata,
              severity,
              time_window,
              supporting_values
            )
           VALUES
            (
              COALESCE($1::uuid, gen_random_uuid()),
              $2, $3, $4, $5, $6, $7, $8,
              $9, $10, $11, $12, $13
            )
           RETURNING id`,
          [
            alert.alert_id ?? null,
            runId,
            alert.timestamp,
            alert.alert_type,
            JSON.stringify(alert.target),
            alert.method,
            alert.message,
            JSON.stringify(alert.source),
            alert.score ?? null,
            alert.score_metadata == null
              ? null
              : JSON.stringify(alert.score_metadata),
            alert.severity ?? null,
            alert.time_window == null
              ? null
              : JSON.stringify(alert.time_window),
            alert.supporting_values == null
              ? null
              : JSON.stringify(alert.supporting_values),
          ],
        );

        savedAlerts.push({
          ...alert,
          alert_id: alertResult.rows[0].id,
        });
      }

      if (ownsClient) {
        await client.query("COMMIT");
      }

      return {
        runId,
        alerts: savedAlerts,
      };
    } catch (error) {
      if (ownsClient) {
        await client.query("ROLLBACK");
      }

      throw error;
    } finally {
      if (ownsClient) {
        client.release();
      }
    }
  }
  async hasScheduledRun({ userId, datasetId, scheduledFor, client }) {
    const result = await runQuery(
      client,
      `SELECT 1
     FROM analysis_runs
     WHERE user_id = $1
       AND dataset_id = $2
       AND scheduled_for = $3
     LIMIT 1`,
      [userId, datasetId, scheduledFor],
    );

    return result.rows.length > 0;
  }
  async findLatestRun({ userId, datasetId, client }) {
    const params = [userId];
    let datasetClause = "";
    if (datasetId != null) {
      params.push(datasetId);
      datasetClause = `AND r.dataset_id = $${params.length}`;
    }

    const result = await runQuery(
      client,
      `SELECT ${RUN_COLUMNS}
       FROM analysis_runs r
       LEFT JOIN datasets d ON d.id = r.dataset_id
       WHERE r.user_id = $1
       ${datasetClause}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT 1`,
      params,
    );

    if (result.rows.length === 0) {
      throw repositoryError("RUN_NOT_FOUND", 404, "Analysis run not found");
    }

    const alerts = await loadAlerts(client, result.rows[0].id);
    return toDetail(result.rows[0], alerts);
  }

  async listRuns({ userId, page, pageSize, datasetId, client }) {
    const params = [userId];
    let datasetClause = "";
    if (datasetId != null) {
      params.push(datasetId);
      datasetClause = `AND r.dataset_id = $${params.length}`;
    }

    const where = `WHERE r.user_id = $1 ${datasetClause}`;

    const countResult = await runQuery(
      client,
      `SELECT COUNT(*)::int AS total
       FROM analysis_runs r
       LEFT JOIN datasets d ON d.id = r.dataset_id
       ${where}`,
      params,
    );
    const totalItems = Number(countResult.rows[0].total);
    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize);

    const listParams = params.slice();
    listParams.push(pageSize, (page - 1) * pageSize);

    const result = await runQuery(
      client,
      `SELECT ${RUN_COLUMNS}
       FROM analysis_runs r
       LEFT JOIN datasets d ON d.id = r.dataset_id
       ${where}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    const items = [];
    for (const row of result.rows) {
      const alerts = await loadAlerts(client, row.id);
      items.push(toSummary(row, alerts));
    }

    return { items, page, pageSize, totalItems, totalPages };
  }

  async findRunById({ runId, userId, role, client }) {
    const result = await runQuery(
      client,
      `SELECT ${RUN_COLUMNS}
       FROM analysis_runs r
       LEFT JOIN datasets d ON d.id = r.dataset_id
       WHERE r.id = $1 AND r.user_id = $2`,
      [runId, userId],
    );

    // ENG-02 rule 4: another user's run is 404, so its existence is not revealed.
    if (result.rows.length === 0) {
      throw repositoryError("RUN_NOT_FOUND", 404, "Analysis run not found");
    }

    const row = result.rows[0];

    const alerts = await loadAlerts(client, row.id);
    return toDetail(row, alerts);
  }
}

module.exports = new AnalysisRepository();
