/**
 * Move every existing file (server disk "public/uploads/..." or Cloudinary) into MongoDB (GridFS),
 * and point every reference in the database at the new address.
 *
 *   node src/scripts/migrateFilesToMongo.js           # dry run: shows what would change, writes nothing
 *   node src/scripts/migrateFilesToMongo.js --apply   # do it
 *
 * - References are found in ALL collections (avatar_url, logo_url, cv_url, banner image_url, images inside
 *   article HTML...), so nothing has to be listed by hand.
 * - Safe to run again: a file already moved is reused, not copied twice.
 * - Original files are NOT deleted. Once the site works, public/uploads can be removed by hand.
 * - A reference whose file no longer exists is reported and left unchanged.
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const mongoose = require('mongoose');
const fileStorage = require('../utils/fileStorage');

const APPLY = process.argv.includes('--apply');
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');

// "/uploads/<folder>/<file>" not already in MongoDB ("/uploads/db/...") and Cloudinary addresses
const LEGACY_RE = /(\/uploads\/(?!db\/)[^\s"'<>()?#]+|https?:\/\/res\.cloudinary\.com\/[^\s"'<>()]+)/g;
const SKIP_COLLECTIONS = new Set(['fileuploads', `${fileStorage.BUCKET_NAME}.files`, `${fileStorage.BUCKET_NAME}.chunks`]);
const PUBLIC_PURPOSES = new Set(['profile_avatar', 'avatar', 'company_logo', 'company_cover', 'banner', 'content_image', 'content_images', 'images', 'portfolio']);
const MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv', '.json': 'application/json',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
};

const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !v._bsontype && !Buffer.isBuffer(v);

/** Call fn(string) for every string inside a document. */
const eachString = (value, fn) => {
  if (typeof value === 'string') fn(value);
  else if (Array.isArray(value)) value.forEach((v) => eachString(v, fn));
  else if (isPlainObject(value)) Object.values(value).forEach((v) => eachString(v, fn));
};

/** Copy of `value` with every legacy address replaced; `changed.hit` set when something changed. */
const replaceIn = (value, map, changed) => {
  if (typeof value === 'string') {
    const out = value.replace(LEGACY_RE, (m) => map.get(m) || m);
    if (out !== value) changed.hit = true;
    return out;
  }
  if (Array.isArray(value)) return value.map((v) => replaceIn(v, map, changed));
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = replaceIn(v, map, changed);
    return out;
  }
  return value;
};

/** Read the bytes of a legacy file, or null if it no longer exists. */
const readLegacy = async (legacy) => {
  if (legacy.startsWith('http')) {
    try {
      const res = await axios.get(legacy, { responseType: 'arraybuffer', timeout: 30000 });
      return { buffer: Buffer.from(res.data), mime: String(res.headers['content-type'] || '').split(';')[0] };
    } catch {
      return null;
    }
  }
  let rel;
  try {
    rel = decodeURIComponent(legacy);
  } catch {
    rel = legacy;
  }
  const full = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (!full.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return { buffer: fs.readFileSync(full), mime: null };
};

const main = async () => {
  if (!process.env.MONGO_URI) throw new Error('Missing MONGO_URI in .env');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN (nothing is written; add --apply to migrate)'} on database "${db.databaseName}"\n`);

  // 1) every legacy address: FileUpload records + references anywhere in the database
  const fileUploads = db.collection('fileuploads');
  const records = await fileUploads.find({ storage_provider: { $in: ['local', 'cloudinary'] } }).toArray();
  const legacy = new Map(); // address -> { record, refs: Set(collection.field) }
  const note = (addr, ref, record = null) => {
    const e = legacy.get(addr) || { record: null, refs: new Set() };
    if (record) e.record = record;
    if (ref) e.refs.add(ref);
    legacy.set(addr, e);
  };
  for (const r of records) {
    const addr = r.file_url || r.file_path;
    if (addr) note(addr.match(LEGACY_RE)?.[0] || addr, null, r);
  }
  const collections = (await db.listCollections().toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.') && !SKIP_COLLECTIONS.has(n));
  for (const name of collections) {
    for await (const doc of db.collection(name).find({})) {
      for (const [field, value] of Object.entries(doc)) {
        eachString(value, (s) => (s.match(LEGACY_RE) || []).forEach((addr) => note(addr, `${name}.${field}`)));
      }
    }
  }
  if (!legacy.size) {
    console.log('Nothing to migrate: every file is already in MongoDB.');
    return;
  }

  // 2) store each file in GridFS (or find the copy a previous run made)
  const gridfsFiles = db.collection(`${fileStorage.BUCKET_NAME}.files`);
  const map = new Map();
  const missing = [];
  let moved = 0;
  let reused = 0;
  let bytes = 0;
  for (const [addr, { record, refs }] of legacy) {
    const where = [...refs].join(', ') || 'fileuploads only';
    const already = await gridfsFiles.findOne({ 'metadata.legacy_url': addr });
    if (already) {
      map.set(addr, fileStorage.fileUrlFor(already.metadata.access_key, already.filename));
      reused += 1;
      continue;
    }
    const src = await readLegacy(addr);
    if (!src) {
      missing.push(`${addr}  (${where})`);
      continue;
    }
    bytes += src.buffer.length;
    const ext = path.extname(addr.split('?')[0]).toLowerCase();
    const folder = addr.startsWith('/uploads/') ? addr.split('/')[2] : 'general';
    const purpose = record?.upload_purpose || folder;
    console.log(`  ${APPLY ? 'move' : 'would move'}  ${addr}  (${(src.buffer.length / 1024).toFixed(0)} KB) <- ${where}`);
    if (!APPLY) {
      moved += 1;
      continue;
    }
    const stored = await fileStorage.saveBuffer({
      buffer: src.buffer,
      originalName: record?.original_name || path.basename(addr.split('?')[0]),
      mimeType: record?.mime_type || src.mime || MIME_BY_EXT[ext] || 'application/octet-stream',
      userId: record?.user_id || null,
      purpose,
      isPublic: record ? Boolean(record.is_public) || PUBLIC_PURPOSES.has(purpose) : PUBLIC_PURPOSES.has(purpose),
      extra: { legacy_url: addr },
    });
    map.set(addr, stored.file_url);
    moved += 1;
    if (record) {
      await fileUploads.updateOne({ _id: record._id }, {
        $set: {
          storage_provider: 'mongodb', file_url: stored.file_url, file_path: stored.file_url,
          gridfs_id: stored.gridfs_id, access_key: stored.access_key, legacy_url: addr, updated_at: new Date(),
        },
      });
    }
  }

  // 3) rewrite references
  let docsUpdated = 0;
  if (APPLY && map.size) {
    for (const name of collections) {
      for await (const doc of db.collection(name).find({})) {
        const set = {};
        for (const [field, value] of Object.entries(doc)) {
          if (field === '_id') continue;
          const changed = { hit: false };
          const next = replaceIn(value, map, changed);
          if (changed.hit) set[field] = next;
        }
        if (Object.keys(set).length) {
          await db.collection(name).updateOne({ _id: doc._id }, { $set: set });
          docsUpdated += 1;
        }
      }
    }
    // records that a previous run moved but whose fields still hold the old address
    for (const [addr, url] of map) {
      await fileUploads.updateMany({ $or: [{ file_url: addr }, { file_path: addr }] }, { $set: { file_url: url, file_path: url, storage_provider: 'mongodb', legacy_url: addr } });
    }
  }

  console.log('\nSummary');
  console.log(`  files ${APPLY ? 'moved into' : 'to move into'} MongoDB: ${moved} (${(bytes / 1024 / 1024).toFixed(1)} MB)`);
  if (reused) console.log(`  already moved by an earlier run:  ${reused}`);
  if (APPLY) console.log(`  documents updated:                ${docsUpdated}`);
  if (missing.length) {
    console.log(`  missing (file not found, references left unchanged): ${missing.length}`);
    missing.forEach((m) => console.log(`    - ${m}`));
  }
  if (!APPLY) console.log('\nRun again with --apply to migrate.');
  else console.log('\nDone. Original files were kept; delete public/uploads by hand once everything displays correctly.');
};

main()
  .catch((err) => {
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
