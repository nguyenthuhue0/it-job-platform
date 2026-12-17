const mongoose = require('mongoose');
const { MAX_CAPACITY, PLACES, SLOTS } = require('../config/bannerSlots');

// How many companies may hold one place of one position at the same time
const bannerSlotSchema = new mongoose.Schema(
  {
    position: { type: String, enum: Object.keys(SLOTS), required: true },
    place: { type: Number, enum: PLACES, required: true },
    capacity: {
      type: Number,
      required: true,
      min: [0, 'Số suất không được âm'],
      max: [MAX_CAPACITY, `Số suất tối đa là ${MAX_CAPACITY}`],
      validate: [Number.isInteger, 'Số suất phải là số nguyên']
    },
    updated_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

bannerSlotSchema.index({ position: 1, place: 1 }, { unique: true });

module.exports = mongoose.model('BannerSlot', bannerSlotSchema);
