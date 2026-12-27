// ================================================================
// SnapID — Standalone Safe Migration Runner
// Usage: npm run migrate:db   (or: node scripts/run-migrations.js)
// Also runs automatically on server startup via server.js.
// ================================================================

require('dotenv').config();
const db = require('../config/database');
const { runAutoMigrations } = require('../config/migrations');

(async () => {
    try {
        const ok = await db.testConnection();
        if (!ok) {
            console.error('❌ Could not connect to MySQL. Check your .env settings.');
            process.exit(1);
        }
        await runAutoMigrations();
        await db.closePool();
        process.exit(0);
    } catch (err) {
        console.error('❌ Standalone migration failed:', err);
        await db.closePool().catch(() => {});
        process.exit(1);
    }
})();
