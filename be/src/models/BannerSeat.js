const mongoose = require('mongoose');
const { PLACES, SLOTS } = require('../config/bannerSlots');

/**
 * A company whose plan includes a banner place. `want` = what the plan gives; place + seat = what it holds now
 * (null = waiting). While waiting for a better place after an upgrade, the old place is kept.
 */
const bannerSeatSchema = new mongoose.Schema(
  {
    recruiter_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Recruiter', required: true },
    subscription_id: { type: mongoose.Schema.Types.ObjectId, ref: 'RecruiterSubscription', required: true },
    position: { type: String, enum: Object.keys(SLOTS), required: true },
    want: { type: Number, enum: PLACES, required: true },
    queued_at: { type: Date, required: true }, // order of the waiting list
    place: { type: Number, enum: [...PLACES, null], default: null },
    seat: { type: Number, min: 1, default: null },
    held_at: { type: Date, default: null }
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

bannerSeatSchema.index({ recruiter_id: 1, position: 1 }, { unique: true });
// the database itself refuses a second company on the same seat
bannerSeatSchema.index({ position: 1, place: 1, seat: 1 }, { unique: true, partialFilterExpression: { seat: { $type: 'number' } } });

module.exports = mongoose.model('BannerSeat', bannerSeatSchema);
