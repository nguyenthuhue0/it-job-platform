const express = require('express');
const {
  getReports,
  getMyReports,
  getReport,
  createReport,
  updateReportStatus,
  deleteReport
} = require('../controllers/reportController');

const { mongoUploadMultiple, storeInMongo, handleMulterError } = require('../middleware/mongoUpload');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();

router.use(protect); // All routes below require authentication

// evidence files are stored in MongoDB (GridFS), like every other upload
const evidencePurpose = (req, res, next) => {
  req.uploadPurpose = 'report_evidence';
  next();
};

router
  .route('/')
  .get(authorize('admin'), getReports)
  .post(evidencePurpose, mongoUploadMultiple.array('evidence', 5), handleMulterError, storeInMongo, createReport);

router.get('/my-reports', getMyReports);

router
  .route('/:id')
  .get(getReport)
  .delete(authorize('admin'), deleteReport);

router.put('/:id/status', authorize('admin'), updateReportStatus);

module.exports = router;
