const express = require('express');
const { protect, authorize } = require('../middleware/auth');
const RecruiterSubscription = require('../models/RecruiterSubscription');
const Recruiter = require('../models/Recruiter');

const router = express.Router();

router.use(protect); // All routes below require authentication

// @desc    Get recruiter's subscriptions
// @route   GET /api/subscriptions
// @access  Private/Recruiter
router.get('/', authorize('recruiter'), async (req, res, next) => {
  try {
    const recruiter = await Recruiter.findOne({ user_id: req.user.id });
    
    if (!recruiter) {
      return res.status(404).json({
        success: false,
        message: 'Recruiter profile not found'
      });
    }

    const subscriptions = await RecruiterSubscription.find({ 
      recruiter_id: recruiter._id 
    })
    .populate('service_plan_id')
    .sort({ created_at: -1 });
    
    res.status(200).json({
      success: true,
      count: subscriptions.length,
      data: subscriptions
    });
  } catch (error) {
    next(error);
  }
});

// @desc    Get current active subscription
// @route   GET /api/subscriptions/current
// @access  Private/Recruiter
router.get('/current', authorize('recruiter'), async (req, res, next) => {
  try {
    const recruiter = await Recruiter.findOne({ user_id: req.user.id });
    
    if (!recruiter) {
      return res.status(404).json({
        success: false,
        message: 'Recruiter profile not found'
      });
    }

    const currentSubscription = await RecruiterSubscription.findOne({ 
      recruiter_id: recruiter._id,
      subscription_status: 'active',
      end_date: { $gt: new Date() }
    })
    .populate('service_plan_id')
    .sort({ end_date: -1 });
    
    res.status(200).json({
      success: true,
      data: currentSubscription
    });
  } catch (error) {
    next(error);
  }
});

// Plans are only activated by the checkout + admin approval workflow (services/subscriptionCheckout.js).
// The free tier applies automatically to every recruiter without a paid plan.
router.post('/', authorize('recruiter'), (req, res) =>
  res.status(400).json({ success: false, code: 'USE_CHECKOUT', message: 'Gói Miễn phí được áp dụng sẵn. Gói trả phí cần thanh toán và được Admin duyệt.' }));

module.exports = router;
