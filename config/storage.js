// ================================================
// SnapID - Google Cloud Storage Module
// ================================================

const { Storage } = require('@google-cloud/storage');
const path = require('path');
const fs = require('fs');

let credentialsSource = 'none';

// Initialize GCS: prefer GOOGLE_CLOUD_CREDENTIALS_JSON env var (base64 or raw JSON) in production;
// fallback to local keyFilename (snapid.json) for local development.
function buildStorageOptions() {
    const opts = { projectId: process.env.GOOGLE_CLOUD_PROJECT_ID };
    const rawCreds = process.env.GOOGLE_CLOUD_CREDENTIALS_JSON;

    if (rawCreds && rawCreds.trim()) {
        try {
            // Strip accidental outer quotes added by Portainer/Docker env editors
            let cleaned = rawCreds.trim();
            if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
                cleaned = cleaned.slice(1, -1).trim();
            }

            const jsonStr = cleaned.startsWith('{')
                ? cleaned
                : Buffer.from(cleaned.replace(/\s+/g, ''), 'base64').toString('utf8');

            const parsed = JSON.parse(jsonStr);
            if (parsed.private_key && typeof parsed.private_key === 'string') {
                parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
            }
            if (!opts.projectId && parsed.project_id) {
                opts.projectId = parsed.project_id;
            }
            opts.credentials = parsed;
            credentialsSource = 'env:GOOGLE_CLOUD_CREDENTIALS_JSON';
            return opts;
        } catch (err) {
            console.error('❌ Invalid GOOGLE_CLOUD_CREDENTIALS_JSON format:', err.message);
        }
    }

    const keyPath = path.join(__dirname, '..', process.env.GOOGLE_CLOUD_KEYFILE || 'snapid.json');
    if (fs.existsSync(keyPath)) {
        opts.keyFilename = keyPath;
        credentialsSource = `file:${path.basename(keyPath)}`;
    } else {
        console.warn('⚠️ GCS credentials not configured! Set GOOGLE_CLOUD_CREDENTIALS_JSON (recommended: Base64 of snapid.json) in production.');
    }
    return opts;
}

const storage = new Storage(buildStorageOptions());
console.log(`🔑 GCS Auth Mode: ${credentialsSource}`);

const bucketName = process.env.GOOGLE_CLOUD_BUCKET_NAME || 'snapid';
const bucket = storage.bucket(bucketName);

// File category mapping based on MIME type
const CATEGORY_MAP = {
    image: {
        mimes: /^image\/(jpeg|jpg|png|gif|webp|svg\+xml|bmp|tiff)$/,
        extensions: /\.(jpg|jpeg|png|gif|webp|svg|bmp|tiff)$/i,
        maxSize: 10 * 1024 * 1024 * 1024, // 10GB
        folder: 'images',
    },
    video: {
        mimes: /^video\/(mp4|webm|x-msvideo|quicktime|x-matroska|avi)$/,
        extensions: /\.(mp4|webm|avi|mov|mkv)$/i,
        maxSize: 10 * 1024 * 1024 * 1024, // 10GB
        folder: 'videos',
    },
    audio: {
        mimes: /^audio\/(mpeg|wav|ogg|flac|aac|mp3|x-wav)$/,
        extensions: /\.(mp3|wav|ogg|flac|aac)$/i,
        maxSize: 10 * 1024 * 1024 * 1024, // 10GB
        folder: 'audio',
    },
    document: {
        mimes: /^application\/(pdf|msword|vnd\.openxmlformats|vnd\.ms-excel|vnd\.ms-powerpoint)|text\/plain$/,
        extensions: /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt)$/i,
        maxSize: 10 * 1024 * 1024 * 1024, // 10GB
        folder: 'documents',
    },
    other: {
        mimes: /^.+$/, // Catch-all
        extensions: /^.+$/,
        maxSize: 10 * 1024 * 1024 * 1024, // 10GB
        folder: 'other',
    },
};

/**
 * Determine the file category from MIME type
 * @param {string} mimeType
 * @returns {string} Category name
 */
function getCategory(mimeType) {
    for (const [category, config] of Object.entries(CATEGORY_MAP)) {
        if (category === 'other') continue; // Skip catch-all
        if (config.mimes.test(mimeType)) return category;
    }
    return 'other';
}

/**
 * Get max file size for a given category
 * @param {string} category
 * @returns {number} Max size in bytes
 */
function getMaxSize(category) {
    return CATEGORY_MAP[category]?.maxSize || CATEGORY_MAP.other.maxSize;
}

/**
 * Build the storage path for a file in GCS
 * @param {string} apiKeyHash - Hashed API key (client folder)
 * @param {string} category - File category
 * @param {string} fileUuid - UUID of the file
 * @param {string} extension - File extension (with dot)
 * @returns {string} Full GCS object path
 */
function buildStoragePath(apiKeyHash, category, fileUuid, extension) {
    const folder = CATEGORY_MAP[category]?.folder || 'other';
    return `${apiKeyHash}/${folder}/${fileUuid}${extension}`;
}

/**
 * Upload a file buffer to Google Cloud Storage
 * @param {Buffer} fileBuffer - File content
 * @param {string} storagePath - Destination path in bucket
 * @param {string} mimeType - MIME type of the file
 * @param {Object} metadata - Additional metadata
 * @returns {Promise<Object>} Upload result with URLs
 */
async function uploadFile(fileBuffer, storagePath, mimeType, metadata = {}) {
    const file = bucket.file(storagePath);

    await file.save(fileBuffer, {
        contentType: mimeType,
        metadata: {
            metadata: {
                originalName: metadata.originalName || '',
                uploadedBy: metadata.apiKey || '',
                uuid: metadata.uuid || '',
            },
        },
        resumable: fileBuffer.length > 5 * 1024 * 1024, // Resumable for files > 5MB
    });

    // Generate public URL
    const publicUrl = `https://storage.googleapis.com/${bucketName}/${storagePath}`;

    return {
        storagePath,
        publicUrl,
        size: fileBuffer.length,
    };
}

/**
 * Upload a file from a local disk path to Google Cloud Storage using streaming
 * @param {string} localFilePath - Path to local file
 * @param {string} storagePath - Destination path in bucket
 * @param {string} mimeType - MIME type of the file
 * @param {Object} metadata - Additional metadata
 * @returns {Promise<Object>} Upload result with URLs
 */
async function uploadFileFromDisk(localFilePath, storagePath, mimeType, metadata = {}) {
    const fs = require('fs');
    const file = bucket.file(storagePath);

    return new Promise((resolve, reject) => {
        fs.createReadStream(localFilePath)
            .pipe(file.createWriteStream({
                contentType: mimeType,
                metadata: {
                    metadata: {
                        originalName: metadata.originalName || '',
                        uploadedBy: metadata.apiKey || '',
                        uuid: metadata.uuid || '',
                    },
                },
                resumable: true,
            }))
            .on('error', (err) => reject(err))
            .on('finish', () => {
                const publicUrl = `https://storage.googleapis.com/${bucketName}/${storagePath}`;
                const size = fs.statSync(localFilePath).size;
                resolve({
                    storagePath,
                    publicUrl,
                    size,
                });
            });
    });
}

/**
 * Generate a signed URL for protected access
 * @param {string} storagePath - Object path in bucket
 * @param {number} expiresInSeconds - Expiration time (default 1 hour)
 * @param {string} action - 'read' or 'write'
 * @returns {Promise<string>} Signed URL
 */
async function generateSignedUrl(storagePath, expiresInSeconds = 3600, action = 'read') {
    const file = bucket.file(storagePath);

    const [signedUrl] = await file.getSignedUrl({
        version: 'v4',
        action,
        expires: Date.now() + expiresInSeconds * 1000,
    });

    return signedUrl;
}

/**
 * Create a resumable upload session for direct client-to-GCS uploads
 * @param {string} storagePath - Destination path in bucket
 * @param {string} mimeType - MIME type of the file
 * @param {Object} metadata - Additional metadata
 * @returns {Promise<string>} Resumable upload session URL
 */
async function createResumableUploadSession(storagePath, mimeType, metadata = {}) {
    const file = bucket.file(storagePath);

    const [uploadUrl] = await file.createResumableUpload({
        metadata: {
            contentType: mimeType,
            metadata: {
                originalName: metadata.originalName || '',
                uploadedBy: metadata.apiKey || '',
                uuid: metadata.uuid || '',
            },
        },
        // Important: CORS must be configured on the bucket for cross-origin uploads
        origin: metadata.origin || '*', 
    });

    return uploadUrl;
}

/**
 * Delete a file from Google Cloud Storage
 * @param {string} storagePath - Object path in bucket
 * @returns {Promise<boolean>} Whether deletion was successful
 */
async function deleteFile(storagePath) {
    try {
        const file = bucket.file(storagePath);
        await file.delete();
        return true;
    } catch (err) {
        if (err.code === 404) {
            console.warn(`File not found in GCS: ${storagePath}`);
            return false;
        }
        throw err;
    }
}

/**
 * Check if a file exists in GCS
 * @param {string} storagePath - Object path in bucket
 * @returns {Promise<boolean>}
 */
async function fileExists(storagePath) {
    try {
        const [exists] = await bucket.file(storagePath).exists();
        return exists;
    } catch {
        return false;
    }
}

/**
 * Get file metadata from GCS
 * @param {string} storagePath
 * @returns {Promise<Object|null>}
 */
async function getFileMetadata(storagePath) {
    try {
        const [metadata] = await bucket.file(storagePath).getMetadata();
        return metadata;
    } catch {
        return null;
    }
}

/**
 * Stream a file from GCS
 * @param {string} storagePath
 * @returns {ReadableStream}
 */
function createReadStream(storagePath) {
    return bucket.file(storagePath).createReadStream();
}

/**
 * Test GCS connection
 */
async function testStorageConnection() {
    try {
        const [exists] = await bucket.exists();
        if (exists) {
            console.log(`✅ GCS Connected to bucket: ${bucketName}`);
            return true;
        }
        console.error(`❌ GCS bucket not found: ${bucketName}`);
        return false;
    } catch (err) {
        console.error('❌ GCS Connection Error:', err.message);
        return false;
    }
}

module.exports = {
    storage,
    bucket,
    bucketName,
    getCredentialsSource: () => credentialsSource,
    CATEGORY_MAP,
    getCategory,
    getMaxSize,
    buildStoragePath,
    uploadFile,
    uploadFileFromDisk,
    createResumableUploadSession,
    generateSignedUrl,
    deleteFile,
    fileExists,
    getFileMetadata,
    createReadStream,
    testStorageConnection,
};
