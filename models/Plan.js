// ================================================
// SnapID - Plan Model (MySQL)
// ================================================

const db = require('../config/database');

const Plan = {
    /**
     * Get all active plans (including trial)
     * @returns {Promise<Array>}
     */
    async findAllActive() {
        return db.query(
            'SELECT * FROM plans WHERE is_active = TRUE ORDER BY is_trial DESC, storage_limit_bytes ASC'
        );
    },

    /**
     * Get all active paid plans (excludes free trial)
     * @returns {Promise<Array>}
     */
    async findAllPaidActive() {
        return db.query(
            'SELECT * FROM plans WHERE is_active = TRUE AND (is_trial = FALSE OR is_trial IS NULL) ORDER BY storage_limit_bytes ASC'
        );
    },

    /**
     * Find the active free trial plan
     * @returns {Promise<Object|null>}
     */
    async findTrialPlan() {
        return db.queryOne(
            "SELECT * FROM plans WHERE (is_trial = TRUE OR slug = 'trial') AND is_active = TRUE LIMIT 1"
        );
    },

    /**
     * Find a plan by ID
     * @param {number} id
     * @returns {Promise<Object|null>}
     */
    async findById(id) {
        return db.queryOne('SELECT * FROM plans WHERE id = ?', [id]);
    },

    /**
     * Find a plan by slug
     * @param {string} slug
     * @returns {Promise<Object|null>}
     */
    async findBySlug(slug) {
        return db.queryOne('SELECT * FROM plans WHERE slug = ? AND is_active = TRUE', [slug]);
    },

    /**
     * Create a custom plan
     * @param {Object} data
     * @returns {Promise<number>} Insert ID
     */
    async createCustom(data) {
        return db.insert(
            `INSERT INTO plans (name, slug, storage_limit_bytes, monthly_price, annual_price, is_custom, is_recommended, is_trial, is_active)
             VALUES (?, ?, ?, ?, ?, TRUE, FALSE, FALSE, TRUE)`,
            [data.name, data.slug, data.storage_limit_bytes, data.monthly_price, data.annual_price]
        );
    },

    /**
     * Format plan for API response
     * @param {Object} plan
     * @returns {Object}
     */
    format(plan) {
        return {
            id: plan.id,
            name: plan.name,
            slug: plan.slug,
            storage_limit: Number(plan.storage_limit_bytes),
            storage_limit_formatted: formatBytes(Number(plan.storage_limit_bytes)),
            monthly_price: parseFloat(plan.monthly_price),
            annual_price: parseFloat(plan.annual_price),
            is_recommended: Boolean(plan.is_recommended),
            is_custom: Boolean(plan.is_custom),
            is_trial: Boolean(plan.is_trial),
        };
    },
};

/**
 * Format bytes to human-readable string
 * @param {number} bytes
 * @returns {string}
 */
function formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 Bytes';
    const units = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + ' ' + units[i];
}

module.exports = Plan;
