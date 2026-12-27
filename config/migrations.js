// ================================================================
// SnapID — Safe Automatic Database Migrations (Zero Data Loss)
//
// Safety guarantees for production MySQL 8.0+:
//   1. Uses MySQL GET_LOCK() to serialize concurrent startups (PM2 / Docker replicas).
//   2. Tracks applied migrations in `schema_migrations`.
//   3. Inspects INFORMATION_SCHEMA before every ALTER TABLE (no DROP/TRUNCATE/DELETE).
//   4. Preserves all existing ENUM values when expanding `subscriptions.status`.
//   5. Never deletes existing plans, clients, files, or subscriptions.
// ================================================================

const db = require('./database');

const LOCK_NAME = 'snapid_auto_migrate_v2';
const LOCK_TIMEOUT_SEC = 30;

/**
 * Check if a table exists in the active database
 */
async function tableExists(conn, tableName) {
    const [rows] = await conn.execute(
        `SELECT COUNT(*) AS cnt
         FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
        [tableName]
    );
    return rows[0].cnt > 0;
}

/**
 * Check if a column exists in the active database
 */
async function columnExists(conn, tableName, columnName) {
    const [rows] = await conn.execute(
        `SELECT COUNT(*) AS cnt
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = ?
           AND COLUMN_NAME = ?`,
        [tableName, columnName]
    );
    return rows[0].cnt > 0;
}

/**
 * Safely add a column only if it does not already exist
 */
async function addColumnIfMissing(conn, tableName, columnName, columnDefinition) {
    if (await columnExists(conn, tableName, columnName)) {
        return false;
    }
    await conn.query(`ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${columnDefinition}`);
    console.log(`  ➕ Added column ${tableName}.${columnName}`);
    return true;
}

/**
 * Safely expand an ENUM column while preserving EVERY existing value in production
 */
async function ensureEnumValues(conn, tableName, columnName, requiredValues, defaultValue) {
    const [rows] = await conn.execute(
        `SELECT COLUMN_TYPE
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = ?
           AND COLUMN_NAME = ?`,
        [tableName, columnName]
    );
    if (!rows.length) return false;

    const colType = rows[0].COLUMN_TYPE || '';
    const existingValues = [];
    const regex = /'([^']+)'/g;
    let match;
    while ((match = regex.exec(colType)) !== null) {
        existingValues.push(match[1]);
    }

    const missing = requiredValues.filter(v => !existingValues.includes(v));
    if (missing.length === 0) {
        return false;
    }

    // Union preserving all existing production values + adding missing ones
    const merged = Array.from(new Set([...existingValues, ...requiredValues]));
    const enumSql = merged.map(v => `'${v.replace(/'/g, "''")}'`).join(', ');
    await conn.query(
        `ALTER TABLE \`${tableName}\` MODIFY COLUMN \`${columnName}\` ENUM(${enumSql}) DEFAULT '${defaultValue}'`
    );
    console.log(`  🔄 Expanded ${tableName}.${columnName} ENUM with: ${missing.join(', ')}`);
    return true;
}

/**
 * Ordered list of additive, non-destructive migrations
 */
const MIGRATIONS = [
    {
        id: '2026_12_27_001_trial_and_lifecycle_columns',
        description: 'Add trial_used, plans.is_trial, subscriptions lifecycle columns & ENUM values',
        async up(conn) {
            // Ensure core tables exist before altering
            const hasClients = await tableExists(conn, 'clients');
            const hasPlans = await tableExists(conn, 'plans');
            const hasSubs = await tableExists(conn, 'subscriptions');

            if (!hasClients || !hasPlans || !hasSubs) {
                console.warn('⚠️ [Migrate] Core tables (clients/plans/subscriptions) not found yet. Skipping column migrations.');
                return;
            }

            // 1. clients.trial_used
            await addColumnIfMissing(
                conn,
                'clients',
                'trial_used',
                'BOOLEAN NOT NULL DEFAULT FALSE AFTER `is_admin`'
            );

            // 2. plans.is_trial
            await addColumnIfMissing(
                conn,
                'plans',
                'is_trial',
                'BOOLEAN NOT NULL DEFAULT FALSE AFTER `is_recommended`'
            );

            // 3. subscriptions.status ENUM expansion (preserves every existing value)
            await ensureEnumValues(
                conn,
                'subscriptions',
                'status',
                [
                    'active',
                    'trial',
                    'grace_readonly',
                    'paywall_locked',
                    'pending_payment',
                    'past_due',
                    'cancelled',
                    'expired',
                ],
                'pending_payment'
            );

            // 4. subscriptions lifecycle tracking columns
            await addColumnIfMissing(
                conn,
                'subscriptions',
                'is_trial',
                'BOOLEAN NOT NULL DEFAULT FALSE AFTER `status`'
            );
            await addColumnIfMissing(
                conn,
                'subscriptions',
                'grace_ends_at',
                'DATETIME DEFAULT NULL AFTER `expires_at`'
            );
            await addColumnIfMissing(
                conn,
                'subscriptions',
                'lock_ends_at',
                'DATETIME DEFAULT NULL AFTER `grace_ends_at`'
            );
            await addColumnIfMissing(
                conn,
                'subscriptions',
                'delinquency_emails_sent',
                'TINYINT NOT NULL DEFAULT 0 AFTER `cancelled_at`'
            );
        },
    },
    {
        id: '2026_12_27_002_seed_trial_plan_and_safe_backfill',
        description: 'Seed Trial Grátis (2 GB), deactivate public Developer (Test plan, backfill trial_used & grace dates',
        async up(conn) {
            if (!(await tableExists(conn, 'plans')) || !(await tableExists(conn, 'clients'))) {
                return;
            }

            // Soft-deactivate legacy Developer (Test plan (NEVER deleted, preserving all FK references)
            await conn.execute(
                `UPDATE plans
                 SET name = 'Developer (Test)', is_active = FALSE
                 WHERE slug = 'developer'`
            );

            // Upsert Trial Grátis (2 GB = 2,147,483,648 bytes)
            await conn.execute(
                `INSERT INTO plans (name, slug, storage_limit_bytes, monthly_price, annual_price, is_custom, is_recommended, is_trial, is_active)
                 VALUES ('Trial Grátis', 'trial', 2147483648, 0.00, 0.00, FALSE, FALSE, TRUE, TRUE)
                 ON DUPLICATE KEY UPDATE
                     name = 'Trial Grátis',
                     storage_limit_bytes = 2147483648,
                     monthly_price = 0.00,
                     annual_price = 0.00,
                     is_trial = TRUE,
                     is_active = TRUE`
            );

            // Mark existing clients who already had any subscription as trial_used = TRUE
            // Legacy accounts with ZERO subscriptions keep trial_used = FALSE so they can activate 30d free trial.
            await conn.execute(
                `UPDATE clients c
                 SET c.trial_used = TRUE
                 WHERE c.trial_used = FALSE
                   AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.client_id = c.id)`
            );

            // Non-destructive backfill of grace_ends_at & lock_ends_at only where NULL
            await conn.execute(
                `UPDATE subscriptions
                 SET grace_ends_at = COALESCE(grace_ends_at, DATE_ADD(expires_at, INTERVAL 30 DAY)),
                     lock_ends_at  = COALESCE(lock_ends_at,  DATE_ADD(expires_at, INTERVAL 60 DAY))
                 WHERE grace_ends_at IS NULL OR lock_ends_at IS NULL`
            );
        },
    },
    {
        id: '2026_12_27_003_create_admin_messages_table',
        description: 'Create admin_messages table to log admin WhatsApp and Email contacts',
        async up(conn) {
            if (!(await tableExists(conn, 'clients'))) {
                return;
            }
            await conn.query(`
                CREATE TABLE IF NOT EXISTS admin_messages (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    client_id INT NOT NULL,
                    admin_id INT NOT NULL,
                    channel ENUM('email', 'whatsapp') NOT NULL,
                    template_key VARCHAR(50) DEFAULT NULL,
                    subject VARCHAR(200) DEFAULT NULL,
                    message TEXT NOT NULL,
                    status ENUM('sent', 'opened', 'failed') DEFAULT 'sent',
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
                    FOREIGN KEY (admin_id) REFERENCES clients(id) ON DELETE CASCADE,
                    INDEX idx_client_created (client_id, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            `);
        },
    },
    {
        id: '2026_12_27_004_expand_admin_messages_for_inapp_and_replies',
        description: 'Add system channel, sender_type (admin/client), broadcast_id, and read_at to admin_messages',
        async up(conn) {
            if (!(await tableExists(conn, 'admin_messages'))) {
                return;
            }
            await ensureEnumValues(
                conn,
                'admin_messages',
                'channel',
                ['email', 'whatsapp', 'system'],
                'system'
            );
            await addColumnIfMissing(
                conn,
                'admin_messages',
                'sender_type',
                "ENUM('admin', 'client') NOT NULL DEFAULT 'admin' AFTER `admin_id`"
            );
            await addColumnIfMissing(
                conn,
                'admin_messages',
                'broadcast_id',
                'VARCHAR(36) DEFAULT NULL AFTER `template_key`'
            );
            await addColumnIfMissing(
                conn,
                'admin_messages',
                'read_at',
                'DATETIME DEFAULT NULL AFTER `status`'
            );
        },
    },
];

/**
 * Run all pending migrations safely under a MySQL advisory lock.
 * Safe to invoke on every server boot and across multiple replicas.
 * @returns {Promise<{applied: string[], skipped: string[]}>}
 */
async function runAutoMigrations() {
    const conn = await db.pool.getConnection();
    const applied = [];
    const skipped = [];
    let lockAcquired = false;

    try {
        const [lockRows] = await conn.execute('SELECT GET_LOCK(?, ?) AS got_lock', [LOCK_NAME, LOCK_TIMEOUT_SEC]);
        lockAcquired = lockRows[0] && Number(lockRows[0].got_lock) === 1;

        if (!lockAcquired) {
            console.warn('⚠️ [Migrate] Could not acquire migration lock within timeout; skipping on this instance.');
            return { applied, skipped };
        }

        // Ensure migration tracking table exists
        await conn.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                id VARCHAR(100) PRIMARY KEY,
                description VARCHAR(255) NOT NULL,
                applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);

        const [doneRows] = await conn.execute('SELECT id FROM schema_migrations');
        const doneSet = new Set(doneRows.map(r => r.id));

        for (const migration of MIGRATIONS) {
            if (doneSet.has(migration.id)) {
                skipped.push(migration.id);
                continue;
            }

            console.log(`🔧 [Migrate] Applying ${migration.id}: ${migration.description}`);
            await migration.up(conn);
            await conn.execute(
                'INSERT INTO schema_migrations (id, description) VALUES (?, ?)',
                [migration.id, migration.description]
            );
            applied.push(migration.id);
            console.log(`✅ [Migrate] Completed ${migration.id}`);
        }

        if (applied.length === 0) {
            console.log(`✅ [Migrate] Database schema is up to date (${skipped.length} migration(s) already applied).`);
        } else {
            console.log(`✅ [Migrate] Applied ${applied.length} new migration(s) with zero data loss.`);
        }

        return { applied, skipped };
    } catch (err) {
        console.error('❌ [Migrate] Migration error:', err.message);
        throw err;
    } finally {
        if (lockAcquired) {
            try {
                await conn.execute('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
            } catch { /* ignore */ }
        }
        conn.release();
    }
}

module.exports = {
    runAutoMigrations,
    MIGRATIONS,
};
