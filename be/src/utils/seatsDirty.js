/** Set when a subscription changes, so the banner seats are compared with the plans again (services/bannerSeats). */
let dirty = true;
let timer = null;
let onDirty = null;

const seatsDirty = {
  is: () => dirty,
  set: () => { dirty = true; },
  clear: () => { dirty = false; },
  /** waits a moment: an activation writes the new plan and closes the old one in two steps */
  mark: () => {
    dirty = true;
    if (!onDirty) return;
    clearTimeout(timer);
    timer = setTimeout(() => onDirty().catch((e) => console.error('syncSeats failed:', e.message)), 600);
    timer.unref();
  },
  listen: (fn) => { onDirty = fn; }
};

module.exports = { seatsDirty };
