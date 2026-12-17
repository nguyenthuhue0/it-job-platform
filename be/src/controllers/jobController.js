const Job = require('../models/Job');
const Recruiter = require('../models/Recruiter');
const { getPaginationParams, buildPaginationResponse } = require('../utils/pagination');
const { sendQuotaError } = require('../middleware/subscription');
const { consumeQuota, releaseQuota } = require('../utils/planFeatures');
const { syncJobToAI } = require('../utils/aiSync');

// @desc    Get all jobs
// @route   GET /api/v1/jobs
// @access  Public
const escapeRegex = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

// the same city is written in several ways in the data
const CITY_ALIASES = [
  ['hồ chí minh', 'ho chi minh', 'tp.hcm', 'tp. hcm', 'tphcm', 'hcm', 'sài gòn'],
  ['hà nội', 'ha noi', 'hanoi'],
  ['đà nẵng', 'da nang', 'danang'],
  ['cần thơ', 'can tho'],
  ['hải phòng', 'hai phong'],
  ['bình dương', 'binh duong']
];
const cityRegex = (city) => {
  const v = String(city).trim().toLowerCase();
  return new RegExp((CITY_ALIASES.find((names) => names.includes(v)) || [v]).map(escapeRegex).join('|'), 'i');
};

const JOB_SORTS = {
  '-created_at': { created_at: -1 },
  created_at: { created_at: 1 },
  '-salary_max': { salary_max: -1, created_at: -1 },
  salary_min: { salary_min: 1, created_at: -1 },
  '-views_count': { views_count: -1, created_at: -1 },
  featured: { is_featured: -1, created_at: -1 }
};

const buildJobQuery = async (q) => {
  const and = [{ is_active: true, status: 'approved' }];

  if (q.search && String(q.search).trim()) {
    const rx = new RegExp(escapeRegex(String(q.search).trim().slice(0, 100)), 'i');
    const companies = await Recruiter.find({ company_name: rx }).distinct('_id');
    and.push({
      $or: [{ title: rx }, { description: rx }, { company_name: rx }, { seniority_level: rx },
        { 'skills_required.skill_name': rx }, { recruiter_id: { $in: companies } }]
    });
  }
  if (q.category) {
    const ids = list(q.category).filter((id) => /^[0-9a-f]{24}$/i.test(id));
    and.push({ categories: { $in: ids } });
  }
  if (q.company) and.push({ recruiter_id: /^[0-9a-f]{24}$/i.test(q.company) ? q.company : null });
  if (q.job_type) and.push({ job_type: { $in: list(q.job_type) } });
  if (q.work_location) and.push({ work_location: { $in: list(q.work_location) } });
  if (q.location) {
    and.push(/^remote$/i.test(q.location) ? { work_location: 'remote' } : { 'location.city': cityRegex(q.location) });
  }

  // salary: the job's range overlaps the requested one
  const min = parseInt(q.salary_min, 10);
  const max = parseInt(q.salary_max, 10);
  if (min > 0) and.push({ $or: [{ salary_max: { $gte: min } }, { salary_max: null, salary_min: { $gt: 0 } }] });
  if (max > 0) and.push({ $or: [{ salary_min: { $gt: 0, $lt: max } }, { salary_min: { $in: [null, 0] }, salary_max: { $gt: 0, $lte: max } }] });

  // experience: what I have is enough for the job
  const exp = parseInt(q.experience, 10);
  if (exp >= 0) and.push({ $or: [{ 'experience_required.min': { $lte: exp } }, { 'experience_required.min': null }] });

  if (q.featured === 'true') and.push({ is_featured: true });
  return { $and: and };
};

exports.getJobs = async (req, res, next) => {
  try {
    const { page, limit, skip } = getPaginationParams(req);
    const query = await buildJobQuery(req.query);

    const [jobs, total] = await Promise.all([
      Job.find(query)
        .populate('categories', 'name category_name')
        .populate('recruiter_id', 'company_name logo_url company_logo_url industry')
        .select('-applications -interviews')
        .sort({ ...(JOB_SORTS[req.query.sort] || JOB_SORTS['-created_at']), _id: -1 })
        .skip(skip)
        .limit(limit),
      Job.countDocuments(query)
    ]);

    res.status(200).json(buildPaginationResponse(jobs, total, page, limit));
  } catch (error) {
    next(error);
  }
};

// @desc    Get single job
// @route   GET /api/v1/jobs/:id
// @access  Public
exports.getJob = async (req, res, next) => {
  try {
    const job = await Job.findById(req.params.id)
      .populate('categories', 'name')
      .populate({
        path: 'recruiter_id',
        select: 'company_name company_description logo_url company_logo_url industry website company_size',
        populate: {
          path: 'user_id',
          select: '_id first_name last_name email phone avatar_url'
        }
      })
      .populate({
        path: 'applications',
        select: 'candidate_id application_status created_at',
        populate: {
          path: 'candidate_id',
          select: 'bio experience_years',
          populate: {
            path: 'user_id',
            select: 'first_name last_name email phone avatar_url'
          }
        }
      });

    if (!job) {
      return res.status(404).json({
        success: false,
        message: 'Job not found'
      });
    }

    // Only show applications to job owner or admin
    if (req.user && (req.user.role === 'admin' ||
      (req.user.role === 'recruiter' && job.recruiter_id?.user_id?._id?.toString() === req.user.id))) {
      // Keep applications
    } else {
      // Hide applications from public view
      job.applications = undefined;
    }

    // Increment view count
    await Job.findByIdAndUpdate(req.params.id, { $inc: { views_count: 1 } });

    res.status(200).json({
      success: true,
      data: job
    });
  } catch (error) {
    next(error);
  }
};

// Fields only the system / an admin may set
const PROTECTED_FIELDS = ['_id', 'recruiter_id', 'status', 'admin_notes', 'reviewed_by', 'reviewed_at', 'views_count',
  'applications_count', 'is_hot', 'is_urgent', 'created_at', 'updated_at'];
const recruiterFields = (body = {}) => Object.fromEntries(Object.entries(body).filter(([k]) => !PROTECTED_FIELDS.includes(k)));

// @desc    Create job
// @route   POST /api/v1/jobs
// @access  Private/Recruiter
exports.createJob = async (req, res, next) => {
  try {
    // Add recruiter ID from authenticated user
    const recruiter = await Recruiter.findOne({ user_id: req.user.id });

    if (!recruiter) {
      return res.status(400).json({
        success: false,
        message: 'User is not a recruiter'
      });
    }

    const payload = { ...recruiterFields(req.body), recruiter_id: recruiter._id, status: 'pending' };

    // Spend the quota first (atomic), give it back only if the job could not be saved
    const post = await consumeQuota(recruiter._id, 'job_posts_limit');
    if (!post.ok) return sendQuotaError(res, 'job_posts_limit', post);

    let job;
    let featured = null;
    try {
      if (payload.is_featured === true) {
        featured = await consumeQuota(recruiter._id, 'featured_jobs');
        if (!featured.ok) {
          await releaseQuota(post, 'job_posts_limit');
          return await sendQuotaError(res, 'featured_jobs', featured);
        }
      }
      job = await Job.create(payload);
    } catch (e) {
      await releaseQuota(post, 'job_posts_limit');
      if (featured?.ok) await releaseQuota(featured, 'featured_jobs');
      throw e;
    }

    // Populate the job with recruiter info
    await job.populate('categories', 'name');
    await job.populate('recruiter_id', 'company_name');

    res.status(201).json({
      success: true,
      data: job,
      subscriptionInfo: { planName: post.ent.plan.name, used: post.used, limit: post.limit, resets_at: post.ent.period_end }
    });

    // Start RAG Sync (async)
    syncJobToAI(job._id.toString());
  } catch (error) {
    next(error);
  }
};

// @desc    Update job
// @route   PUT /api/v1/jobs/:id
// @access  Private/Recruiter
exports.updateJob = async (req, res, next) => {
  try {
    let job = await Job.findById(req.params.id);

    if (!job) {
      return res.status(404).json({
        success: false,
        message: 'Job not found'
      });
    }

    // Get recruiter
    const recruiter = await Recruiter.findOne({ user_id: req.user.id });

    // Make sure user is job owner
    if (req.user.role !== 'admin' && job.recruiter_id.toString() !== recruiter?._id.toString()) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to update this job'
      });
    }

    const changes = req.user.role === 'admin' ? req.body : recruiterFields(req.body);

    // Turning "featured" on spends one featured slot
    let featured = null;
    if (req.user.role !== 'admin' && !job.is_featured && changes.is_featured === true) {
      featured = await consumeQuota(recruiter._id, 'featured_jobs');
      if (!featured.ok) return sendQuotaError(res, 'featured_jobs', featured);
    }

    try {
      job = await Job.findByIdAndUpdate(req.params.id, changes, {
        new: true,
        runValidators: true
      })
        .populate('categories', 'name')
        .populate('recruiter_id', 'company_name');
    } catch (e) {
      if (featured) await releaseQuota(featured, 'featured_jobs');
      throw e;
    }

    res.status(200).json({
      success: true,
      data: job
    });

    // Start RAG Sync (async)
    syncJobToAI(job._id.toString());
  } catch (error) {
    next(error);
  }
};

// @desc    Delete job
// @route   DELETE /api/v1/jobs/:id
// @access  Private/Recruiter
exports.deleteJob = async (req, res, next) => {
  try {
    const job = await Job.findById(req.params.id);

    if (!job) {
      return res.status(404).json({
        success: false,
        message: 'Job not found'
      });
    }

    // Get recruiter
    const recruiter = await Recruiter.findOne({ user_id: req.user.id });

    // Make sure user is job owner
    if (req.user.role !== 'admin' && job.recruiter_id.toString() !== recruiter?._id.toString()) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to delete this job'
      });
    }

    await job.deleteOne();

    res.status(200).json({
      success: true,
      data: {}
    });

    // Start RAG Sync (async - will handle deletion in RAG because job ID is missing in DB)
    syncJobToAI(job._id.toString());
  } catch (error) {
    next(error);
  }
};
