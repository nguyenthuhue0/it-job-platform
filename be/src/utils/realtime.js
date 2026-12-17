/**
 * Live updates without reloading the page.
 *
 * Every successful write (POST/PUT/PATCH/DELETE) broadcasts WHICH kind of data changed (a path without ids, never
 * the data itself). Open pages that show that data refetch it silently through their own authorized API calls.
 */
const { getIO } = require('./socket');

// high-frequency or private traffic no page needs to refetch for
const IGNORE = /^\/(auth|ai|upload|messages|users\/activit)|\/(view|click)$|\/(unread|read|read-all|mark)/;
const ID = /\/[0-9a-f]{24}(?=\/|$)/gi;

const broadcastChanges = (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const path = req.originalUrl.split('?')[0].replace(/^\/api\/[^/]+/, '').replace(ID, '');
  if (!IGNORE.test(path)) {
    res.on('finish', () => {
      if (res.statusCode < 400) getIO()?.emit('data_changed', { path });
    });
  }
  next();
};

/** Data changed outside a request (scheduled jobs). */
const emitChange = (path) => getIO()?.emit('data_changed', { path });

module.exports = { broadcastChanges, emitChange };
