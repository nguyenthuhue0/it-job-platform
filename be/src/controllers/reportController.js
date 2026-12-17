const path = require('path');
const Report = require('../models/Report');
const FileUpload = require('../models/FileUpload');
const fileStorage = require('../utils/fileStorage');

// @desc    Get all reports
// @route   GET /api/v1/reports
// @access  Private/Admin
exports.getReports = async (req, res, next) => {
  try {
    let query = {};
    
    // Filter by status if provided
    if (req.query.status) {
      if (req.query.status === 'active') {
        query.status = { $in: ['pending', 'investigating'] };
      } else {
        query.status = req.query.status;
      }
    }
    
    // Filter by priority if provided
    if (req.query.priority) {
      query.priority = req.query.priority;
    }
    
    const reports = await Report.find(query)
      .sort('-created_at')
      .populate('reported_entity_id');
    
    res.status(200).json({
      success: true,
      count: reports.length,
      data: reports
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get user's reports
// @route   GET /api/v1/reports/my-reports
// @access  Private
exports.getMyReports = async (req, res, next) => {
  try {
    const reports = await Report.find({ reporter_id: req.user.id })
      .sort('-created_at');
    
    res.status(200).json({
      success: true,
      count: reports.length,
      data: reports
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single report
// @route   GET /api/v1/reports/:id
// @access  Private/Admin
exports.getReport = async (req, res, next) => {
  try {
    const report = await Report.findById(req.params.id);
    
    if (!report) {
      return res.status(404).json({
        success: false,
        message: 'Report not found'
      });
    }
    
    // Make sure user is admin or report owner
    if (req.user.role !== 'admin' && report.reporter_id.toString() !== req.user.id) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to access this report'
      });
    }
    
    res.status(200).json({
      success: true,
      data: report
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create report
// @route   POST /api/v1/reports
// @access  Private
exports.createReport = async (req, res, next) => {
  try {
    req.body.reporter_id = req.user.id;
    
    // Evidence files were stored in MongoDB (GridFS) by the upload middleware
    const stored = (req.files || []).filter((file) => file.gridfs);
    if (stored.length > 0) {
      req.body.evidence_files = stored.map((file) => {
        let fileType = 'other';
        if (file.mimetype.startsWith('image/')) fileType = 'image';
        else if (file.mimetype.includes('pdf') || file.mimetype.includes('document') || file.mimetype.includes('word')) fileType = 'document';
        return {
          file_name: file.gridfs.original_name,
          file_url: file.gridfs.file_url,
          file_type: fileType
        };
      });
    }

    let report;
    try {
      report = await Report.create(req.body);
    } catch (err) {
      // the report was not saved: its evidence must not stay in the database without an owner
      await Promise.all(stored.map((f) => fileStorage.deleteById(f.gridfs.gridfs_id).catch(() => {})));
      throw err;
    }

    // one FileUpload record per evidence file, so it is listed and can be cleaned up with the report
    if (stored.length > 0) {
      await FileUpload.insertMany(stored.map((file) => ({
        user_id: req.user.id,
        file_name: file.gridfs.file_name,
        original_name: file.gridfs.original_name,
        file_path: file.gridfs.file_url,
        file_url: file.gridfs.file_url,
        file_size: file.gridfs.size,
        file_type: file.mimetype.startsWith('image/') ? 'image' : 'document',
        mime_type: file.mimetype,
        file_extension: path.extname(file.gridfs.file_name).toLowerCase() || '.bin',
        upload_purpose: 'report_evidence',
        related_entity_type: 'Report',
        related_entity_id: report._id,
        checksum: file.gridfs.checksum,
        storage_provider: 'mongodb',
        gridfs_id: file.gridfs.gridfs_id,
        access_key: file.gridfs.access_key
      }))).catch((err) => console.error('Could not record report evidence files:', err.message));
    }

    res.status(201).json({
      success: true,
      data: report
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update report status
// @route   PUT /api/v1/reports/:id/status
// @access  Private/Admin
exports.updateReportStatus = async (req, res, next) => {
  try {
    const { status, admin_notes, resolution_action } = req.body;
    
    const updateData = {
      status,
      admin_notes
    };
    
    if (status === 'resolved') {
      updateData.resolved_at = new Date();
      updateData.resolved_by = req.user.id;
      if (resolution_action) {
        updateData.resolution_action = resolution_action;
      }
    }
    
    const report = await Report.findByIdAndUpdate(
      req.params.id,
      updateData,
      {
        new: true,
        runValidators: true
      }
    );
    
    if (!report) {
      return res.status(404).json({
        success: false,
        message: 'Report not found'
      });
    }
    
    res.status(200).json({
      success: true,
      data: report
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete report
// @route   DELETE /api/v1/reports/:id
// @access  Private/Admin
exports.deleteReport = async (req, res, next) => {
  try {
    const report = await Report.findById(req.params.id);
    
    if (!report) {
      return res.status(404).json({
        success: false,
        message: 'Report not found'
      });
    }
    
    await report.deleteOne();

    // its evidence files are stored in MongoDB: remove them too
    const evidence = await FileUpload.find({ related_entity_type: 'Report', related_entity_id: report._id, storage_provider: 'mongodb' });
    for (const file of evidence) {
      await fileStorage.deleteById(file.gridfs_id).catch((err) => console.error('Could not delete evidence file:', err.message));
    }
    if (evidence.length) await FileUpload.deleteMany({ _id: { $in: evidence.map((f) => f._id) } });

    res.status(200).json({
      success: true,
      data: {}
    });
  } catch (error) {
    next(error);
  }
};
