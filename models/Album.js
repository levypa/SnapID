// ================================================
// SnapID - Album Model (MySQL)
// Álbuns/Pastas Virtuais para organização de arquivos
// ================================================

const db = require('../config/database');

const Album = {
    /**
     * Create a new album
     * @param {number} clientId
     * @param {string} name
     * @param {string|null} description
     * @returns {Promise<number>} Insert ID
     */
    async create(clientId, name, description = null) {
        return db.insert(
            `INSERT INTO albums (client_id, name, description) VALUES (?, ?, ?)`,
            [clientId, name, description]
        );
    },

    /**
     * Find album by ID
     * @param {number} id
     * @returns {Promise<Object|null>}
     */
    async findById(id) {
        return db.queryOne('SELECT * FROM albums WHERE id = ?', [id]);
    },

    /**
     * List all albums for a client
     * @param {number} clientId
     * @returns {Promise<Array>}
     */
    async findByClient(clientId) {
        return db.query(
            `SELECT a.*, 
                    (SELECT COUNT(*) FROM files f WHERE f.album_id = a.id AND f.is_deleted = FALSE) AS file_count,
                    (SELECT COALESCE(SUM(f.size_bytes), 0) FROM files f WHERE f.album_id = a.id AND f.is_deleted = FALSE) AS total_bytes
             FROM albums a
             WHERE a.client_id = ?
             ORDER BY a.name ASC`,
            [clientId]
        );
    },

    /**
     * Update album name and/or description
     * @param {number} id
     * @param {Object} data - { name, description }
     * @returns {Promise<number>} Affected rows
     */
    async update(id, data) {
        const fields = [];
        const params = [];

        if (data.name !== undefined) {
            fields.push('name = ?');
            params.push(data.name);
        }
        if (data.description !== undefined) {
            fields.push('description = ?');
            params.push(data.description);
        }

        if (fields.length === 0) return 0;

        params.push(id);
        return db.execute(
            `UPDATE albums SET ${fields.join(', ')}, updated_at = NOW() WHERE id = ?`,
            params
        );
    },

    /**
     * Delete an album (files get album_id = NULL via FK ON DELETE SET NULL)
     * @param {number} id
     * @returns {Promise<number>} Affected rows
     */
    async delete(id) {
        return db.execute('DELETE FROM albums WHERE id = ?', [id]);
    },

    /**
     * Count files in an album
     * @param {number} albumId
     * @returns {Promise<number>}
     */
    async countFiles(albumId) {
        const row = await db.queryOne(
            'SELECT COUNT(*) AS total FROM files WHERE album_id = ? AND is_deleted = FALSE',
            [albumId]
        );
        return row ? row.total : 0;
    },

    /**
     * Check if album name already exists for client
     * @param {number} clientId
     * @param {string} name
     * @param {number|null} excludeId - Exclude this album ID (for updates)
     * @returns {Promise<boolean>}
     */
    async nameExists(clientId, name, excludeId = null) {
        let sql = 'SELECT id FROM albums WHERE client_id = ? AND name = ?';
        const params = [clientId, name];

        if (excludeId) {
            sql += ' AND id != ?';
            params.push(excludeId);
        }

        const row = await db.queryOne(sql, params);
        return !!row;
    },
};

module.exports = Album;
