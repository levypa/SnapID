// ================================================
// SnapID - MongoDB to MySQL Migration Script
// ================================================
// 
// Usage:
//   1. Ensure MongoDB is still running with old data
//   2. Ensure MySQL is running with schema created (schema.sql)
//   3. Set both MONGO_URI and MYSQL_* in your .env
//   4. Run: node scripts/migrate_mongo_to_mysql.js
//
// This script:
//   - Exports users from MongoDB → clients table in MySQL
//   - Exports images from MongoDB → files table in MySQL
//   - Copies local upload files to GCS
// ================================================

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

async function migrate() {
    console.log('=== SnapID Migration: MongoDB → MySQL ===\n');

    // Dynamic imports for optional MongoDB dependency
    let mongoose;
    try {
        mongoose = require('mongoose');
    } catch {
        console.error('❌ mongoose package not found. Install it temporarily: npm install mongoose');
        console.log('   This is only needed for migration. After migration, you can uninstall it.');
        process.exit(1);
    }

    const db = require('../config/database');
    const gcs = require('../config/storage');

    // Check MySQL connection
    const mysqlOk = await db.testConnection();
    if (!mysqlOk) {
        console.error('❌ Could not connect to MySQL. Check your MYSQL_* env vars.');
        process.exit(1);
    }

    // Check GCS connection
    const gcsOk = await gcs.testStorageConnection();
    if (!gcsOk) {
        console.warn('⚠️  GCS connection failed. File migration to GCS will be skipped.');
    }

    // Connect to MongoDB
    const mongoUri = process.env.MONGO_URI;
    if (!mongoUri) {
        console.error('❌ MONGO_URI not set in .env');
        process.exit(1);
    }

    try {
        await mongoose.connect(mongoUri);
        console.log('✅ Connected to MongoDB:', mongoose.connection.db.databaseName);
    } catch (err) {
        console.error('❌ MongoDB connection failed:', err.message);
        process.exit(1);
    }

    const mongoDb = mongoose.connection.db;

    // ---- Step 1: Migrate Users → Clients ----
    console.log('\n--- Step 1: Migrating Users → Clients ---');

    const usersCollection = mongoDb.collection('users');
    const users = await usersCollection.find({}).toArray();
    console.log(`Found ${users.length} users in MongoDB`);

    let migratedClients = 0;
    const apiKeyToClientId = {};

    for (const user of users) {
        try {
            const apiKey = user.apiKey;
            const apiKeyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
            // Generate a placeholder email since old system didn't require one
            const email = `migrated_${apiKey.substring(0, 8)}@snapid.local`;

            const id = await db.insert(
                `INSERT INTO clients (email, api_key, api_key_hash, name, status, created_at)
                 VALUES (?, ?, ?, ?, 'active', ?)
                 ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
                [email, apiKey, apiKeyHash, null, user.createdAt || new Date()]
            );

            apiKeyToClientId[apiKey] = id;
            migratedClients++;
        } catch (err) {
            console.warn(`  ⚠️ Skipping user ${user.apiKey}: ${err.message}`);
        }
    }
    console.log(`✅ Migrated ${migratedClients}/${users.length} users to clients`);

    // ---- Step 2: Migrate Images → Files ----
    console.log('\n--- Step 2: Migrating Images → Files ---');

    const imagesCollection = mongoDb.collection('images');
    const images = await imagesCollection.find({}).toArray();
    console.log(`Found ${images.length} images in MongoDB`);

    let migratedFiles = 0;
    let uploadedToGcs = 0;

    for (const img of images) {
        try {
            const clientId = apiKeyToClientId[img.uploaderApiKey];
            if (!clientId) {
                console.warn(`  ⚠️ No client found for apiKey ${img.uploaderApiKey}, skipping image ${img.filename}`);
                continue;
            }

            const fileUuid = crypto.randomUUID();
            const ext = path.extname(img.originalName || img.filename || '.jpg').toLowerCase();
            const apiKeyHash = crypto.createHash('sha256').update(img.uploaderApiKey).digest('hex').substring(0, 16);
            const storagePath = `${apiKeyHash}/images/${fileUuid}${ext}`;
            let publicUrl = img.url || '';

            // Try to upload to GCS if local file exists
            if (gcsOk) {
                const localPath = path.resolve(img.path);
                if (fs.existsSync(localPath)) {
                    try {
                        const buffer = fs.readFileSync(localPath);
                        const mimeType = getMimeFromExt(ext);
                        await gcs.uploadFile(buffer, storagePath, mimeType, {
                            originalName: img.originalName,
                            uuid: fileUuid,
                        });
                        publicUrl = `https://storage.googleapis.com/${gcs.bucketName}/${storagePath}`;
                        uploadedToGcs++;
                    } catch (gcsErr) {
                        console.warn(`  ⚠️ GCS upload failed for ${img.filename}: ${gcsErr.message}`);
                    }
                } else {
                    console.warn(`  ⚠️ Local file not found: ${localPath}`);
                }
            }

            await db.insert(
                `INSERT INTO files 
                 (client_id, uuid, original_name, storage_path, mime_type, category, size_bytes, public_url, visibility, expires_at, created_at)
                 VALUES (?, ?, ?, ?, ?, 'image', 0, ?, 'public', ?, ?)`,
                [
                    clientId,
                    fileUuid,
                    img.originalName || img.filename,
                    storagePath,
                    getMimeFromExt(ext),
                    publicUrl,
                    img.expireAt || null,
                    img.createdAt || new Date(),
                ]
            );

            migratedFiles++;
        } catch (err) {
            console.warn(`  ⚠️ Skipping image ${img._id}: ${err.message}`);
        }
    }

    console.log(`✅ Migrated ${migratedFiles}/${images.length} images to files`);
    if (gcsOk) {
        console.log(`☁️  Uploaded ${uploadedToGcs} files to GCS`);
    }

    // ---- Summary ----
    console.log('\n=== Migration Summary ===');
    console.log(`Clients: ${migratedClients}/${users.length}`);
    console.log(`Files:   ${migratedFiles}/${images.length}`);
    console.log(`GCS:     ${uploadedToGcs} uploaded`);
    console.log('\n✅ Migration complete!');
    console.log('\nNext steps:');
    console.log('  1. Verify data in MySQL: mysql -u snapid_user -p snapid_db -e "SELECT COUNT(*) FROM clients; SELECT COUNT(*) FROM files;"');
    console.log('  2. Update migrated client emails to real ones');
    console.log('  3. Assign plans to migrated clients');
    console.log('  4. Remove mongoose from package.json: npm uninstall mongoose');
    console.log('  5. Remove old MongoDB container if no longer needed');

    await mongoose.disconnect();
    await db.closePool();
}

function getMimeFromExt(ext) {
    const map = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.svg': 'image/svg+xml',
        '.bmp': 'image/bmp',
        '.tiff': 'image/tiff',
    };
    return map[ext.toLowerCase()] || 'application/octet-stream';
}

migrate().catch(err => {
    console.error('❌ Migration failed:', err);
    process.exit(1);
});
