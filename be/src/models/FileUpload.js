const mongoose = require('mongoose');

const fileUploadSchema = new mongoose.Schema({
  user_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  file_name: {
    type: String,
    required: [true, 'Please add file name'],
    trim: true,
    maxlength: [255, 'File name cannot be more than 255 characters']
  },
  original_name: {
    type: String,
    required: [true, 'Please add original file name'],
    trim: true
  },
  file_path: {
    type: String,
    required: [true, 'Please add file path'],
    trim: true
  },
  file_size: {
    type: Number,
    required: [true, 'Please add file size'],
    min: [0, 'File size cannot be negative']
  },
  file_type: {
    type: String,
    required: [true, 'Please specify file type'],
    enum: ['image', 'document', 'video', 'audio', 'archive'],
  },
  mime_type: {
    type: String,
    required: [true, 'Please add mime type'],
    trim: true
  },
  file_extension: {
    type: String,
    required: [true, 'Please add file extension'],
    trim: true,
    lowercase: true
  },
  upload_purpose: {
    type: String,
    enum: ['cv', 'cover_letter', 'portfolio', 'company_logo', 'company_cover', 'profile_avatar', 'certificate',
      'report_evidence', 'banner', 'content_image', 'documents', 'general'],
    required: [true, 'Please specify upload purpose']
  },
  is_temporary: {
    type: Boolean,
    default: false
  },
  is_public: {
    type: Boolean,
    default: false
  },
  download_count: {
    type: Number,
    default: 0
  },
  expires_at: {
    type: Date,
    default: null
  },
  related_entity_type: {
    type: String,
    enum: ['User', 'Job', 'Application', 'Message', 'Report', 'RecruiterBanner'],
    default: null
  },
  related_entity_id: {
    type: mongoose.Schema.Types.ObjectId,
    default: null
  },
  checksum: {
    type: String,
    trim: true
  },
  storage_provider: {
    type: String,
    enum: ['mongodb', 'local', 'cloudinary', 'aws_s3', 'google_cloud', 'azure'],
    default: 'mongodb'
  },
  file_url: {
    type: String,
    trim: true
  },
  // storage_provider 'mongodb': the file's bytes live in GridFS (collections uploads.files / uploads.chunks)
  gridfs_id: {
    type: mongoose.Schema.Types.ObjectId,
    default: null
  },
  // random part of the file's address /uploads/db/<access_key>/<name>
  access_key: {
    type: String,
    default: null
  },
  // address the file had before it was moved into MongoDB (scripts/migrateFilesToMongo.js)
  legacy_url: {
    type: String,
    default: null
  },
  cloudinary_public_id: {
    type: String,
    trim: true,
    default: null
  }
}, {
  timestamps: {
    createdAt: 'created_at',
    updatedAt: 'updated_at'
  }
});

// Index for file queries
fileUploadSchema.index({ user_id: 1, created_at: -1 });
fileUploadSchema.index({ upload_purpose: 1 });
fileUploadSchema.index({ is_temporary: 1, expires_at: 1 });
fileUploadSchema.index({ related_entity_type: 1, related_entity_id: 1 });
fileUploadSchema.index({ file_url: 1 });

// TTL index for temporary files
fileUploadSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('FileUpload', fileUploadSchema);
