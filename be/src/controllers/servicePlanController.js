const ServicePlan = require('../models/ServicePlan');
const { assertSingleFreePlan } = require('../utils/planRules');
const RecruiterSubscription = require('../models/RecruiterSubscription');

// @desc    Get all service plans for admin
// @route   GET /api/v1/service-plans
// @access  Private/Admin
exports.getServicePlans = async (req, res, next) => {
  try {
    const plans = await ServicePlan.find()
      .sort({ price: 1, sort_order: 1 });
    
    res.status(200).json({
      success: true,
      count: plans.length,
      data: plans
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get available service plans for public
// @route   GET /api/v1/service-plans/available
// @access  Public
exports.getAvailablePlans = async (req, res, next) => {
  try {
    const plans = await ServicePlan.find({ is_active: true })
      .sort({ price: 1, sort_order: 1 })
      .select('-created_at -updated_at');
    
    res.status(200).json({
      success: true,
      count: plans.length,
      data: plans
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single service plan
// @route   GET /api/v1/service-plans/:id
// @access  Public
exports.getServicePlan = async (req, res, next) => {
  try {
    const plan = await ServicePlan.findById(req.params.id);
    
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Service plan not found'
      });
    }
    
    res.status(200).json({
      success: true,
      data: plan
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create service plan
// @route   POST /api/v1/service-plans
// @access  Private/Admin
exports.createServicePlan = async (req, res, next) => {
  try {
    await assertSingleFreePlan(req.body);
    const plan = await ServicePlan.create(req.body);
    
    res.status(201).json({
      success: true,
      data: plan
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update service plan
// @route   PUT /api/v1/service-plans/:id
// @access  Private/Admin
exports.updateServicePlan = async (req, res, next) => {
  try {
    await assertSingleFreePlan(req.body, req.params.id);
    const plan = await ServicePlan.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );
    
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Service plan not found'
      });
    }
    
    res.status(200).json({
      success: true,
      data: plan
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete service plan
// @route   DELETE /api/v1/service-plans/:id
// @access  Private/Admin
exports.deleteServicePlan = async (req, res, next) => {
  try {
    const plan = await ServicePlan.findById(req.params.id);
    
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Service plan not found'
      });
    }
    
    // Check if any active subscriptions exist
    const activeSubscriptions = await RecruiterSubscription.find({
      service_plan_id: req.params.id,
      subscription_status: 'active'
    });
    
    if (activeSubscriptions.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete service plan with active subscriptions'
      });
    }
    
    await ServicePlan.findByIdAndDelete(req.params.id);
    
    res.status(200).json({
      success: true,
      message: 'Service plan deleted successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Legacy endpoint: purchases go through checkout + admin approval
// @route   POST /api/v1/service-plans/:id/subscribe
exports.subscribeToServicePlan = async (req, res) =>
  res.status(400).json({ success: false, code: 'USE_CHECKOUT', message: 'Hãy chọn gói và thanh toán qua MoMo hoặc chuyển khoản QR.' });
