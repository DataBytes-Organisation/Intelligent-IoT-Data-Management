require('dotenv').config({
  path: require('path').resolve(__dirname, '../.env'),
});

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is not configured.');
}

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET ||= 'test-only-secret-not-for-production';

const app = require('../src/app');
const db = require('../src/db/pool');
const datasetRepository = require('../src/repositories/datasetRepository');
const analyticsAlertRepository = require('../src/repositories/analyticsAlertRepository');
const timeseriesService = require('../src/services/timeseriesService');
const {
  buildAnalyticsPayload,
  normaliseRows,
} = require('../src/services/analyseService');
const { ensureThingSpeakDataset } = require('../src/services/thingspeakService');

function authHeaders(userId = '11111111-1111-4111-8111-111111111111') {
  return {
    authorization: `Bearer ${jwt.sign({ sub: userId }, process.env.JWT_SECRET)}`,
  };
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

test('1350261 ThingSpeak rows use the documented canonical metric names', () => {
  assert.deepEqual(
    normaliseRows([
      {
        created_at: '2026-08-27T00:00:00Z',
        field1: 650,
        field2: 120,
        field3: 21.5,
        field4: 1008.2,
        field5: 48.3,
        field6: 21.7,
        field7: 35.1,
        field8: 723,
      },
    ], 'thingspeak-1350261'),
    [{
      timestamp: '2026-08-27T00:00:00.000Z',
      eco2: 650,
      etvoc: 120,
      temperature: 21.5,
      air_pressure: 1008.2,
      humidity: 48.3,
      temperature_secondary: 21.7,
      controller_temperature: 35.1,
      conductance: 723,
    }],
  );
});

test('uploaded dataset selections and stored values use sourceField names', async () => {
  const payload = await buildAnalyticsPayload(
    {
      datasetId: 42,
      model: { metric: 'field1' },
      correlation: { streams: ['field1', 'field2'] },
    },
    [{
      created_at: '2026-04-28T15:25:15.000Z',
      entry_id: 1,
      field1: 16.7,
      field2: null,
    }],
    {
      name: 'microclimate-april',
      mappings: [
        { storageField: 'field1', sourceField: 'AirTemperature' },
        { storageField: 'field2', sourceField: 'RelativeHumidity' },
      ],
    },
  );

  assert.deepEqual(payload, {
    entity_id: 'microclimate-april',
    timestamp_col: 'timestamp',
    data: [{
      timestamp: '2026-04-28T15:25:15.000Z',
      AirTemperature: 16.7,
      RelativeHumidity: null,
    }],
    model: { detector: 'isolationforest', metric: 'AirTemperature', parameters: {} },
    correlation: {
      streams: ['AirTemperature', 'RelativeHumidity'],
      window_size: 20,
      step_size: 10,
      method: 'pearson',
    },
  });
});

test('dataset-first analysis rejects a selected stream with no mapping', async () => {
  await assert.rejects(
    () => buildAnalyticsPayload(
      {
        datasetId: 42,
        model: { metric: 'field8' },
        correlation: { streams: ['field1', 'field8'] },
      },
      [{ created_at: '2026-04-28T15:25:15.000Z', entry_id: 1, field1: 16.7 }],
      {
        name: 'microclimate-april',
        mappings: [{ storageField: 'field1', sourceField: 'AirTemperature' }],
      },
    ),
    (error) => error.code === 'ANALYTICS_METRIC_UNMAPPED' && error.status === 400,
  );
});

test('ThingSpeak live dataset is seeded with configured channel mappings', async () => {
  const originalQuery = db.query;
  const originalEnsureMappings = datasetRepository.ensureSystemMappings;
  const originalOwnerId = process.env.THINGSPEAK_DATASET_OWNER_ID;

  process.env.THINGSPEAK_DATASET_OWNER_ID = 'thingspeak-owner-uuid';

  let receivedMappings;

  db.query = async (query, values) => {
    if (query.includes('SELECT id FROM auth_users')) {
      assert.deepEqual(values, ['thingspeak-owner-uuid']);

      return {
        rows: [
          {
            id: 'thingspeak-owner-uuid',
          },
        ],
      };
    }

    if (query.includes('INSERT INTO datasets')) {
      assert.deepEqual(values, [
        'thingspeak-live',
        'thingspeak-owner-uuid',
      ]);

      return {
        rows: [
          {
            id: 42,
          },
        ],
      };
    }

    throw new Error(`Unexpected SQL: ${query}`);
  };

  datasetRepository.ensureSystemMappings = async (
    datasetId,
    mappings,
  ) => {
    assert.equal(datasetId, 42);
    receivedMappings = mappings;
  };

  try {
    const dataset = await ensureThingSpeakDataset('1350261');

    assert.equal(dataset.id, 42);

    assert.deepEqual(
      receivedMappings.map(
        ({ storageField, sourceField }) => ({
          storageField,
          sourceField,
        }),
      ),
      [
        { storageField: 'field1', sourceField: 'eco2' },
        { storageField: 'field2', sourceField: 'etvoc' },
        { storageField: 'field3', sourceField: 'temperature' },
        { storageField: 'field4', sourceField: 'air_pressure' },
        { storageField: 'field5', sourceField: 'humidity' },
        {
          storageField: 'field6',
          sourceField: 'temperature_secondary',
        },
        {
          storageField: 'field7',
          sourceField: 'controller_temperature',
        },
        { storageField: 'field8', sourceField: 'conductance' },
      ],
    );
  } finally {
    db.query = originalQuery;
    datasetRepository.ensureSystemMappings = originalEnsureMappings;

    if (originalOwnerId === undefined) {
      delete process.env.THINGSPEAK_DATASET_OWNER_ID;
    } else {
      process.env.THINGSPEAK_DATASET_OWNER_ID = originalOwnerId;
    }
  }
});

test('protected dataset, series, and analysis routes reject requests without an access token', async () => {
  const backendServer = http.createServer(app);
  const backendPort = await listen(backendServer);

  try {
    for (const [path, options] of [
      ['/api/streams', {}],
      ['/api/datasets', {}],
      ['/api/datasets/42', {}],
      ['/api/datasets/42/series', {}],
      ['/api/analyse', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }],
    ]) {
      const response = await fetch(`http://127.0.0.1:${backendPort}${path}`, options);
      assert.equal(response.status, 401, path);
      assert.equal((await response.json()).error.code, 'UNAUTHENTICATED');
    }

    const registerResponse = await fetch(
      `http://127.0.0.1:${backendPort}/api/auth/register`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    assert.notEqual(registerResponse.status, 401);
  } finally {
    await close(backendServer);
  }
});


test('POST /api/analyse normalises Backend data and persists the analysis run and alerts', async () => {
  let receivedPayload;
  let userId;
  let datasetId;

  const analyticsServer = http.createServer((req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/analytics/analyze');

    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      receivedPayload = JSON.parse(body);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        status: 'success',
        generated_at: '2026-08-27T00:00:00.000Z',
        alerts: [
          {
            timestamp: '2026-08-27T00:00:00.000Z',
            alert_type: 'POINTWISE_ANOMALY',
            target: {
              entity: 'thingspeak-12397',
              metric: 'temperature',
            },
            method: 'isolationforest',
            score: 0.98,
            severity: 'high',
            message: 'Temperature anomaly detected',
            source: {
              component: 'pointwise_anomaly',
              metric: 'temperature',
            },
          },
        ],
        summary: { processed_items: 2, alert_count: 1 },
        errors: [],
      }));
    });
  });

  const analyticsPort = await listen(analyticsServer);
  const backendServer = http.createServer(app);
  const backendPort = await listen(backendServer);

  const originalUrl = process.env.ANALYTICS_SERVICE_URL;
  const originalSeriesLoader = timeseriesService.getWideEntriesForDatasetId;
  const originalFindById = datasetRepository.findById;

  try {
    userId = randomUUID();

    await db.query(
      `INSERT INTO auth_users (id, email, password_hash)
       VALUES ($1, $2, $3)`,
      [userId, `${userId}@example.test`, 'integration-test-only']
    );

    const dataset = await datasetRepository.create({
      name: `analysis-history-test-${randomUUID()}`,
      userId,
    });
    datasetId = dataset.id;

    process.env.ANALYTICS_SERVICE_URL = `http://127.0.0.1:${analyticsPort}`;

    timeseriesService.getWideEntriesForDatasetId = async () => [
      {
        created_at: '2026-08-27T00:00:00.000Z',
        entry_id: 1,
        field3: '50.5',
        field4: '24.2',
        field6: '29.91',
      },
      {
        created_at: '2026-08-27T00:01:00.000Z',
        entry_id: 2,
        field3: '51.0',
        field4: '24.4',
        field6: '29.92',
      },
    ];

    datasetRepository.findById = async () => ({
      id: datasetId,
      name: 'thingspeak-12397',
      mappings: [
        { storageField: 'field3', sourceField: 'humidity' },
        { storageField: 'field4', sourceField: 'temperature' },
        { storageField: 'field6', sourceField: 'pressure' },
      ],
    });

    const response = await fetch(`http://127.0.0.1:${backendPort}/api/analyse`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...authHeaders(userId),
      },
      body: JSON.stringify({
        datasetId,
        model: { metric: 'temperature' },
        correlation: { streams: ['temperature', 'humidity'] },
      }),
    });

    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.status, 'success');
    assert.equal(body.summary.processed_items, 2);
    assert.equal(body.summary.alert_count, 1);
    assert.equal(typeof body.analysis_run_id, 'string');
    assert.equal(body.alerts.length, 1);
    assert.equal(body.alerts[0].analysis_run_id, body.analysis_run_id);

    assert.deepEqual(receivedPayload, {
      entity_id: 'thingspeak-12397',
      timestamp_col: 'timestamp',
      data: [
        {
          timestamp: '2026-08-27T00:00:00.000Z',
          humidity: 50.5,
          temperature: 24.2,
          pressure: 1012.8692490000001,
        },
        {
          timestamp: '2026-08-27T00:01:00.000Z',
          humidity: 51,
          temperature: 24.4,
          pressure: 1013.2078880000001,
        },
      ],
      model: {
        detector: 'isolationforest',
        metric: 'temperature',
        parameters: {},
      },
      correlation: {
        streams: ['temperature', 'humidity'],
        window_size: 20,
        step_size: 10,
        method: 'pearson',
      },
    });

    const runResult = await db.query(
      `SELECT id, user_id, dataset_id, status, processed_items,
              alert_count, summary, analysis_config, result_data
       FROM analysis_runs
       WHERE id = $1 AND user_id = $2`,
      [body.analysis_run_id, userId]
    );

    assert.equal(runResult.rows.length, 1);

    const savedRun = runResult.rows[0];
    assert.equal(savedRun.user_id, userId);
    assert.equal(savedRun.dataset_id, datasetId);
    assert.equal(savedRun.status, 'success');
    assert.equal(savedRun.processed_items, 2);
    assert.equal(savedRun.alert_count, 1);
    assert.equal(savedRun.analysis_config.entity_id, 'thingspeak-12397');
    assert.equal(savedRun.result_data.alerts.length, 1);

    const alertResult = await db.query(
      `SELECT id, user_id, dataset_id, analysis_run_id,
              alert_type, message, alert_data
       FROM analytics_alerts
       WHERE analysis_run_id = $1 AND user_id = $2`,
      [body.analysis_run_id, userId]
    );

    assert.equal(alertResult.rows.length, 1);

    const savedAlert = alertResult.rows[0];
    assert.equal(savedAlert.user_id, userId);
    assert.equal(savedAlert.dataset_id, datasetId);
    assert.equal(savedAlert.analysis_run_id, body.analysis_run_id);
    assert.equal(savedAlert.alert_type, 'POINTWISE_ANOMALY');
    assert.equal(savedAlert.message, 'Temperature anomaly detected');
    assert.equal(savedAlert.alert_data.analysis_run_id, body.analysis_run_id);
    assert.equal(savedAlert.alert_data.alert_id, savedAlert.id);
  } finally {
    timeseriesService.getWideEntriesForDatasetId = originalSeriesLoader;
    datasetRepository.findById = originalFindById;

    if (originalUrl === undefined) {
      delete process.env.ANALYTICS_SERVICE_URL;
    } else {
      process.env.ANALYTICS_SERVICE_URL = originalUrl;
    }

    try {
      if (userId) {
        await db.query('DELETE FROM analytics_alerts WHERE user_id = $1', [userId]);
        await db.query('DELETE FROM analysis_runs WHERE user_id = $1', [userId]);
      }

      if (datasetId) {
        await db.query('DELETE FROM datasets WHERE id = $1', [datasetId]);
      }

      if (userId) {
        await db.query('DELETE FROM auth_users WHERE id = $1', [userId]);
      }
    } finally {
      await close(backendServer);
      await close(analyticsServer);
    }
  }
});


test('GET /api/analysis-history returns only the authenticated user’s runs with alerts, filtering and pagination', async () => {
  let userId;
  let otherUserId;
  const datasetIds = [];

  const backendServer = http.createServer(app);
  const backendPort = await listen(backendServer);

  const createUser = async () => {
    const id = randomUUID();

    await db.query(
      `INSERT INTO auth_users (id, email, password_hash)
       VALUES ($1, $2, $3)`,
      [id, `${id}@example.test`, 'integration-test-only']
    );

    return id;
  };

  const createDataset = async (ownerId) => {
    const dataset = await datasetRepository.create({
      name: `history-test-${randomUUID()}`,
      userId: ownerId,
    });

    datasetIds.push(dataset.id);
    return dataset.id;
  };

  const createRun = async ({
    ownerId,
    datasetId,
    generatedAt,
    message,
  }) => {
    return analyticsAlertRepository.createAnalysisRun({
      userId: ownerId,
      datasetId,
      analysisConfig: {
        model: { metric: 'temperature' },
      },
      analyticsResponse: {
        status: 'success',
        generated_at: generatedAt,
        alerts: [
          {
            timestamp: generatedAt,
            alert_type: 'POINTWISE_ANOMALY',
            target: { metric: 'temperature' },
            method: 'isolationforest',
            score: 0.98,
            severity: 'high',
            message,
            source: { component: 'pointwise_anomaly' },
          },
        ],
        summary: {
          processed_items: 2,
          alert_count: 1,
        },
        errors: [],
      },
    });
  };

  try {
    userId = await createUser();
    otherUserId = await createUser();

    const datasetOne = await createDataset(userId);
    const datasetTwo = await createDataset(userId);
    const otherDataset = await createDataset(otherUserId);

    await createRun({
      ownerId: userId,
      datasetId: datasetOne,
      generatedAt: '2026-08-27T00:00:00.000Z',
      message: 'First temperature anomaly',
    });

    await createRun({
      ownerId: userId,
      datasetId: datasetTwo,
      generatedAt: '2026-08-28T00:00:00.000Z',
      message: 'Second temperature anomaly',
    });

    await createRun({
      ownerId: userId,
      datasetId: datasetOne,
      generatedAt: '2026-08-29T00:00:00.000Z',
      message: 'Third temperature anomaly',
    });

    await createRun({
      ownerId: otherUserId,
      datasetId: otherDataset,
      generatedAt: '2026-08-30T00:00:00.000Z',
      message: 'Another user’s anomaly',
    });

    // Verify user isolation and pagination.
    const firstResponse = await fetch(
      `http://127.0.0.1:${backendPort}/api/analysis-history?limit=2&offset=0`,
      { headers: authHeaders(userId) }
    );

    assert.equal(firstResponse.status, 200);

    const firstBody = await firstResponse.json();

    assert.equal(firstBody.pagination.total, 3);
    assert.equal(firstBody.pagination.limit, 2);
    assert.equal(firstBody.pagination.offset, 0);
    assert.equal(firstBody.runs.length, 2);

    assert.deepEqual(
      firstBody.runs.map((run) => run.alerts[0].message),
      [
        'Third temperature anomaly',
        'Second temperature anomaly',
      ]
    );

    for (const run of firstBody.runs) {
      assert.equal(run.user_id, userId);
      assert.equal(run.alerts.length, 1);
      assert.equal(run.alert_count, 1);
      assert.equal(run.summary.processed_items, 2);
    }

    // Verify the next page.
    const secondResponse = await fetch(
      `http://127.0.0.1:${backendPort}/api/analysis-history?limit=2&offset=2`,
      { headers: authHeaders(userId) }
    );

    assert.equal(secondResponse.status, 200);

    const secondBody = await secondResponse.json();

    assert.equal(secondBody.pagination.total, 3);
    assert.equal(secondBody.runs.length, 1);
    assert.equal(
      secondBody.runs[0].alerts[0].message,
      'First temperature anomaly'
    );

    // Verify dataset filtering.
    const datasetResponse = await fetch(
      `http://127.0.0.1:${backendPort}/api/analysis-history?datasetId=${datasetOne}`,
      { headers: authHeaders(userId) }
    );

    assert.equal(datasetResponse.status, 200);

    const datasetBody = await datasetResponse.json();

    assert.equal(datasetBody.pagination.total, 2);
    assert.equal(datasetBody.runs.length, 2);

    for (const run of datasetBody.runs) {
      assert.equal(run.dataset_id, datasetOne);
    }
  } finally {
    try {
      for (const id of [userId, otherUserId].filter(Boolean)) {
        await db.query(
          'DELETE FROM analytics_alerts WHERE user_id = $1',
          [id]
        );

        await db.query(
          'DELETE FROM analysis_runs WHERE user_id = $1',
          [id]
        );
      }

      if (datasetIds.length > 0) {
        await db.query(
          'DELETE FROM datasets WHERE id = ANY($1::integer[])',
          [datasetIds]
        );
      }

      for (const id of [userId, otherUserId].filter(Boolean)) {
        await db.query(
          'DELETE FROM auth_users WHERE id = $1',
          [id]
        );
      }
    } finally {
      await close(backendServer);
    }
  }
});

test('POST /api/analyse returns an actionable unavailable error when AIntl cannot be reached', async () => {
  const backendServer = http.createServer(app);
  const backendPort = await listen(backendServer);
  const originalUrl = process.env.ANALYTICS_SERVICE_URL;
  process.env.ANALYTICS_SERVICE_URL = 'http://127.0.0.1:1';

  try {
    const response = await fetch(`http://127.0.0.1:${backendPort}/api/analyse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        data: [
          { timestamp: '2026-08-27T00:00:00.000Z', temperature: 24.2, humidity: 50.5 },
          { timestamp: '2026-08-27T00:01:00.000Z', temperature: 24.4, humidity: 51.0 },
        ],
        model: { metric: 'temperature' },
        correlation: { streams: ['temperature', 'humidity'] },
      }),
    });

    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: 'Analytics service is unavailable',
      code: 'ANALYTICS_UNAVAILABLE',
    });
  } finally {
    if (originalUrl === undefined) delete process.env.ANALYTICS_SERVICE_URL;
    else process.env.ANALYTICS_SERVICE_URL = originalUrl;
    await close(backendServer);
  }
});
