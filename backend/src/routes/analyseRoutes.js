
const express = require('express');

const router = express.Router();

const {
  analyse,
  getAnalysisHistory,
} = require('../controllers/analyseController');

const authMiddleware = require('../middleware/authMiddleware');

// POST /api/analyse
router.post('/analyse', authMiddleware, analyse);

// GET /api/analysis-history
router.get('/analysis-history', authMiddleware, getAnalysisHistory);

module.exports = router;
