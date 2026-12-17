const mongoose = require('mongoose');

/**
 * Quota ledger: how much of a plan a recruiter has consumed in ONE billing period.
 * Counters only go up (deleting/hiding a job never gives the post back); a new period starts a new document.
 * scope = 'free', or the id of the first subscription of a renewal chain.
 */
const planUsageSchema = new mongoose.Schema(
  {
    recruiter_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Recruiter', required: true },
    scope: { type: String, required: true },
    period_start: { type: Date, required: true },
    period_end: { type: Date, required: true },
    job_posts_used: { type: Number, default: 0, min: 0 },
    featured_jobs_used: { type: Number, default: 0, min: 0 },
    cv_downloads_used: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

planUsageSchema.index({ recruiter_id: 1, scope: 1, period_start: 1 }, { unique: true });

module.exports = mongoose.model('PlanUsage', planUsageSchema);
