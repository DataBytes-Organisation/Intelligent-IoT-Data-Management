
const analyseService = require('../services/analyseService');
const analyticsAlertRepository = require('../repositories/analyticsAlertRepository');

/**
 * POST /api/analyse
 * Accepts an analysis payload and returns analysis results.
 */
const analyse = async (req, res) => {
  try {
    const result = await analyseService.runAnalysis(req.body, req.user.sub);
    return res.status(200).json(result);
  } catch (err) {
    console.error('Error analysing data:', err);
    return res.status(err.status || 500).json({
      error: err.message || 'Failed to analyse data',
      code: err.code || 'INTERNAL_ERROR',
      ...(err.details ? { details: err.details } : {}),
    });
  }
};

/**
 * GET /api/analysis-history
 * Retrieves the authenticated user's analysis history.
 */
const getAnalysisHistory = async (req, res) => {
  try {
    const limit = Math.min(
      Math.max(Number.parseInt(req.query.limit, 10) || 20, 1),
      100
    );

    const offset = Math.max(
      Number.parseInt(req.query.offset, 10) || 0,
      0
    );

    const datasetId = req.query.datasetId
      ? Number.parseInt(req.query.datasetId, 10)
      : null;

    if (
      datasetId !== null &&
      (!Number.isInteger(datasetId) || datasetId <= 0)
    ) {
      return res.status(400).json({
        error: 'Invalid datasetId',
        code: 'INVALID_DATASET_ID',
      });
    }

    const history = await analyticsAlertRepository.getAnalysisHistory({
      userId: req.user.sub,
      datasetId,
      limit,
      offset,
    });

    return res.status(200).json({
      runs: history.runs,
      pagination: {
        total: history.total,
        limit,
        offset,
      },
    });
  } catch (err) {
    console.error('Error retrieving analysis history:', err);
    return res.status(500).json({
      error: 'Failed to retrieve analysis history',
      code: 'ANALYSIS_HISTORY_ERROR',
    });
  }
};

module.exports = { analyse, getAnalysisHistory };
