// ================================================
// SnapID - MySQL Database Connection Pool
// ================================================

const mysql = require('mysql2/promise');

const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || 'localhost',
    port: parseInt(process.env.MYSQL_PORT || '3306'),
    user: process.env.MYSQL_USER || 'snapid_user',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || 'snapid_db',
    waitForConnections: true,
    connectionLimit: 20,
    queueLimit: 0,
    charset: 'utf8mb4',
    timezone: '-03:00',
    // Reconnect handling
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
});

/**
 * Test the database connection
 */
async function testConnection() {
    try {
        const connection = await pool.getConnection();
        console.log('✅ MySQL Connected to:', process.env.MYSQL_DATABASE || 'snapid_db');
        connection.release();
        return true;
    } catch (err) {
        console.error('❌ MySQL Connection Error:', err.message);
        return false;
    }
}

/**
 * Execute a query with parameters
 * @param {string} sql - SQL query
 * @param {Array} params - Query parameters
 * @returns {Promise<Array>} Query results
 */
async function query(sql, params = []) {
    const [rows] = await pool.execute(sql, params);
    return rows;
}

/**
 * Execute a query and return the first row
 * @param {string} sql - SQL query
 * @param {Array} params - Query parameters
 * @returns {Promise<Object|null>} First row or null
 */
async function queryOne(sql, params = []) {
    const rows = await query(sql, params);
    return rows[0] || null;
}

/**
 * Execute an INSERT and return the insertId
 * @param {string} sql - SQL INSERT query
 * @param {Array} params - Query parameters
 * @returns {Promise<number>} Insert ID
 */
async function insert(sql, params = []) {
    const [result] = await pool.execute(sql, params);
    return result.insertId;
}

/**
 * Execute an UPDATE/DELETE and return affected rows
 * @param {string} sql - SQL query
 * @param {Array} params - Query parameters
 * @returns {Promise<number>} Affected rows count
 */
async function execute(sql, params = []) {
    const [result] = await pool.execute(sql, params);
    return result.affectedRows;
}

/**
 * Run a transaction
 * @param {Function} callback - async function receiving a connection
 * @returns {Promise<any>} Transaction result
 */
async function transaction(callback) {
    const connection = await pool.getConnection();
    await connection.beginTransaction();
    try {
        const result = await callback(connection);
        await connection.commit();
        return result;
    } catch (err) {
        await connection.rollback();
        throw err;
    } finally {
        connection.release();
    }
}

/**
 * Gracefully close the pool
 */
async function closePool() {
    await pool.end();
    console.log('MySQL connection pool closed');
}

module.exports = {
    pool,
    query,
    queryOne,
    insert,
    execute,
    transaction,
    testConnection,
    closePool,
};
