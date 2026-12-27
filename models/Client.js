// ================================================
// SnapID - Client Model (MySQL)
// ================================================

const db = require('../config/database');
const crypto = require('crypto');

const Client = {
    /**
     * Create a new client with email and auto-generated API key
     * @param {string} email
     * @param {string|null} name
     * @param {string|null} whatsapp
     * @returns {Promise<Object>} Created client
     */
    async create(email, name = null, whatsapp = null) {
        const apiKey = 'sk_' + crypto.randomUUID().replace(/-/g, '');
        const apiKeyHash = crypto.createHash('sha256').update(apiKey).digest('hex');

        const id = await db.insert(
            `INSERT INTO clients (email, api_key, api_key_hash, name, whatsapp, status, trial_used)
             VALUES (?, ?, ?, ?, ?, 'active', FALSE)`,
            [email, apiKey, apiKeyHash, name, whatsapp]
        );

        return { id, email, apiKey, apiKeyHash, name, whatsapp, status: 'active', trial_used: false };
    },

    /**
     * Find client by API key
     * @param {string} apiKey
     * @returns {Promise<Object|null>}
     */
    async findByApiKey(apiKey) {
        return db.queryOne(
            'SELECT * FROM clients WHERE api_key = ? AND status = ?',
            [apiKey, 'active']
        );
    },

    /**
     * Find client by email
     * @param {string} email
     * @returns {Promise<Object|null>}
     */
    async findByEmail(email) {
        return db.queryOne('SELECT * FROM clients WHERE email = ?', [email]);
    },

    /**
     * Find client by ID
     * @param {number} id
     * @returns {Promise<Object|null>}
     */
    async findById(id) {
        return db.queryOne('SELECT * FROM clients WHERE id = ?', [id]);
    },

    /**
     * Find client by friendly slug
     * @param {string} slug
     * @returns {Promise<Object|null>}
     */
    async findBySlug(slug) {
        return db.queryOne('SELECT * FROM clients WHERE slug = ? AND status = ?', [slug, 'active']);
    },

    /**
     * Update client slug
     * @param {number} id
     * @param {string} slug
     * @returns {Promise<number>}
     */
    async updateSlug(id, slug) {
        return db.execute('UPDATE clients SET slug = ?, updated_at = NOW() WHERE id = ?', [slug, id]);
    },

    /**
     * Update client profile and billing details
     * @param {number} id
     * @param {Object} fields
     * @returns {Promise<number>}
     */
    async updateProfile(id, fields) {
        const allowed = [
            'name', 'whatsapp', 'document_number',
            'zip_code', 'street_name', 'street_number',
            'neighborhood', 'city', 'federal_unit',
        ];
        const updates = [];
        const params = [];

        for (const key of allowed) {
            if (fields[key] !== undefined) {
                updates.push(`${key} = ?`);
                params.push(fields[key] === '' ? null : fields[key]);
            }
        }

        if (updates.length === 0) return 0;

        params.push(id);
        return db.execute(
            `UPDATE clients SET ${updates.join(', ')}, updated_at = NOW() WHERE id = ?`,
            params
        );
    },

    /**
     * Mark client as having used their free trial
     * @param {number} id
     * @returns {Promise<number>}
     */
    async markTrialUsed(id) {
        return db.execute('UPDATE clients SET trial_used = TRUE, updated_at = NOW() WHERE id = ?', [id]);
    },

    /**
     * Find client by API key (Admin lookup — includes is_admin field, even if non-active)
     * @param {string} apiKey
     * @returns {Promise<Object|null>}
     */
    async findByApiKeyAdmin(apiKey) {
        return db.queryOne(
            'SELECT * FROM clients WHERE api_key = ?',
            [apiKey]
        );
    },

    /**
     * List all clients with pagination, search, and status filter
     * @param {Object} options - { search, status, limit, offset }
     * @returns {Promise<Array>}
     */
    async findAllPaginated({ search, status, limit = 20, offset = 0 } = {}) {
        let sql = 'SELECT id, email, api_key, name, whatsapp, status, is_admin, trial_used, created_at, updated_at FROM clients WHERE 1=1';
        const params = [];

        if (search) {
            sql += ' AND (email LIKE ? OR name LIKE ?)';
            params.push(`%${search}%`, `%${search}%`);
        }
        if (status) {
            sql += ' AND status = ?';
            params.push(status);
        }

        const parsedLimit = Number(limit);
        const parsedOffset = Number(offset);
        sql += ` ORDER BY created_at DESC LIMIT ${parsedLimit} OFFSET ${parsedOffset}`;

        return db.query(sql, params);
    },

    /**
     * Count all clients (with optional search/status filter)
     * @param {Object} options - { search, status }
     * @returns {Promise<number>}
     */
    async countAll({ search, status } = {}) {
        let sql = 'SELECT COUNT(*) as total FROM clients WHERE 1=1';
        const params = [];

        if (search) {
            sql += ' AND (email LIKE ? OR name LIKE ?)';
            params.push(`%${search}%`, `%${search}%`);
        }
        if (status) {
            sql += ' AND status = ?';
            params.push(status);
        }

        const row = await db.queryOne(sql, params);
        return row ? row.total : 0;
    },

    /**
     * Get the API key hash for building GCS paths
     * @param {string} apiKey
     * @returns {string}
     */
    getApiKeyHash(apiKey) {
        return crypto.createHash('sha256').update(apiKey).digest('hex').substring(0, 16);
    },
};

module.exports = Client;
