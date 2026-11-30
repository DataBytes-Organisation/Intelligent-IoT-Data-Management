import { expect, test } from '@playwright/test';
import { authRoute, historyFixture } from './helpers/analysisHistoryFixtures.js';

const withAlerts = historyFixture('run_detail_with_alerts');
const notFound = historyFixture('error_run_not_found');
const runRoute = /\/api\/analysis\/runs\/[^/?]+$/;

const rows = Array.from({ length: 48 }, (_, index) => ({
  entry_id: index + 1,
  created_at: new Date(Date.UTC(2026, 10, 20, index)).toISOString(),
  field1: 15 + Math.sin(index / 4) * 5,
  field2: 60 + Math.cos(index / 4) * 10,
  field3: 1015 + Math.sin(index / 8),
  field4: 10,
}));

async function routeRun(page, run, { status = 200 } = {}) {
  await page.route(authRoute, (route) => route.fulfill({ json: { data: { accessToken: 'run-test-token' } } }));
  await page.route(runRoute, (route) => route.fulfill({ status, json: run }));
  await page.route(`**/api/datasets/${withAlerts.datasetId}`, (route) => route.fulfill({
    json: {
      name: withAlerts.datasetName,
      mappings: [
        { storageField: 'field1', sourceField: 'temperature', displayName: 'Temperature' },
        { storageField: 'field2', sourceField: 'humidity', displayName: 'Humidity' },
        { storageField: 'field3', sourceField: 'pressure', displayName: 'Pressure' },
        { storageField: 'field4', sourceField: 'wind_speed', displayName: 'Wind speed' },
      ],
    },
  }));
  await page.route(`**/api/datasets/${withAlerts.datasetId}/series`, (route) => route.fulfill({ json: rows }));
}

test('reopens a saved run in the dataset dashboard with its streams and result', async ({ page }) => {
  await routeRun(page, withAlerts);
  await page.goto(`/analysis-history/${withAlerts.id}`);
  await expect(page).toHaveURL(new RegExp(`/dashboard/${withAlerts.datasetId}\\?run=${withAlerts.id}$`));
  await expect(page.getByText(/Saved run from/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Select Streams \(3\)/ })).toBeVisible();
  await expect(page.getByText('3 issues', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to Analysis History' })).toHaveAttribute('href', '/analysis-history');
});

test('keeps the saved summary page for a run whose dataset was deleted', async ({ page }) => {
  await routeRun(page, { ...withAlerts, datasetDeleted: true });
  await page.goto(`/analysis-history/${withAlerts.id}`);
  await expect(page).toHaveURL(new RegExp(`/analysis-history/${withAlerts.id}$`));
  await expect(page.getByText(withAlerts.datasetName)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Analysis Summary' })).toBeVisible();
});

test('shows a clear message when the run is not available', async ({ page }) => {
  await routeRun(page, notFound, { status: 404 });
  await page.goto('/analysis-history/6f1c2a4e-8b0d-4c57-9f3e-2d8a7b1e5c90');
  await expect(page.getByRole('heading', { name: 'This run is no longer available' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});
