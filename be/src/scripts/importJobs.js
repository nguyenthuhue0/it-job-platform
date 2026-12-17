#!/usr/bin/env node
/**
 * Import jobs from a CSV file into MongoDB, then sync them to the AI service (RAG).
 *
 * Usage:
 *   npm run import:jobs -- <file.csv> [options]
 *   node src/scripts/importJobs.js <file.csv> [options]
 *
 * Options:
 *   --dry-run                 Validate only, write nothing
 *   --update                  Update existing jobs (same recruiter + title + city) instead of skipping
 *   --status <status>         Status for imported jobs (default: approved). pending | approved | ...
 *   --recruiter-email <email> Default recruiter when a row has no recruiter_email / company_name
 *   --no-sync                 Do not call the AI service after importing
 *
 * CSV columns (header row required, * = required):
 *   title*, description*, requirements*, job_type*, work_location*, city*,
 *   recruiter_email | company_name   (one of them, unless --recruiter-email is given)
 *   benefits, skills_required, nice_to_have_skills, salary_min, salary_max,
 *   seniority_level, address, country, experience_min, experience_max,
 *   education_required, positions_available, application_deadline,
 *   tags, categories, job_highlights, is_hot, is_urgent, is_featured
 *
 * List cells are separated by "|". Skills accept an optional weight 1-10: "Node.js:9|MongoDB:7|Docker".
 * See data/import/README.md for details.
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const axios = require('axios');

const Job = require('../models/Job');
const Recruiter = require('../models/Recruiter');
const User = require('../models/User');
const JobCategory = require('../models/JobCategory');

// ----------------------------------------------------------------------------
// CLI
// ----------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = { file: null, dryRun: false, update: false, status: 'approved', recruiterEmail: null, sync: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--update') opts.update = true;
    else if (a === '--no-sync') opts.sync = false;
    else if (a === '--status') opts.status = argv[++i];
    else if (a === '--recruiter-email') opts.recruiterEmail = (argv[++i] || '').toLowerCase();
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (!a.startsWith('--') && !opts.file) opts.file = a;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

// ----------------------------------------------------------------------------
// CSV parser (RFC 4180: quoted fields, "" escapes, newlines inside quotes, BOM, CRLF)
// ----------------------------------------------------------------------------
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // Excel BOM
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }

  const nonEmpty = rows.filter((r) => r.some((v) => v.trim() !== ''));
  if (!nonEmpty.length) return [];
  const header = nonEmpty[0].map((h) => h.trim().toLowerCase());
  return nonEmpty.slice(1).map((r, idx) => {
    const obj = { __line: idx + 2 };
    header.forEach((h, i) => { obj[h] = (r[i] ?? '').trim(); });
    return obj;
  });
}

// ----------------------------------------------------------------------------
// Value helpers
// ----------------------------------------------------------------------------
const list = (v) => (v ? v.split('|').map((s) => s.trim()).filter(Boolean) : []);
const bool = (v) => ['1', 'true', 'yes', 'y', 'x', 'có', 'co'].includes(String(v || '').trim().toLowerCase());

function num(v, field) {
  if (v === undefined || v === null || String(v).trim() === '') return undefined;
  const n = Number(String(v).replace(/[_\s.,](?=\d{3}\b)/g, '')); // allow 15.000.000 / 15,000,000
  if (Number.isNaN(n)) throw new Error(`${field}: "${v}" is not a number`);
  return n;
}

function skills(v, defaultWeight, withRequired) {
  return list(v).map((item) => {
    const m = item.match(/^(.*?)(?::\s*(\d{1,2}))?$/);
    const s = { skill_name: m[1].trim(), weight: m[2] ? Number(m[2]) : defaultWeight };
    if (withRequired) s.is_required = true;
    return s;
  });
}

const ALIASES = {
  job_type: {
    'full-time': 'full_time', fulltime: 'full_time', 'full time': 'full_time',
    'part-time': 'part_time', parttime: 'part_time', 'part time': 'part_time',
    intern: 'internship', 'thực tập': 'internship',
  },
  work_location: { 'on-site': 'onsite', 'on site': 'onsite', office: 'onsite', 'tại văn phòng': 'onsite' },
  seniority_level: { fresher: 'entry', intern: 'entry', middle: 'mid', 'mid-level': 'mid', manager: 'lead' },
  education_required: { none: 'not_required', 'đại học': 'bachelor', university: 'bachelor', college: 'associate' },
};
function enumValue(field, v) {
  if (!v) return undefined;
  const key = v.trim().toLowerCase();
  return (ALIASES[field] && ALIASES[field][key]) || key.replace(/[\s-]+/g, '_');
}

function deadline(v) {
  if (!v) {
    const d = new Date();
    d.setDate(d.getDate() + 60);
    return d;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`application_deadline: "${v}" is not a valid date (use YYYY-MM-DD)`);
  return d;
}

// ----------------------------------------------------------------------------
// Lookups (cached)
// ----------------------------------------------------------------------------
function makeResolvers() {
  const recruiterByEmail = new Map();
  const recruiterByCompany = new Map();
  const categoryByName = new Map();

  async function recruiterFromEmail(email) {
    if (!recruiterByEmail.has(email)) {
      const user = await User.findOne({ email }).select('_id role').lean();
      const rec = user ? await Recruiter.findOne({ user_id: user._id }).select('_id company_name').lean() : null;
      recruiterByEmail.set(email, rec);
    }
    return recruiterByEmail.get(email);
  }

  async function recruiterFromCompany(name) {
    const key = name.toLowerCase();
    if (!recruiterByCompany.has(key)) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rec = await Recruiter.findOne({ company_name: new RegExp(`^${escaped}$`, 'i') }).select('_id company_name').lean();
      recruiterByCompany.set(key, rec);
    }
    return recruiterByCompany.get(key);
  }

  async function category(name) {
    const key = name.toLowerCase();
    if (!categoryByName.has(key)) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cat = await JobCategory.findOne({ category_name: new RegExp(`^${escaped}$`, 'i') }).select('_id').lean();
      categoryByName.set(key, cat);
    }
    return categoryByName.get(key);
  }

  return { recruiterFromEmail, recruiterFromCompany, category };
}

// ----------------------------------------------------------------------------
// Row -> Job document
// ----------------------------------------------------------------------------
async function rowToJob(row, opts, resolve) {
  for (const f of ['title', 'description', 'requirements', 'job_type', 'work_location', 'city']) {
    if (!row[f]) throw new Error(`missing required column "${f}"`);
  }

  let recruiter = null;
  const email = (row.recruiter_email || opts.recruiterEmail || '').toLowerCase();
  if (row.recruiter_email) recruiter = await resolve.recruiterFromEmail(email);
  else if (row.company_name) recruiter = await resolve.recruiterFromCompany(row.company_name);
  else if (opts.recruiterEmail) recruiter = await resolve.recruiterFromEmail(opts.recruiterEmail);
  if (!recruiter) {
    const who = row.recruiter_email || row.company_name || opts.recruiterEmail;
    throw new Error(who ? `recruiter not found for "${who}"` : 'no recruiter_email / company_name (or use --recruiter-email)');
  }

  const categories = [];
  for (const name of list(row.categories)) {
    const cat = await resolve.category(name);
    if (!cat) throw new Error(`category not found: "${name}"`);
    categories.push(cat._id);
  }

  const workLocation = enumValue('work_location', row.work_location);
  const doc = {
    recruiter_id: recruiter._id,
    company_name: row.company_name || recruiter.company_name,
    title: row.title,
    description: row.description,
    requirements: list(row.requirements),
    benefits: list(row.benefits),
    skills_required: skills(row.skills_required, 5, true),
    nice_to_have_skills: skills(row.nice_to_have_skills, 3, false),
    salary_min: num(row.salary_min, 'salary_min'),
    salary_max: num(row.salary_max, 'salary_max'),
    job_type: enumValue('job_type', row.job_type),
    work_location: workLocation,
    working_conditions: { working_model: workLocation },
    seniority_level: enumValue('seniority_level', row.seniority_level) || 'junior',
    positions_available: num(row.positions_available, 'positions_available') || 1,
    location: { city: row.city, address: row.address || undefined, country: row.country || 'Vietnam' },
    experience_required: {
      min: num(row.experience_min, 'experience_min') ?? 0,
      max: num(row.experience_max, 'experience_max'),
    },
    education_required: enumValue('education_required', row.education_required) || 'not_required',
    application_deadline: deadline(row.application_deadline),
    tags: list(row.tags),
    categories,
    job_highlights: list(row.job_highlights),
    is_hot: bool(row.is_hot),
    is_urgent: bool(row.is_urgent),
    is_featured: bool(row.is_featured),
    is_active: true,
    status: opts.status,
  };

  const err = new Job(doc).validateSync();
  if (err) {
    // working_conditions.working_model mirrors work_location; don't report the same error twice
    const msgs = Object.entries(err.errors)
      .filter(([p]) => !(p === 'working_conditions.working_model' && err.errors.work_location))
      .map(([, e]) => e.message);
    throw new Error(msgs.join('; '));
  }
  return doc;
}

// ----------------------------------------------------------------------------
// AI sync
// ----------------------------------------------------------------------------
async function syncToAI(jobIds) {
  const base = process.env.AI_SERVICE_URL || 'http://localhost:8000';
  try {
    await axios.get(`${base}/health`, { timeout: 3000 });
  } catch {
    console.log(`\n⚠️  AI service is not reachable at ${base}. Jobs are saved but not yet searchable by the chatbot.`);
    console.log('   Start the AI service, then run:  cd ../ai_service && .venv/bin/python scripts/sync_jobs_rag.py');
    return;
  }
  console.log(`\n🔄 Syncing ${jobIds.length} job(s) to the AI service...`);
  let ok = 0;
  for (const id of jobIds) {
    try {
      await axios.post(`${base}/api/ai/sync/job`, { job_id: id }, { timeout: 120000 });
      ok++;
    } catch (e) {
      console.log(`   ❌ sync failed for ${id}: ${e.response?.data?.message || e.message}`);
    }
  }
  console.log(`   ✅ synced ${ok}/${jobIds.length}`);
}

// ----------------------------------------------------------------------------
// Main
// ----------------------------------------------------------------------------
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.file) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
    process.exit(opts.file ? 0 : 1);
  }

  const file = path.resolve(opts.file);
  const rows = parseCSV(fs.readFileSync(file, 'utf8'));
  console.log(`📄 ${path.basename(file)}: ${rows.length} row(s)${opts.dryRun ? '  [DRY RUN]' : ''}`);

  await mongoose.connect(process.env.MONGO_URI);
  const resolve = makeResolvers();
  const stats = { created: 0, updated: 0, skipped: 0, failed: 0 };
  const touched = [];

  for (const row of rows) {
    const tag = `row ${row.__line} "${row.title || '?'}"`;
    try {
      const doc = await rowToJob(row, opts, resolve);
      const existing = await Job.findOne({
        recruiter_id: doc.recruiter_id,
        title: doc.title,
        'location.city': doc.location.city,
      }).select('_id');

      if (existing && !opts.update) {
        stats.skipped++;
        console.log(`   ⏭️  ${tag}: already exists (${existing._id}), use --update to overwrite`);
        continue;
      }
      if (opts.dryRun) {
        existing ? stats.updated++ : stats.created++;
        console.log(`   ✔️  ${tag}: valid${existing ? ' (would update)' : ''}`);
        continue;
      }
      if (existing) {
        await Job.updateOne({ _id: existing._id }, { $set: doc }, { runValidators: true });
        stats.updated++;
        touched.push(existing._id.toString());
        console.log(`   ♻️  ${tag}: updated`);
      } else {
        const job = await Job.create(doc);
        stats.created++;
        touched.push(job._id.toString());
        console.log(`   ✅ ${tag}: created`);
      }
    } catch (e) {
      stats.failed++;
      console.log(`   ❌ ${tag}: ${e.message}`);
    }
  }

  console.log(`\nSummary: created=${stats.created} updated=${stats.updated} skipped=${stats.skipped} failed=${stats.failed}`);

  if (!opts.dryRun && opts.sync && touched.length) {
    if (opts.status === 'approved') await syncToAI(touched);
    else console.log(`\nℹ️  Status is "${opts.status}": the chatbot only indexes approved jobs, so AI sync was skipped.`);
  }

  await mongoose.disconnect();
  process.exit(stats.failed ? 2 : 0);
}

main().catch(async (e) => {
  console.error('❌', e.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
