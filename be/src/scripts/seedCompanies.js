/**
 * Demo data: 5 companies (the 3 existing ones + NovaMind AI Lab + GreenBasket Commerce) with full profiles,
 * logos, cover images, home-page banners, and the 50 jobs split between them according to each company's
 * ACTIVE service plan.
 *
 *   node src/scripts/seedCompanies.js           # dry run: prints the plan, writes nothing
 *   node src/scripts/seedCompanies.js --apply   # back up, then write
 *
 * Rules that keep the data consistent with the plans (utils/planFeatures.js):
 *   - a company never holds more jobs than its plan's "job_posts_limit"; featured jobs <= "featured_jobs";
 *   - only plans with a "banner_top" place get a home-page banner (the free plan gets none);
 *   - jobs that already have applications stay with their company (candidates applied to that company);
 *   - jobs given to the new companies are dated inside their current quota period, so the plan page shows
 *     the quota really used (e.g. 6/8 posts) and there is still room to demo posting a job.
 * Images are in src/seeders/assets/companies and are stored in MongoDB (GridFS) like every upload.
 * Home-page banners are NOT created here: recruiters make them from their plan page ("Quảng bá trên trang chủ");
 * ready-made banner pictures for the demo companies are in the same assets folder.
 * Safe to run again: existing accounts, images, subscriptions and moved jobs are reused, not duplicated.
 * Backup of every touched collection: be/backups/companies-<date>.json
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const mongoose = require('mongoose');

require('../models');
const User = require('../models/User');
const Recruiter = require('../models/Recruiter');
const Job = require('../models/Job');
const Application = require('../models/Application');
const ServicePlan = require('../models/ServicePlan');
const RecruiterSubscription = require('../models/RecruiterSubscription');
const Payment = require('../models/Payment');
const RecruiterBanner = require('../models/RecruiterBanner');
const FileUpload = require('../models/FileUpload');
const fileStorage = require('../utils/fileStorage');
const { getEntitlement, isUnlimited } = require('../utils/planFeatures');

const APPLY = process.argv.includes('--apply');
const ASSETS = path.join(__dirname, '..', 'seeders', 'assets', 'companies');
const BACKUP_DIR = path.join(__dirname, '..', '..', 'backups');
const DAY = 86400000;

// ---------------------------------------------------------------------------
// The five companies
// ---------------------------------------------------------------------------
const COMPANIES = [
  {
    key: 'innovatecore',
    company_name: 'InnovateCore Corporation',
    images: { logo: 'innovatecore-logo.png', cover: 'innovatecore-cover.png' },
    profile: {
      company_description:
        'InnovateCore là công ty công nghệ cung cấp nền tảng AI và điện toán đám mây cho ngân hàng, bán lẻ và logistics tại Việt Nam. ' +
        'Hơn 300 kỹ sư của chúng tôi xây dựng các sản phẩm phân tích dữ liệu, trợ lý ảo và hạ tầng cloud phục vụ hàng triệu người dùng mỗi ngày.',
      company_size: '100-500',
      industry: 'Trí tuệ nhân tạo & Điện toán đám mây',
      founded_year: 2015,
      company_address: '456 Lê Lợi, Quận 3, TP.HCM',
      company_locations: [
        { city: 'TP.HCM', address: '456 Lê Lợi, Quận 3', is_headquarters: true },
        { city: 'Hà Nội', address: 'Phạm Hùng, Nam Từ Liêm', is_headquarters: false },
      ],
      mission: 'Đưa trí tuệ nhân tạo và điện toán đám mây vào vận hành hằng ngày của doanh nghiệp Việt.',
      vision: 'Trở thành nền tảng AI & Cloud được doanh nghiệp Đông Nam Á tin dùng hàng đầu.',
      company_culture: 'Làm việc theo Agile, đề cao chia sẻ kiến thức: tech talk hằng tuần, hackathon mỗi quý, mentor 1-1 cho thành viên mới.',
      benefits: ['Lương tháng 13 và thưởng hiệu suất 2 lần/năm', 'Bảo hiểm sức khỏe cao cấp cho bạn và người thân', 'Làm việc hybrid 2 ngày/tuần',
        'Ngân sách học tập và chứng chỉ cloud 20 triệu/năm', 'MacBook Pro và màn hình 4K', 'Du lịch công ty hằng năm'],
      skills: ['Python', 'Java', 'Node.js', 'Kubernetes', 'AWS', 'TensorFlow'],
      languages: ['Tiếng Việt', 'Tiếng Anh'],
      is_verified: true,
    },
  },
  {
    key: 'techviet',
    company_name: 'TechViet Solutions',
    images: {}, // keeps its current logo and cover
    profile: {
      company_description:
        'TechViet Solutions phát triển phần mềm web và mobile cho khách hàng tại Nhật Bản, Mỹ và châu Âu. ' +
        'Với hơn 12 năm kinh nghiệm và 250 kỹ sư, chúng tôi đồng hành cùng khách hàng từ ý tưởng tới vận hành sản phẩm.',
      company_size: '100-500',
      industry: 'Phát triển phần mềm',
      founded_year: 2012,
      company_address: '123 Nguyễn Huệ, Quận 1, TP.HCM',
      company_locations: [
        { city: 'TP.HCM', address: '123 Nguyễn Huệ, Quận 1', is_headquarters: true },
        { city: 'Đà Nẵng', address: 'Nguyễn Văn Linh, Hải Châu', is_headquarters: false },
      ],
      mission: 'Mang chất lượng kỹ thuật của kỹ sư Việt tới khách hàng toàn cầu.',
      vision: 'Là đối tác phát triển phần mềm tin cậy nhất của doanh nghiệp Nhật Bản và châu Âu tại Việt Nam.',
      company_culture: 'Minh bạch, đúng cam kết, chủ động. Mỗi dự án có code review và quy trình CI/CD chuẩn quốc tế.',
      benefits: ['Thưởng dự án và lương tháng 13', 'Cơ hội onsite Nhật Bản, châu Âu', 'Học tiếng Nhật miễn phí tại công ty',
        'Khám sức khỏe định kỳ', 'Teambuilding hằng quý'],
      skills: ['ReactJS', 'Next.js', 'Node.js', 'Java Spring Boot', 'Golang', 'AWS'],
      languages: ['Tiếng Việt', 'Tiếng Anh', 'Tiếng Nhật'],
      is_verified: true,
    },
  },
  {
    key: 'digital-dreams',
    company_name: 'Digital Dreams Startup',
    images: {},
    profile: {
      company_description:
        'Digital Dreams là studio phát triển ứng dụng di động và nền tảng số. Các ứng dụng do chúng tôi xây dựng đã có hơn 5 triệu lượt tải ' +
        'trên App Store và Google Play, trong các lĩnh vực giáo dục, sức khỏe và giải trí.',
      company_size: '51-100',
      industry: 'Ứng dụng di động',
      founded_year: 2019,
      company_address: '789 Trần Hưng Đạo, Quận 5, TP.HCM',
      company_locations: [{ city: 'TP.HCM', address: '789 Trần Hưng Đạo, Quận 5', is_headquarters: true }],
      mission: 'Tạo ra những ứng dụng giúp cuộc sống của người dùng dễ dàng và vui hơn mỗi ngày.',
      vision: 'Trở thành studio sản phẩm di động hàng đầu Việt Nam.',
      company_culture: 'Tinh thần startup: nhanh, thử nghiệm và học từ người dùng. Mỗi thành viên đều được đề xuất và tự làm tính năng.',
      benefits: ['Thưởng theo doanh thu sản phẩm', 'Thời gian làm việc linh hoạt', 'Thiết bị test iPhone và Android mới nhất',
        'Trợ cấp ăn trưa', 'Hỗ trợ khóa học và hội thảo công nghệ'],
      skills: ['Flutter', 'React Native', 'Swift', 'Kotlin', 'Next.js', 'Firebase'],
      languages: ['Tiếng Việt', 'Tiếng Anh'],
      is_verified: true,
    },
  },
  {
    key: 'novamind',
    company_name: 'NovaMind AI Lab',
    isNew: true,
    plan: 'Startup', // "Quảng bá trên trang chủ": logo only, no home-page banner
    images: { logo: 'novamind-logo.png', cover: 'novamind-cover.png' },
    user: { email: 'novamind.hr@example.com', first_name: 'Minh Anh', last_name: 'Lê', phone: '+84901234590' },
    location: { address: 'Tầng 6, 38 Bạch Đằng, Hải Châu', city: 'Đà Nẵng', country: 'Vietnam' },
    profile: {
      company_description:
        'NovaMind AI Lab là startup trí tuệ nhân tạo tại Đà Nẵng, phát triển các giải pháp xử lý ngôn ngữ tiếng Việt, thị giác máy tính ' +
        'và phân tích dữ liệu cho doanh nghiệp vừa và nhỏ.',
      company_size: '11-50',
      industry: 'Trí tuệ nhân tạo',
      founded_year: 2022,
      website: 'https://novamind.example.com',
      company_email: 'contact@example.com',
      company_phone: '+84901234590',
      company_address: 'Tầng 6, 38 Bạch Đằng, Hải Châu, Đà Nẵng',
      company_locations: [{ city: 'Đà Nẵng', address: 'Tầng 6, 38 Bạch Đằng, Hải Châu', is_headquarters: true }],
      mission: 'Giúp doanh nghiệp Việt ứng dụng AI dễ dàng, chi phí hợp lý.',
      vision: 'Trở thành phòng lab AI ứng dụng hàng đầu miền Trung.',
      company_culture: 'Nhỏ mà chất: đọc paper cùng nhau mỗi thứ Sáu, ai cũng được thử nghiệm ý tưởng mới trên dữ liệu thật.',
      benefits: ['Lương cạnh tranh và cổ phần cho thành viên chủ chốt', 'GPU riêng cho nghiên cứu', 'Làm việc hybrid',
        'Hỗ trợ tham dự hội thảo AI trong nước và quốc tế', 'Văn phòng view sông Hàn'],
      skills: ['Python', 'PyTorch', 'NLP', 'Computer Vision', 'SQL', 'Airflow'],
      languages: ['Tiếng Việt', 'Tiếng Anh'],
      contact_person_name: 'Lê Minh Anh',
      contact_email: 'novamind.hr@example.com',
      contact_phone: '+84901234590',
      position: 'Trưởng phòng nhân sự',
      is_verified: true,
    },
  },
  {
    key: 'greenbasket',
    company_name: 'GreenBasket Commerce',
    isNew: true,
    plan: null, // free tier: no subscription, no banner
    images: { logo: 'greenbasket-logo.png', cover: 'greenbasket-cover.png' },
    user: { email: 'greenbasket.hr@example.com', first_name: 'Quốc Bảo', last_name: 'Trần', phone: '+84901234591' },
    location: { address: 'Số 18 Trần Thái Tông, Cầu Giấy', city: 'Hà Nội', country: 'Vietnam' },
    profile: {
      company_description:
        'GreenBasket là nền tảng thương mại điện tử chuyên thực phẩm sạch, kết nối nông trại địa phương với các gia đình tại Hà Nội. ' +
        'Đơn hàng được giao trong ngày, nguồn gốc minh bạch tới từng sản phẩm.',
      company_size: '11-50',
      industry: 'Thương mại điện tử',
      founded_year: 2023,
      website: 'https://greenbasket.example.com',
      company_email: 'hello@example.com',
      company_phone: '+84901234591',
      company_address: 'Số 18 Trần Thái Tông, Cầu Giấy, Hà Nội',
      company_locations: [{ city: 'Hà Nội', address: 'Số 18 Trần Thái Tông, Cầu Giấy', is_headquarters: true }],
      mission: 'Mang thực phẩm sạch, rõ nguồn gốc tới mọi gia đình Việt.',
      vision: 'Trở thành chợ online thực phẩm sạch được tin dùng nhất miền Bắc.',
      company_culture: 'Thân thiện, chủ động, khách hàng là trung tâm.',
      benefits: ['Lương thỏa thuận theo năng lực', 'Giảm 30% khi mua hàng trên GreenBasket', 'Môi trường trẻ, cơ hội phát triển nhanh'],
      skills: ['PHP Laravel', 'MySQL', 'Vue.js'],
      languages: ['Tiếng Việt'],
      contact_person_name: 'Trần Quốc Bảo',
      contact_email: 'greenbasket.hr@example.com',
      contact_phone: '+84901234591',
      position: 'Founder',
      is_verified: false, // a new company on the free plan, not verified yet
    },
  },
];

// Jobs that change company (title, current company -> new company). Only jobs without applications.
const MOVES = [
  // NovaMind AI Lab (Startup plan: 8 posts per cycle, 1 featured) -> 6 AI / data jobs
  { title: 'Senior AI/Machine Learning Engineer', from: 'InnovateCore Corporation', to: 'novamind', featured: true },
  { title: 'AI/Machine Learning Engineer', from: 'Digital Dreams Startup', to: 'novamind' },
  { title: 'Thực tập sinh AI/Machine Learning Engineer', from: 'TechViet Solutions', to: 'novamind' },
  { title: 'Senior Data Engineer', from: 'InnovateCore Corporation', to: 'novamind' },
  { title: 'Data Analyst', from: 'Digital Dreams Startup', to: 'novamind' },
  { title: 'Junior Data Analyst', from: 'InnovateCore Corporation', to: 'novamind' },
  // GreenBasket Commerce (free plan: 3 posts per month, no featured job) -> 2 PHP jobs
  { title: 'PHP Laravel Developer', from: 'TechViet Solutions', to: 'greenbasket' },
  { title: 'Junior PHP Laravel Developer', from: 'Digital Dreams Startup', to: 'greenbasket' },
  // TechViet Solutions is on Premium (15 posts per cycle): 18 -> 13, its mobile / fullstack jobs go to the app studio
  { title: 'Mobile Developer (Flutter)', from: 'TechViet Solutions', to: 'digital-dreams' },
  { title: 'iOS Developer (Swift)', from: 'TechViet Solutions', to: 'digital-dreams' },
  { title: 'Next.js Fullstack Developer', from: 'TechViet Solutions', to: 'digital-dreams' },
];

// ---------------------------------------------------------------------------
const say = (...a) => console.log(...a);
const trace = (...a) => process.env.SEED_TRACE && console.log('   [trace]', ...a);
const PLAN_TYPE_TO_LEGACY = { basic: 'basic', premium: 'premium', enterprise: 'enterprise', free: 'basic' };

const backup = async (db) => {
  const recruiterUsers = await db.collection('users').find({ role: 'recruiter' }).toArray();
  const data = { created_at: new Date().toISOString(), database: db.databaseName, users_recruiters: recruiterUsers };
  for (const name of ['recruiters', 'jobs', 'recruitersubscriptions', 'payments', 'recruiterbanners', 'bannerseats', 'fileuploads', 'planusages']) {
    data[name] = await db.collection(name).find().toArray();
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const file = path.join(BACKUP_DIR, `companies-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, mongoose.mongo.BSON.EJSON.stringify(data, null, 1, { relaxed: false }));
  return file;
};

/** Store an asset image in MongoDB once (reused on later runs) and return its FileUpload record. */
const storeImage = async (userId, fileName, purpose, relatedType = null) => {
  trace('storeImage', fileName);
  const existing = await FileUpload.findOne({ user_id: userId, original_name: fileName, upload_purpose: purpose, storage_provider: 'mongodb' });
  if (existing && (await fileStorage.findByKey(existing.access_key))) return existing;
  const buffer = fs.readFileSync(path.join(ASSETS, fileName));
  trace('saveBuffer');
  const stored = await fileStorage.saveBuffer({ buffer, originalName: fileName, mimeType: 'image/png', userId, purpose, isPublic: true });
  return FileUpload.create({
    user_id: userId, file_name: stored.file_name, original_name: fileName, file_path: stored.file_url, file_url: stored.file_url,
    file_size: stored.size, file_type: 'image', mime_type: 'image/png', file_extension: '.png', upload_purpose: purpose,
    is_public: true, related_entity_type: relatedType, checksum: stored.checksum, storage_provider: 'mongodb',
    gridfs_id: stored.gridfs_id, access_key: stored.access_key,
  });
};

const main = async () => {
  if (!process.env.MONGO_URI) throw new Error('Missing MONGO_URI in .env');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000, monitorCommands: !!process.env.SEED_TRACE });
  if (process.env.SEED_TRACE) {
    const client = mongoose.connection.getClient();
    client.on('commandStarted', (e) => trace('>>', e.requestId, e.commandName, e.command[e.commandName]));
    client.on('commandSucceeded', (e) => trace('<<', e.requestId, e.commandName, `${e.duration}ms`));
    client.on('commandFailed', (e) => trace('!!', e.requestId, e.commandName, e.failure?.message));
  }
  const db = mongoose.connection.db;
  say(`${APPLY ? 'APPLY' : 'DRY RUN (nothing is written; add --apply)'} on database "${db.databaseName}"\n`);

  const missingAssets = COMPANIES.flatMap((c) => Object.values(c.images)).filter((f) => !fs.existsSync(path.join(ASSETS, f)));
  if (missingAssets.length) throw new Error(`missing images in ${ASSETS}: ${missingAssets.join(', ')}`);

  // ---- 1) plan: who owns what, checked against each company's plan -------------------------------------
  const byName = new Map((await Recruiter.find({ company_name: { $in: COMPANIES.map((c) => c.company_name) } })).map((r) => [r.company_name, r]));
  const plans = new Map((await ServicePlan.find()).map((p) => [p.name, p]));
  const keyOfName = Object.fromEntries(COMPANIES.map((c) => [c.company_name, c.key]));
  const jobs = await Job.find({}).select('title recruiter_id is_featured status').lean();
  const appCount = new Map((await Application.aggregate([{ $group: { _id: '$job_id', n: { $sum: 1 } } }])).map((a) => [String(a._id), a.n]));
  const nameOfRecruiter = new Map([...byName.values()].map((r) => [String(r._id), r.company_name]));
  const owner = new Map(jobs.map((j) => [String(j._id), keyOfName[nameOfRecruiter.get(String(j.recruiter_id))] || `other:${j.recruiter_id}`]));
  const featured = new Map(jobs.map((j) => [String(j._id), !!j.is_featured]));

  const moves = [];
  for (const m of MOVES) {
    const from = byName.get(m.from);
    const toCompany = COMPANIES.find((c) => c.key === m.to);
    const target = byName.get(toCompany.company_name);
    const job = jobs.find((j) => j.title === m.title && from && String(j.recruiter_id) === String(from._id))
      || jobs.find((j) => j.title === m.title && target && String(j.recruiter_id) === String(target._id));
    if (!job) throw new Error(`job not found: "${m.title}" at ${m.from}`);
    if (target && String(job.recruiter_id) === String(target._id)) continue; // moved by an earlier run
    if (appCount.get(String(job._id))) throw new Error(`"${m.title}" has applications: it must stay at ${m.from}`);
    moves.push({ ...m, job });
    owner.set(String(job._id), m.to);
    if (m.featured !== undefined || ['novamind', 'greenbasket'].includes(m.to)) featured.set(String(job._id), !!m.featured);
  }

  // limits of each company's active plan (new companies: the plan they will get)
  const limitsOf = new Map();
  for (const c of COMPANIES) {
    const r = byName.get(c.company_name);
    if (r) {
      const ent = await getEntitlement(r._id);
      limitsOf.set(c.key, { plan: ent.plan.name, ...ent.limits });
    } else {
      const p = c.plan ? plans.get(c.plan) : await ServicePlan.findOne({ is_active: true, price: 0 }).sort({ sort_order: 1 });
      limitsOf.set(c.key, { plan: p?.name || 'Miễn phí', ...(p?.features?.toObject ? p.features.toObject() : p?.features || {}) });
    }
  }

  say('Company                     Plan        Jobs (limit)   Featured (limit)   Home banner');
  const problems = [];
  for (const c of COMPANIES) {
    const lim = limitsOf.get(c.key);
    const mine = [...owner.entries()].filter(([, k]) => k === c.key).map(([id]) => id);
    const nFeatured = mine.filter((id) => featured.get(id)).length;
    const jobLimit = Number(lim.job_posts_limit || 0);
    const featLimit = Number(lim.featured_jobs || 0);
    const banner = Number(lim.banner_top || 0);
    if (!isUnlimited(jobLimit) && mine.length > jobLimit) problems.push(`${c.company_name}: ${mine.length} jobs > ${jobLimit}`);
    if (!isUnlimited(featLimit) && nFeatured > featLimit) problems.push(`${c.company_name}: ${nFeatured} featured > ${featLimit}`);
    if (c.images.banner && !banner) problems.push(`${c.company_name}: plan ${lim.plan} has no home banner`);
    const lab = (n, l) => `${n} (${isUnlimited(l) ? '∞' : l})`;
    say(`${c.company_name.padEnd(28)}${String(lim.plan).padEnd(12)}${lab(mine.length, jobLimit).padEnd(15)}${lab(nFeatured, featLimit).padEnd(19)}${banner ? `Top ${banner}` : 'không'}`);
  }
  say(`\nJobs changing company: ${moves.length}`);
  moves.forEach((m) => say(`  - ${m.title}: ${m.from} -> ${COMPANIES.find((c) => c.key === m.to).company_name}${m.featured ? ' (nổi bật)' : ''}`));
  if (problems.length) throw new Error(`data would not match the plans:\n  ${problems.join('\n  ')}`);
  if (!APPLY) {
    say('\nRun again with --apply to write.');
    return;
  }

  // ---- 2) write --------------------------------------------------------------------------------------
  say(`\nBackup: ${await backup(db)}`);
  const admin = await User.findOne({ role: 'admin' }).select('_id');
  const now = new Date();

  for (const c of COMPANIES) {
    trace('company', c.company_name);
    // account + company profile
    let recruiter = byName.get(c.company_name);
    if (!recruiter) {
      let user = await User.findOne({ email: c.user.email });
      if (!user) {
        user = await User.create({ ...c.user, password: 'recruiter123', role: 'recruiter', provider: 'local', account_status: 'approved' });
        say(`  + account ${c.user.email}`);
      }
      recruiter = await Recruiter.create({ user_id: user._id, company_name: c.company_name });
      byName.set(c.company_name, recruiter);
      say(`  + company ${c.company_name}`);
    }
    const userId = recruiter.user_id;
    const set = { ...c.profile };

    // service plan of the new companies
    if (c.isNew && c.plan && !(await getEntitlement(recruiter._id)).sub) {
      const plan = plans.get(c.plan);
      const start = new Date(now.getTime() - 4 * DAY);
      const end = new Date(start.getTime() + plan.duration_days * DAY);
      const features = plan.features?.toObject ? plan.features.toObject() : plan.features;
      const sub = await RecruiterSubscription.create({
        recruiter_id: recruiter._id, service_plan_id: plan._id, start_date: start, end_date: end, subscription_status: 'active',
        payment_status: 'paid', price: plan.price, plan_name: plan.name, plan_type: plan.plan_type, features,
        duration_days: plan.duration_days, kind: 'new', activated_at: start, quota_anchor: start,
      });
      const payment = await Payment.create({
        recruiter_id: recruiter._id, subscription_id: sub._id, amount: plan.price, payment_method: 'demo', payment_status: 'completed',
        gateway_response: { gateway: 'demo', transaction_ref: `SEED${Date.now()}`, response_code: '0', response_message: 'Dữ liệu demo' },
        processed_at: start,
      });
      await RecruiterSubscription.updateOne({ _id: sub._id }, { payment_id: payment._id });
      say(`  + ${c.company_name}: gói ${plan.name} đến ${end.toISOString().slice(0, 10)}`);
    }
    trace('entitlement');
    const ent = await getEntitlement(recruiter._id);
    set.subscription_plan = PLAN_TYPE_TO_LEGACY[ent.plan.plan_type] || 'basic';
    set.plan_expires_at = ent.sub ? ent.sub.end_date : null;

    // images
    trace('images');
    if (c.images.logo) {
      const logo = await storeImage(userId, c.images.logo, 'company_logo', 'User');
      set.logo_url = logo.file_url;
      await User.updateOne({ _id: userId }, { avatar_url: logo.file_url });
    }
    if (c.images.cover) set.cover_image_url = (await storeImage(userId, c.images.cover, 'company_cover', 'User')).file_url;
    trace('profile');
    await Recruiter.updateOne({ _id: recruiter._id }, { $set: set }, { runValidators: true });
    trace('banner');

    // home-page banner (published, as if approved by an admin)
    if (c.images.banner) {
      const img = await storeImage(userId, c.images.banner, 'banner', 'RecruiterBanner');
      await RecruiterBanner.updateOne(
        { recruiter_id: recruiter._id, position: 'home_hero' },
        {
          $set: {
            live: { title: c.banner_title, subtitle: '', button_text: '', image_url: img.file_url, image_file_id: img._id, job_id: null,
              link_url: `/companies/${recruiter._id}`, updated_at: now },
            draft: null, review_status: 'none', reject_reason: '', approved_by: admin?._id || null, approved_at: now, is_paused: false,
          },
        },
        { upsert: true, runValidators: true }
      );
    }
    say(`  ✓ ${c.company_name}: hồ sơ, ảnh${c.images.banner ? ', banner' : ''}`);
  }

  // jobs
  const ids = [];
  for (const m of moves) {
    const toCompany = COMPANIES.find((c) => c.key === m.to);
    const target = byName.get(toCompany.company_name);
    const set = { recruiter_id: target._id, company_name: toCompany.company_name };
    if (toCompany.location) set.location = toCompany.location;
    if (m.featured !== undefined || toCompany.isNew) set.is_featured = !!m.featured;
    if (toCompany.isNew) {
      // dated inside the company's current quota period, so the plan page shows the posts really used
      const ent = await getEntitlement(target._id);
      const at = new Date(Math.min(now.getTime() - 3600000, ent.period_start.getTime() + (ids.length % 3 + 1) * 6 * 3600000));
      Object.assign(set, { created_at: at, updated_at: now, status: 'approved', is_active: true });
      const deadline = await Job.findById(m.job._id).select('application_deadline').lean();
      if (!deadline?.application_deadline || deadline.application_deadline < new Date(now.getTime() + 14 * DAY)) {
        set.application_deadline = new Date(now.getTime() + 30 * DAY);
      }
    }
    await Job.collection.updateOne({ _id: m.job._id }, { $set: set }); // raw: keeps the chosen created_at
    ids.push(String(m.job._id));
  }
  say(`  ✓ ${ids.length} việc làm đã chuyển công ty`);

  // banner seats follow the subscriptions (NovaMind gets its Top 3 place)
  const { syncSeats } = require('../services/bannerSeats');
  await syncSeats();
  say('  ✓ suất banner / thương hiệu tiêu biểu đã cập nhật');

  // AI recommendations: re-index the moved jobs (company name, location changed)
  const ai = process.env.AI_SERVICE_URL || 'http://localhost:5001';
  let synced = 0;
  for (const id of ids) {
    try {
      await axios.post(`${ai}/api/ai/sync/job`, { job_id: id }, { timeout: 60000 });
      synced += 1;
    } catch {
      /* AI service not running: re-run later or run ai_service/scripts/sync_jobs_rag.py */
    }
  }
  say(synced === ids.length ? `  ✓ AI: ${synced} việc làm đã đồng bộ` : `  ! AI: đồng bộ ${synced}/${ids.length} việc làm (AI service chưa chạy?)`);
  say('\nDone.');
};

main()
  .catch((err) => {
    console.error(`\nStopped, nothing more was written: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
