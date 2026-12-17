/**
 * File storage inside MongoDB (GridFS).
 *
 * Every uploaded file (avatar, company logo, banner, CV, report evidence...) is stored in the database
 * itself, in the GridFS bucket "uploads" (collections uploads.files + uploads.chunks). Nothing is kept on
 * the server's disk or on a third-party cloud, so a database backup contains every file.
 *
 * A file is served at   /uploads/db/<access_key>/<file-name>
 *   - access_key: 32 random hex characters, so a file's address cannot be guessed (like a Cloudinary URL);
 *   - the path starts with /uploads/, so the frontend helpers, the Vite proxy and the URL validators
 *     that already accept "/uploads/..." keep working unchanged.
 */
const crypto = require('crypto');
const path = require('path');
const mongoose = require('mongoose');
const slugify = require('slugify');

const BUCKET_NAME = 'uploads';
const URL_PREFIX = '/uploads/db';
const KEY_PATTERN = /^[a-f0-9]{32}$/;

let bucket = null;
let bucketDb = null;
let indexesReady = null;

const getBucket = () => {
  const db = mongoose.connection.db;
  if (!db || mongoose.connection.readyState !== 1) {
    const err = new Error('Chưa kết nối được cơ sở dữ liệu, vui lòng thử lại sau.');
    err.statusCode = 503;
    throw err;
  }
  if (!bucket || bucketDb !== db) {
    bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
    bucketDb = db;
    indexesReady = null;
  }
  return bucket;
};

const filesCollection = () => {
  getBucket();
  return mongoose.connection.db.collection(`${BUCKET_NAME}.files`);
};

/** Index used to find a file by its address; created once per connection. */
const ensureIndexes = () => {
  if (!indexesReady) {
    indexesReady = filesCollection()
      .createIndex({ 'metadata.access_key': 1 }, { unique: true, name: 'access_key_unique' })
      .catch((err) => {
        indexesReady = null;
        throw err;
      });
  }
  return indexesReady;
};

/**
 * Multer gives the original name in latin1 (busboy's default): "Nguyá»n" instead of "Nguyễn".
 * Decode it as UTF-8 when that gives a clean result.
 */
const fixFileName = (name) => {
  const raw = String(name || '');
  try {
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    return decoded.includes('�') ? raw : decoded;
  } catch {
    return raw;
  }
};

/** "Ảnh đại diện (1).PNG" -> "anh-dai-dien-1.png" */
const safeFileName = (originalName) => {
  const ext = path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const base = slugify(path.basename(originalName, path.extname(originalName)), { lower: true, strict: true, locale: 'vi' });
  return `${(base || 'file').slice(0, 80)}${ext}`;
};

const fileUrlFor = (accessKey, fileName) => `${URL_PREFIX}/${accessKey}/${fileName}`;

/**
 * Store a file in MongoDB.
 * @returns {Promise<{gridfs_id, access_key, file_url, file_name, original_name, size, checksum}>}
 */
const saveBuffer = async ({ buffer, originalName, mimeType, userId = null, purpose = 'general', isPublic = false, extra = {} }) => {
  if (!Buffer.isBuffer(buffer)) throw new Error('saveBuffer: buffer required');
  const bucketRef = getBucket();
  await ensureIndexes();

  const original = fixFileName(originalName) || 'file';
  const fileName = safeFileName(original);
  const accessKey = crypto.randomBytes(16).toString('hex');
  const checksum = crypto.createHash('md5').update(buffer).digest('hex');

  const upload = bucketRef.openUploadStream(fileName, {
    metadata: {
      access_key: accessKey,
      mime_type: mimeType || 'application/octet-stream',
      original_name: original,
      user_id: userId ? String(userId) : null,
      purpose,
      is_public: Boolean(isPublic),
      checksum,
      ...extra,
    },
  });
  await new Promise((resolve, reject) => {
    upload.once('finish', resolve);
    upload.once('error', reject);
    upload.end(buffer);
  });

  return {
    gridfs_id: upload.id,
    access_key: accessKey,
    file_url: fileUrlFor(accessKey, fileName),
    file_name: fileName,
    original_name: original,
    size: buffer.length,
    checksum,
  };
};

/** The GridFS file document for an address key, or null. */
const findByKey = async (accessKey) => {
  if (!KEY_PATTERN.test(String(accessKey || ''))) return null;
  return filesCollection().findOne({ 'metadata.access_key': accessKey });
};

/** "/uploads/db/<key>/<name>" (or a full URL ending like that) -> "<key>", else null. */
const keyFromUrl = (url) => {
  const m = String(url || '').match(/\/uploads\/db\/([a-f0-9]{32})(?:\/|$)/);
  return m ? m[1] : null;
};

const deleteById = async (gridfsId) => {
  if (!gridfsId) return;
  try {
    await getBucket().delete(new mongoose.Types.ObjectId(String(gridfsId)));
  } catch (err) {
    if (!/FileNotFound|File not found/i.test(err.message)) throw err;
  }
};

const openDownloadStream = (gridfsId, options) => getBucket().openDownloadStream(gridfsId, options);

module.exports = {
  BUCKET_NAME,
  URL_PREFIX,
  saveBuffer,
  findByKey,
  keyFromUrl,
  deleteById,
  openDownloadStream,
  ensureIndexes,
  fixFileName,
  safeFileName,
  fileUrlFor,
};
