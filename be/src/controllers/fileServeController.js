/**
 * Serves files stored in MongoDB (GridFS):  GET /uploads/db/:key/:name
 *
 * - images and PDFs open in the browser, other documents download;
 * - Range requests (PDF viewers, seeking in media) are supported;
 * - responses are cached by the browser: a file at a given address never changes.
 */
const { findByKey, openDownloadStream } = require('../utils/fileStorage');

const INLINE_TYPES = /^(image\/|application\/pdf$|text\/plain$)/;

const contentDisposition = (type, name) => {
  const ascii = String(name || 'file').replace(/[^\w\s.-]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name || 'file')}`;
};

/** "bytes=0-1023" -> { start, end } (end inclusive), or null when absent/unsupported. */
const parseRange = (header, size) => {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start;
  let end;
  if (m[1] === '') {
    // suffix range: the last N bytes
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return { invalid: true };
  return { start, end };
};

/**
 * Stream a GridFS file to the client.
 * @param {object} options.download  force "Save as" instead of opening in the browser
 */
const sendStoredFile = async (req, res, file, { download = false } = {}) => {
  const meta = file.metadata || {};
  const type = meta.mime_type || 'application/octet-stream';
  const size = file.length;
  const etag = `"${file._id}"`;

  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', new Date(file.uploadDate).toUTCString());
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // the same address always holds the same bytes
  res.setHeader('Cache-Control', meta.is_public ? 'public, max-age=31536000, immutable' : 'private, max-age=86400');
  // an SVG can carry scripts: never let one run with this site's origin
  if (type === 'image/svg+xml') {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  }
  res.setHeader('Content-Type', type);
  const inline = !download && INLINE_TYPES.test(type);
  res.setHeader('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', meta.original_name || file.filename));

  if (req.headers['if-none-match'] === etag) return res.status(304).end();

  const range = parseRange(req.headers.range, size);
  if (range?.invalid) {
    res.setHeader('Content-Range', `bytes */${size}`);
    return res.status(416).end();
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  res.status(range ? 206 : 200);
  if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  res.setHeader('Content-Length', size === 0 ? 0 : end - start + 1);
  if (req.method === 'HEAD' || size === 0) return res.end();

  const stream = openDownloadStream(file._id, { start, end: end + 1 }); // GridFS end is exclusive
  stream.on('error', (err) => {
    console.error('GridFS read error:', err.message);
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Không đọc được file' });
    else res.destroy(err);
  });
  req.on('close', () => stream.destroy());
  return stream.pipe(res);
};

// @desc    Serve a file stored in MongoDB
// @route   GET /uploads/db/:key/:name
// @access  Public (the random key in the address is what protects private files, as with cloud storage)
const serveDbFile = async (req, res, next) => {
  try {
    const file = await findByKey(req.params.key);
    if (!file) return res.status(404).json({ success: false, message: 'Không tìm thấy file' });
    return await sendStoredFile(req, res, file, { download: req.query.download === '1' });
  } catch (error) {
    if (error.statusCode === 503) return res.status(503).json({ success: false, message: error.message });
    return next(error);
  }
};

module.exports = { serveDbFile, sendStoredFile, parseRange };
