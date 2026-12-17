const { ServicePlan } = require('../models');
const catalog = require('../config/planCatalog');

async function seedServicePlans() {
  try {
    console.log('Seeding service plans...');
    const servicePlans = await ServicePlan.insertMany(catalog.map(({ legacy_name, ...plan }) => plan));
    console.log(`Created ${servicePlans.length} service plans`);
    return servicePlans;
  } catch (error) {
    console.error('Error seeding service plans:', error);
    throw error;
  }
}

module.exports = seedServicePlans;
