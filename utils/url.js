// ================================================
// SnapID - URL Utilities
// Generates public, protected, and signed URLs
// ================================================

const crypto = require('crypto');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const CDN_URL = process.env.CDN_URL || BASE_URL;
const SIGNED_URL_SECRET = process.env.SIGNED_URL_SECRET || 'default-secret-change-in-production';
const SIGNED_URL_EXPIRY = parseInt(process.env.SIGNED_URL_EXPIRY || '3600'); // 1 hour

/**
 * Generate a public URL for a file
 * @param {string} uuid - File UUID
 * @param {string} extension - File extension (with dot)
 * @returns {string}
 */
function getPublicUrl(uuid, extension) {
    return `${CDN_URL}/file/${uuid}${extension}`;
}

/**
 * Generate a protected URL (requires API key)
 * @param {string} uuid - File UUID
 * @returns {string}
 */
function getProtectedUrl(uuid) {
    return `${BASE_URL}/api/files/${uuid}`;
}

/**
 * Generate a signed URL with expiration
 * @param {string} uuid - File UUID
 * @param {string} extension - File extension (with dot)
 * @param {number} expiresInSeconds - Expiration (default: SIGNED_URL_EXPIRY)
 * @returns {Object} { url, token, expires }
 */
function generateSignedUrl(uuid, extension, expiresInSeconds = SIGNED_URL_EXPIRY) {
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const payload = `${uuid}:${expires}`;
    const token = crypto
        .createHmac('sha256', SIGNED_URL_SECRET)
        .update(payload)
        .digest('hex');

    const url = `${CDN_URL}/file/${uuid}${extension}?token=${token}&expires=${expires}`;
    return { url, token, expires };
}

/**
 * Verify a signed URL token
 * @param {string} uuid - File UUID
 * @param {string} token - Token to verify
 * @param {number} expires - Expiration timestamp
 * @returns {boolean}
 */
function verifySignedUrl(uuid, token, expires) {
    // Check expiration
    const now = Math.floor(Date.now() / 1000);
    if (now > expires) return false;

    // Verify signature
    const payload = `${uuid}:${expires}`;
    const expectedToken = crypto
        .createHmac('sha256', SIGNED_URL_SECRET)
        .update(payload)
        .digest('hex');

    return crypto.timingSafeEqual(
        Buffer.from(token, 'hex'),
        Buffer.from(expectedToken, 'hex')
    );
}

/**
 * Generate delete URL
 * @param {string} uuid - File UUID
 * @returns {string}
 */
function getDeleteUrl(uuid) {
    return `${BASE_URL}/api/files/${uuid}`;
}

module.exports = {
    getPublicUrl,
    getProtectedUrl,
    generateSignedUrl,
    verifySignedUrl,
    getDeleteUrl,
};
