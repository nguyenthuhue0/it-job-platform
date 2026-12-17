/**
 * Brings the banner collections to the current structure: one banner per company AND position, seats of every place.
 * Runs when the server connects; does nothing once everything is in place.
 */
const FileUpload = require('../models/FileUpload');
const BannerSeat = require('../models/BannerSeat');
const BannerSlot = require('../models/BannerSlot');
const RecruiterBanner = require('../models/RecruiterBanner');
const { DEFAULT_CAPACITY, LIMITED_PLACES, SLOTS } = require('../config/bannerSlots');
const { syncSeats } = require('./bannerSeats');

const jobIdOf = (link) => /^\/jobs\/([0-9a-f]{24})$/.exec(link || '')?.[1] || null;

const upgradeBannerSchema = async () => {
  for (const b of await RecruiterBanner.collection.find({ position: { $exists: false } }).toArray()) {
    const set = { position: 'home_hero' };
    for (const part of ['live', 'draft']) {
      if (!b[part]) continue;
      const file = await FileUpload.findOne({ file_url: b[part].image_url }).select('_id');
      const job = jobIdOf(b[part].link_url);
      set[`${part}.image_file_id`] = file?._id || null;
      set[`${part}.job_id`] = job ? RecruiterBanner.base.Types.ObjectId.createFromHexString(job) : null;
    }
    await RecruiterBanner.collection.updateOne({ _id: b._id }, { $set: set });
  }
  const indexes = await RecruiterBanner.collection.indexes().catch(() => []);
  if (indexes.some((i) => i.name === 'recruiter_id_1')) await RecruiterBanner.collection.dropIndex('recruiter_id_1');
  await RecruiterBanner.createIndexes();

  // places and their seats; a number already set by the admin is kept
  await Promise.all([BannerSlot.createIndexes(), BannerSeat.createIndexes()]);
  for (const position of Object.keys(SLOTS)) {
    for (const place of LIMITED_PLACES) {
      await BannerSlot.updateOne({ position, place }, { $setOnInsert: { capacity: DEFAULT_CAPACITY[position][place] } }, { upsert: true });
    }
  }
  // only the special places have a number of seats; the others have no limit
  await BannerSlot.deleteMany({ place: { $nin: LIMITED_PLACES } });
  // the vertical banner column was removed: its seats and banners go too
  const gone = { position: { $nin: Object.keys(SLOTS) } };
  await Promise.all([BannerSlot.deleteMany(gone), BannerSeat.deleteMany(gone), RecruiterBanner.deleteMany(gone)]);

  // companies from before this feature take their seats without a notification
  await syncSeats({ silent: !(await BannerSeat.exists({})) });
};

module.exports = { upgradeBannerSchema, jobIdOf };
