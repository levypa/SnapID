const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/database');
const { runAutoMigrations, MIGRATIONS } = require('../config/migrations');

describe('Auto-Migrations Safety & Idempotency', () => {
    it('applies all migrations once, preserves existing ENUM values, executes zero destructive SQL, and is idempotent', async () => {
        const applied = new Set();
        const cols = new Set(['clients.id', 'plans.id', 'subscriptions.id', 'admin_messages.id']);
        const enumTypes = {
            'subscriptions.status': "enum('active','pending_payment','past_due','cancelled','expired','legacy_prod')",
            'admin_messages.channel': "enum('email','whatsapp')",
        };
        const queries = [];
        let lockReleased = false;

        const fakeConn = {
            async execute(sql, params = []) {
                queries.push(sql.trim());
                if (sql.includes('GET_LOCK')) return [[{ got_lock: 1 }]];
                if (sql.includes('RELEASE_LOCK')) {
                    lockReleased = true;
                    return [[{ released: 1 }]];
                }
                if (sql.includes('FROM schema_migrations')) {
                    return [Array.from(applied).map(id => ({ id }))];
                }
                if (sql.includes('INSERT INTO schema_migrations')) {
                    applied.add(params[0]);
                    return [{ affectedRows: 1 }];
                }
                if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [[{ cnt: 1 }]];
                if (sql.includes('INFORMATION_SCHEMA.COLUMNS') && sql.includes('COLUMN_TYPE')) {
                    const key = `${params[0]}.${params[1]}`;
                    return [[{ COLUMN_TYPE: enumTypes[key] || '' }]];
                }
                if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
                    return [[{ cnt: cols.has(`${params[0]}.${params[1]}`) ? 1 : 0 }]];
                }
                return [{ affectedRows: 1 }];
            },
            async query(sql) {
                queries.push(sql.trim());
                const addM = sql.match(/ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/);
                if (addM) cols.add(`${addM[1]}.${addM[2]}`);
                if (sql.includes('MODIFY COLUMN `status`')) {
                    assert.ok(sql.includes('legacy_prod'), 'Must preserve existing production ENUM values');
                    assert.ok(sql.includes('trial') && sql.includes('grace_readonly') && sql.includes('paywall_locked'));
                }
                if (sql.includes('MODIFY COLUMN `channel`')) {
                    assert.ok(sql.includes('email') && sql.includes('whatsapp') && sql.includes('system'));
                }
                return [{}];
            },
            release() {},
        };

        const origGetConn = db.pool.getConnection.bind(db.pool);
        db.pool.getConnection = async () => fakeConn;

        try {
            const firstRun = await runAutoMigrations();
            assert.equal(firstRun.applied.length, MIGRATIONS.length);
            assert.equal(firstRun.skipped.length, 0);
            assert.equal(lockReleased, true, 'Advisory lock must always be released');

            const hasDestructive = queries.some(q => /^\s*(DROP|TRUNCATE|DELETE\s+FROM)\b/i.test(q));
            assert.equal(hasDestructive, false, 'Migrations must never run destructive SQL');

            const secondRun = await runAutoMigrations();
            assert.equal(secondRun.applied.length, 0, 'Second run must be idempotent');
            assert.equal(secondRun.skipped.length, MIGRATIONS.length);
        } finally {
            db.pool.getConnection = origGetConn;
        }
    });
});
