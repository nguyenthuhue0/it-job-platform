/**
 * In-app notifications (bell) for admins and individual users.
 * Notification.notification_type / priority / related_entity_type are enums; keep values inside them.
 */
const Notification = require('../models/Notification');
const User = require('../models/User');

const base = (n) => ({
  title: n.title,
  message: n.message,
  notification_type: n.type || 'system',
  priority: n.priority || 'medium',
  related_entity_type: n.related_entity_type,
  related_entity_id: n.related_entity_id,
  action_url: n.action_url,
  status: 'sent',
});

/** Notify one user. Never throws: a failed notification must not break a payment flow. */
const notifyUser = async (userId, n) => {
  try {
    if (!userId) return null;
    return await Notification.create({ ...base(n), user_id: userId });
  } catch (e) {
    console.error('notifyUser failed:', e.message);
    return null;
  }
};

/** Notify every admin account. */
const notifyAdmins = async (n) => {
  try {
    const admins = await User.find({ role: 'admin' }).select('_id').lean();
    if (!admins.length) return [];
    return await Notification.insertMany(admins.map((a) => ({ ...base(n), user_id: a._id })));
  } catch (e) {
    console.error('notifyAdmins failed:', e.message);
    return [];
  }
};

module.exports = { notifyUser, notifyAdmins };
