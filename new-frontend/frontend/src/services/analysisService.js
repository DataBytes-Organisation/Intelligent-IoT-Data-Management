import { authenticatedFetch } from './authClient';

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api';

export const runAnalysis = async ({
  datasetId,
  selectedStreams,
}) => {
  if (!datasetId) {
    throw new Error('A dataset must be selected before running analysis.');
  }

  if (!Array.isArray(selectedStreams) || selectedStreams.length < 2) {
    throw new Error('Select at least two streams before running analysis.');
  }

  const payload = {
    datasetId: Number(datasetId),
    model: {
      metric: selectedStreams[0],
      detector: 'isolationforest',
      parameters: {},
    },
    correlation: {
      streams: selectedStreams,
      window_size: 20,
      step_size: 10,
      method: 'pearson',
    },
  };

  const response = await authenticatedFetch(`${API_BASE_URL}/analyse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  let result;

  try {
    result = await response.json();
  } catch {
    throw new Error(
      `Analysis request failed with HTTP ${response.status}.`
    );
  }

  if (!response.ok) {
    throw new Error(
      result?.error ||
      result?.message ||
      `Analysis request failed with HTTP ${response.status}.`
    );
  }

  return result;
};


export const getAnalysisHistory = async ({
  datasetId,
  limit = 20,
  offset = 0,
} = {}) => {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });

  if (datasetId) {
    params.set('datasetId', String(datasetId));
  }

  const response = await authenticatedFetch(
    `${API_BASE_URL}/analysis-history?${params.toString()}`
  );

  let result;

  try {
    result = await response.json();
  } catch {
    throw new Error(
      `Failed to retrieve analysis history (HTTP ${response.status}).`
    );
  }

  if (!response.ok) {
    throw new Error(
      result?.error ||
      `Failed to retrieve analysis history (HTTP ${response.status}).`
    );
  }

  return result;
};
