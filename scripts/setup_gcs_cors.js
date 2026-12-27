// ================================================
// SnapID - Configure GCS CORS
// Run this script to allow browser direct uploads
// ================================================

require('dotenv').config({ path: '../.env' });
const { Storage } = require('@google-cloud/storage');
const path = require('path');

async function setupCors() {
    console.log('Configuring CORS for GCS Bucket...');
    
    // Initialize GCS
    const storage = new Storage({
        projectId: process.env.GOOGLE_CLOUD_PROJECT_ID,
        keyFilename: path.join(__dirname, '..', process.env.GOOGLE_CLOUD_KEYFILE || 'snapid.json'),
    });

    const bucketName = process.env.GOOGLE_CLOUD_BUCKET_NAME || 'snapid';
    
    try {
        await storage.bucket(bucketName).setCorsConfiguration([
            {
                maxAgeSeconds: 3600,
                method: ['GET', 'PUT', 'POST', 'OPTIONS'],
                origin: ['*'], // In production, restrict to allowed origins e.g. ['https://snapid.com.br']
                responseHeader: ['Content-Type', 'Access-Control-Allow-Origin', 'x-goog-resumable'],
            },
        ]);

        console.log(`✅ Successfully set CORS configuration for bucket: ${bucketName}`);
    } catch (err) {
        console.error('❌ Failed to set CORS configuration:', err.message);
    }
}

setupCors();
