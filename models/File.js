// ================================================
// SnapID - File Model (MySQL)
// ================================================

const db = require('../config/database');

const File = {
    /**
     * Create a file metadata record
     * @param {Object} data
     * @returns {Promise<number>} Insert ID
     */
    async create(data) {
        return db.insert(
            `INSERT INTO files 
             (client_id, album_id, uuid, slug, original_name, storage_path, mime_type, category, size_bytes, public_url, protected_url, visibility, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                data.client_id,
                data.album_id || null,
                data.uuid,
                data.slug || null,
                data.original_name,
                data.storage_path,
                data.mime_type,
                data.category,
                data.size_bytes,
                data.public_url || null,
                data.protected_url || null,
                data.visibility || 'public',
                data.expires_at || null,
            ]
        );
    },

    /**
     * Find a file by UUID
     * @param {string} uuid
     * @returns {Promise<Object|null>}
     */
    async findByUuid(uuid) {
        return db.queryOne(
            'SELECT * FROM files WHERE uuid = ? AND is_deleted = FALSE AND (expires_at IS NULL OR expires_at > NOW())',
            [uuid]
        );
    },

    /**
     * Find a file by UUID (including deleted)
     * @param {string} uuid
     * @returns {Promise<Object|null>}
     */
    async findByUuidIncludeDeleted(uuid) {
        return db.queryOne('SELECT * FROM files WHERE uuid = ?', [uuid]);
    },

    /**
     * Find file by ID
     * @param {number} id
     * @returns {Promise<Object|null>}
     */
    async findById(id) {
        return db.queryOne(
            'SELECT * FROM files WHERE id = ? AND is_deleted = FALSE AND (expires_at IS NULL OR expires_at > NOW())',
            [id]
        );
    },

    /**
     * Find a file by friendly URL parts
     * @param {string} clientSlug
     * @param {string} category 
     * @param {string} fileSlug
     * @returns {Promise<Object|null>}
     */
    async findByFriendlyUrl(clientSlug, category, fileSlug) {
        return db.queryOne(
            `SELECT f.* FROM files f 
             JOIN clients c ON f.client_id = c.id 
             WHERE c.slug = ? AND f.category = ? AND f.slug = ? 
             AND f.is_deleted = FALSE AND c.status = 'active'
             AND (f.expires_at IS NULL OR f.expires_at > NOW())`,
            [clientSlug, category, fileSlug]
        );
    },

    /**
     * List files by client
     * @param {number} clientId
     * @param {Object} options
     * @returns {Promise<Array>}
     */
    async findByClient(clientId, options = {}) {
        const { category, visibility, album_id, limit = 20, offset = 0 } = options;
        let sql = 'SELECT f.*, a.name AS album_name FROM files f LEFT JOIN albums a ON f.album_id = a.id WHERE f.client_id = ? AND f.is_deleted = FALSE AND (f.expires_at IS NULL OR f.expires_at > NOW())';
        const params = [clientId];

        if (category) {
            sql += ' AND f.category = ?';
            params.push(category);
        }
        if (visibility) {
            sql += ' AND f.visibility = ?';
            params.push(visibility);
        }
        if (album_id !== undefined) {
            if (album_id === 'none' || album_id === null) {
                sql += ' AND f.album_id IS NULL';
            } else {
                sql += ' AND f.album_id = ?';
                params.push(Number(album_id));
            }
        }

        const parsedLimit = Number(limit);
        const parsedOffset = Number(offset);
        sql += ` ORDER BY f.created_at DESC LIMIT ${parsedLimit} OFFSET ${parsedOffset}`;

        return db.query(sql, params);
    },

    /**
     * Count files by client
     * @param {number} clientId
     * @returns {Promise<number>}
     */
    async countByClient(clientId) {
        const row = await db.queryOne(
            'SELECT COUNT(*) AS total FROM files WHERE client_id = ? AND is_deleted = FALSE AND (expires_at IS NULL OR expires_at > NOW())',
            [clientId]
        );
        return row ? row.total : 0;
    },

    /**
     * Get total storage used by a client (in bytes)
     * @param {number} clientId
     * @returns {Promise<number>}
     */
    async getStorageUsed(clientId) {
        const row = await db.queryOne(
            'SELECT COALESCE(SUM(size_bytes), 0) AS total_used FROM files WHERE client_id = ? AND is_deleted = FALSE AND (expires_at IS NULL OR expires_at > NOW())',
            [clientId]
        );
        return row ? Number(row.total_used) : 0;
    },

    /**
     * Soft-delete a file
     * @param {string} uuid
     * @returns {Promise<number>} Affected rows
     */
    async softDelete(uuid) {
        return db.execute(
            'UPDATE files SET is_deleted = TRUE, updated_at = NOW() WHERE uuid = ?',
            [uuid]
        );
    },

    /**
     * Hard-delete a file record
     * @param {string} uuid
     * @returns {Promise<number>} Affected rows
     */
    async hardDelete(uuid) {
        return db.execute('DELETE FROM files WHERE uuid = ?', [uuid]);
    },

    /**
     * Find expired, non-deleted files
     * @returns {Promise<Array>}
     */
    async findExpired() {
        return db.query(
            'SELECT * FROM files WHERE expires_at IS NOT NULL AND expires_at < NOW() AND is_deleted = FALSE'
        );
    },

    /**
     * Update file visibility
     * @param {string} uuid
     * @param {string} visibility - 'public', 'protected', 'private'
     * @returns {Promise<number>}
     */
    async updateVisibility(uuid, visibility) {
        return db.execute(
            'UPDATE files SET visibility = ?, updated_at = NOW() WHERE uuid = ?',
            [visibility, uuid]
        );
    },

    /**
     * Move file to an album (or remove from album with null)
     * @param {string} uuid
     * @param {number|null} albumId
     * @returns {Promise<number>} Affected rows
     */
    async updateAlbum(uuid, albumId) {
        return db.execute(
            'UPDATE files SET album_id = ?, updated_at = NOW() WHERE uuid = ?',
            [albumId, uuid]
        );
    },

    /**
     * Get storage breakdown by category for a client
     * @param {number} clientId
     * @returns {Promise<Array>}
     */
    async getStorageBreakdown(clientId) {
        return db.query(
            `SELECT category, COUNT(*) AS file_count, COALESCE(SUM(size_bytes), 0) AS total_bytes
             FROM files
             WHERE client_id = ? AND is_deleted = FALSE AND (expires_at IS NULL OR expires_at > NOW())
             GROUP BY category`,
            [clientId]
        );
    },
};

module.exports = File;
