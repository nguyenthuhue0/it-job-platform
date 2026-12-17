const mongoose = require('mongoose');
const { seatsDirty } = require('../utils/seatsDirty');

const recruiterSubscriptionSchema = new mongoose.Schema({
  recruiter_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Recruiter',
    required: true
  },
  service_plan_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ServicePlan',
    required: true
  },
  payment_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Payment'
  },
  start_date: {
    type: Date,
    required: [true, 'Please add start date'],
    default: Date.now
  },
  end_date: {
    type: Date,
    required: [true, 'Please add end date']
  },
  subscription_status: {
    type: String,
    enum: ['pending', 'active', 'expired', 'cancelled'],
    default: 'pending'
  },
  payment_status: {
    type: String,
    enum: ['pending', 'paid', 'failed', 'refunded'],
    default: 'pending'
  },
  price: {
    type: Number,
    min: [0, 'Price cannot be negative']
  },
  // Snapshot taken when the order is created: later edits of the plan never change what was already bought
  plan_name: { type: String, trim: true },
  plan_type: { type: String },
  features: { type: mongoose.Schema.Types.Mixed },
  duration_days: { type: Number, min: 1 },
  // new: first purchase/upgrade; renew: same plan bought again while still active (days are added, quota cycle continues)
  kind: { type: String, enum: ['new', 'renew'], default: 'new' },
  replaced_subscription_id: { type: mongoose.Schema.Types.ObjectId, ref: 'RecruiterSubscription', default: null },
  // Quota cycles are 30 days counted from quota_anchor; renewals inherit scope + anchor from the plan they extend
  quota_scope: { type: String },
  quota_anchor: { type: Date },
  activated_at: { type: Date },
  cancelled_at: { type: Date },
  cancellation_reason: { type: String, maxlength: 500 },
  // legacy counters (current usage lives in the PlanUsage ledger)
  features_used: {
    job_posts_used: {
      type: Number,
      default: 0
    },
    featured_jobs_used: {
      type: Number,
      default: 0
    },
    cv_downloads_used: {
      type: Number,
      default: 0
    }
  }
}, {
  timestamps: { 
    createdAt: 'created_at', 
    updatedAt: 'updated_at' 
  }
});

// Index for subscription queries
recruiterSubscriptionSchema.index({ recruiter_id: 1, end_date: -1 });
recruiterSubscriptionSchema.index({ subscription_status: 1 });
recruiterSubscriptionSchema.index({ service_plan_id: 1 });

// plans give banner places: any change may free or take a seat
for (const op of ['save', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
  recruiterSubscriptionSchema.post(op, () => seatsDirty.mark());
}

module.exports = mongoose.model('RecruiterSubscription', recruiterSubscriptionSchema);
