const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  user_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  title: {
    type: String,
    required: [true, 'Please add notification title'],
    trim: true,
    maxlength: [100, 'Title cannot be more than 100 characters']
  },
  message: {
    type: String,
    required: [true, 'Please add notification message'],
    maxlength: [500, 'Message cannot be more than 500 characters']
  },
  notification_type: {
    type: String,
    enum: ['application_update', 'interview_reminder', 'job_recommendation', 'candidate_recommendation', 'system_announcement', 'payment_reminder', 'system', 'feature', 'promotion', 'warning', 'urgent'],
    required: [true, 'Please specify notification type']
  },
  is_read: {
    type: Boolean,
    default: false
  },
  related_entity_type: {
    type: String,
    enum: ['Job', 'Application', 'Interview', 'AIJobRecommendation', 'AICandidateRecommendation', 'Payment', 'User'],
    default: null
  },
  related_entity_id: {
    type: mongoose.Schema.Types.ObjectId,
    default: null
  },
  action_url: {
    type: String,
    trim: true
  },
  priority: {
    type: String,
    enum: ['low', 'medium', 'high', 'urgent'],
    default: 'medium'
  },
  group_id: {
    type: String,
    trim: true,
    default: null
  },
  is_grouped: {
    type: Boolean,
    default: false
  },
  group_count: {
    type: Number,
    default: 1,
    min: [1, 'Group count must be at least 1']
  },
  read_at: {
    type: Date,
    default: null
  },
  expires_at: {
    type: Date,
    default: null
  },
  status: {
    type: String,
    enum: ['draft', 'scheduled', 'sent', 'failed'],
    default: 'draft'
  },
  target: {
    type: String,
    enum: ['all', 'candidates', 'recruiters', 'premium'],
    default: 'all'
  },
  scheduled_at: {
    type: Date,
    default: null
  },
  sent_at: {
    type: Date,
    default: null
  },
  recipient_count: {
    type: Number,
    default: 0
  }
}, {
  timestamps: { 
    createdAt: 'created_at', 
    updatedAt: 'updated_at' 
  }
});

// Index for notification queries
notificationSchema.index({ user_id: 1, created_at: -1 });
notificationSchema.index({ user_id: 1, is_read: 1 });
notificationSchema.index({ notification_type: 1 });
notificationSchema.index({ expires_at: 1 });

// Push new notifications to the user's open tabs (bell badge updates without a reload).
// user_id is the recipient; drafts/scheduled broadcasts are not pushed.
const push = (n) => {
  if (!n?.user_id || n.status === 'scheduled') return;
  const { sendSocketEventToUser } = require('../utils/socket'); // lazy: avoids a require cycle
  sendSocketEventToUser(String(n.user_id), 'notification', {
    _id: n._id, title: n.title, message: n.message, notification_type: n.notification_type,
    action_url: n.action_url, created_at: n.created_at, is_read: false,
  });
};
notificationSchema.pre('save', function (next) {
  this.$locals.wasNew = this.isNew;
  next();
});
notificationSchema.post('save', function (doc) {
  if (doc.$locals.wasNew) push(doc);
});
notificationSchema.post('insertMany', function (docs) {
  (Array.isArray(docs) ? docs : []).forEach(push);
});

module.exports = mongoose.model('Notification', notificationSchema);
