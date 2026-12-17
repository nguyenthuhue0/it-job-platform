const express = require('express');
const c = require('../controllers/bannerController');
const { protect, authorize } = require('../middleware/auth');

const r = require('../controllers/recruiterBannerController');

const router = express.Router();

router.get('/', c.getRunningBanners);
router.get('/brands', c.getBrands);
router.post('/:id/view', c.countView);
router.post('/:id/click', c.countClick);

// recruiter's own places on the home page
router.get('/mine', protect, authorize('recruiter'), r.getMine);
router.put('/mine/:position', protect, authorize('recruiter'), r.submitMine);
router.put('/mine/:position/pause', protect, authorize('recruiter'), r.pauseMine);
router.delete('/mine/:position/draft', protect, authorize('recruiter'), r.discardDraft);

router.use(protect, authorize('admin'));
router.get('/slots', r.listSlots);
router.put('/slots/:position/:place', r.setCapacity);
router.get('/recruiters', r.listAll);
router.put('/recruiters/:id/approve', r.approve);
router.put('/recruiters/:id/reject', r.reject);
router.put('/recruiters/:id/take-down', r.takeDown);
router.get('/admin', c.listBanners);
router.post('/', c.createBanner);
router.put('/:id', c.updateBanner);
router.delete('/:id', c.deleteBanner);

module.exports = router;
