/**
 * Rearrange the service plans into the official ladder (config/planCatalog.js).
 *   node src/scripts/migratePlans.js           preview only
 *   node src/scripts/migratePlans.js --apply   back up to data/, then apply
 *
 * Nothing is deleted: plans outside the ladder (e.g. "Trial") are only deactivated. Subscriptions already bought
 * keep the features and the name they were bought with. Safe to run more than once.
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ServicePlan = require('../models/ServicePlan');
const RecruiterSubscription = require('../models/RecruiterSubscription');
const catalog = require('../config/planCatalog');

const apply = process.argv.includes('--apply');

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const plans = await ServicePlan.find().lean();
  const subs = await RecruiterSubscription.find().lean();
  if (apply) {
    const file = path.join(__dirname, '../../data', `plans-backup-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify({ plans, subs }, null, 2));
    console.log('Backup:', file);
  }

  // 1) snapshot what was bought BEFORE plans change
  for (const s of subs.filter((x) => !x.features)) {
    const plan = plans.find((p) => String(p._id) === String(s.service_plan_id));
    if (!plan) continue;
    console.log(`snapshot  ${plan.name} (${s.subscription_status})`);
    if (apply) {
      await RecruiterSubscription.updateOne(
        { _id: s._id },
        { $set: { plan_name: plan.name, plan_type: plan.plan_type, features: plan.features, duration_days: plan.duration_days } }
      );
    }
  }

  // 2) ladder
  const kept = [];
  for (const { legacy_name, ...data } of catalog) {
    const plan = plans.find((p) => p.name === data.name) || plans.find((p) => p.name === legacy_name);
    console.log(`${plan ? `update    ${plan.name} -> ` : 'create    '}${data.name} (${data.price}đ, thứ tự ${data.sort_order})`);
    if (plan) kept.push(String(plan._id));
    if (apply) {
      if (plan) await ServicePlan.updateOne({ _id: plan._id }, { $set: { ...data, is_active: true } });
      else kept.push(String((await ServicePlan.create(data))._id));
    }
  }

  // 3) leftovers
  for (const p of plans.filter((x) => x.is_active && !kept.includes(String(x._id)))) {
    console.log(`deactivate ${p.name}`);
    if (apply) await ServicePlan.updateOne({ _id: p._id }, { $set: { is_active: false, sort_order: 99 } });
  }
  console.log(apply ? 'Done.' : 'Preview only. Run with --apply to write.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
