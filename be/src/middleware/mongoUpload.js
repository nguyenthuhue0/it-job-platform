/**
 * Upload middleware that stores files in MongoDB (GridFS) instead of the server's disk.
 *
 *   router.post('/', mongoUpload.single('file'), handleMulterError, storeInMongo, controller)
 *
 * After storeInMongo, every uploaded file has `file.gridfs` ({ gridfs_id, access_key, file_url, ... })
 * and `file.path` / `file.filename` point at its MongoDB address, so controllers written for disk uploads
 * keep working.
 */
const multer = require('multer');
const { fileFilter, handleMulterError } = require('./upload');
const { saveBuffer } = require('../utils/fileStorage');

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB, same limit as before

const memoryStorage = multer.memoryStorage();

const mongoUpload = multer({
  storage: memoryStorage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
});

const mongoUploadMultiple = multer({
  storage: memoryStorage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE, files: 10 },
});

const truthy = (v) => v === true || v === 'true' || v === '1' || v === 1;

/** Write the uploaded file(s) held in memory into MongoDB. */
const storeInMongo = async (req, res, next) => {
  const files = [...(req.file ? [req.file] : []), ...(Array.isArray(req.files) ? req.files : [])];
  if (!files.length) return next();

  const purpose = req.query.upload_purpose || req.body.upload_purpose || req.uploadPurpose || 'general';
  const isPublic = truthy(req.body.is_public) || req.uploadIsPublic === true;
  try {
    for (const file of files) {
      const stored = await saveBuffer({
        buffer: file.buffer,
        originalName: file.originalname,
        mimeType: file.mimetype,
        userId: req.user?.id,
        purpose,
        isPublic,
      });
      file.gridfs = stored;
      file.originalname = stored.original_name;
      file.filename = stored.file_name;
      file.path = stored.file_url;
      file.buffer = undefined; // stored: free the memory
    }
    return next();
  } catch (error) {
    console.error('MongoDB file storage error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode === 503 ? error.message : 'Lỗi khi lưu file vào cơ sở dữ liệu. Vui lòng thử lại.',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined,
    });
  }
};

module.exports = {
  mongoUpload,
  mongoUploadMultiple,
  storeInMongo,
  handleMulterError,
  MAX_FILE_SIZE,
};
