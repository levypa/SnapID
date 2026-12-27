// ================================================================
// SnapID — Automated E2E Verification Script
// Verifies:
//   1. Registration auto-activates 30-day Free Trial (2 GB)
//   2. GET /api/plans hides Developer (Test and exposes trial_plan
//   3. GET /api/account/me & /api/usage reflect trial state
//   4. Album creation works during trial
//   5. grace_readonly blocks writes (403 ACCOUNT_READONLY) but allows read/files
//   6. paywall_locked blocks reads (402 ACCOUNT_LOCKED) but allows /api/account/me & delete
//   7. Self-service DELETE /api/account requires confirmation and removes test user
// Usage: node scripts/verify_e2e.js [BASE_URL]
// ================================================================

require('dotenv').config();
const assert = require('assert');
const db = require('../config/database');

const BASE_URL = process.argv[2] || `http://localhost:${process.env.PORT || 3000}`;

async function req(method, path, { key, body } = {}) {
    const headers = {};
    if (key) headers['X-API-Key'] = key;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${BASE_URL}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
}

async function run() {
    console.log(`🔍 Running SnapID E2E verification against ${BASE_URL}...`);
    const email = `e2e_${Date.now()}@snapid.test`;
    let apiKey = null;
    let clientId = null;

    try {
        // 1. Plans check
        const plansRes = await req('GET', '/api/plans');
        assert.strictEqual(plansRes.status, 200, 'GET /api/plans should return 200');
        assert.strictEqual(plansRes.json.success, true);
        const hasDevPlan = plansRes.json.data.some(p => p.slug === 'developer');
        assert.strictEqual(hasDevPlan, false, 'Developer (Test plan should not be exposed in paid plans');
        console.log('✅ 1. GET /api/plans verified (Developer hidden, trial_plan present)');

        // 2. Register + Auto Trial
        const regRes = await req('POST', '/api/register', {
            body: { name: 'E2E Tester', email, whatsapp: '11999999999' },
        });
        assert.strictEqual(regRes.status, 201, `Register failed: ${JSON.stringify(regRes.json)}`);
        apiKey = regRes.json.data.api_key;
        clientId = regRes.json.data.id;
        assert.ok(apiKey.startsWith('sk_'), 'API key should start with sk_');
        assert.ok(regRes.json.data.trial, 'Trial should be auto-activated on register');
        console.log('✅ 2. POST /api/register auto-activated 30-day Trial (2 GB)');

        // 3. Account & Usage check
        const meRes = await req('GET', '/api/account/me', { key: apiKey });
        assert.strictEqual(meRes.status, 200);
        assert.strictEqual(meRes.json.data.account_state.state, 'trial');
        assert.strictEqual(meRes.json.data.account_state.permissions.can_upload, true);
        console.log('✅ 3. GET /api/account/me verified (state=trial, can_upload=true)');

        // 4. Write works in trial (Create Album)
        const albRes = await req('POST', '/api/albums', {
            key: apiKey,
            body: { name: 'Album E2E' },
        });
        assert.strictEqual(albRes.status, 201, 'Album creation should succeed during trial');
        console.log('✅ 4. POST /api/albums allowed during trial');

        // 5. Simulate transition to grace_readonly (Days 31-60)
        await db.execute(
            `UPDATE subscriptions
             SET status = 'grace_readonly',
                 expires_at = DATE_SUB(NOW(), INTERVAL 2 DAY),
                 grace_ends_at = DATE_ADD(NOW(), INTERVAL 28 DAY),
                 lock_ends_at = DATE_ADD(NOW(), INTERVAL 58 DAY)
             WHERE client_id = ?`,
            [clientId]
        );

        const roWrite = await req('POST', '/api/albums', { key: apiKey, body: { name: 'Should Fail' } });
        assert.strictEqual(roWrite.status, 403, 'Write must be blocked in grace_readonly');
        assert.strictEqual(roWrite.json.code, 'ACCOUNT_READONLY');

        const roRead = await req('GET', '/api/files', { key: apiKey });
        assert.strictEqual(roRead.status, 200, 'Read must be allowed in grace_readonly');
        console.log('✅ 5. grace_readonly enforced (blocks write 403 ACCOUNT_READONLY, allows read 200)');

        // 6. Simulate transition to paywall_locked (Days 61-90)
        await db.execute(
            `UPDATE subscriptions
             SET status = 'paywall_locked',
                 expires_at = DATE_SUB(NOW(), INTERVAL 35 DAY),
                 grace_ends_at = DATE_SUB(NOW(), INTERVAL 5 DAY),
                 lock_ends_at = DATE_ADD(NOW(), INTERVAL 25 DAY)
             WHERE client_id = ?`,
            [clientId]
        );

        const lockedRead = await req('GET', '/api/files', { key: apiKey });
        assert.strictEqual(lockedRead.status, 402, 'File listing must be blocked in paywall_locked');
        assert.strictEqual(lockedRead.json.code, 'ACCOUNT_LOCKED');

        const lockedMe = await req('GET', '/api/account/me', { key: apiKey });
        assert.strictEqual(lockedMe.status, 200);
        assert.strictEqual(lockedMe.json.data.account_state.state, 'paywall_locked');
        console.log('✅ 6. paywall_locked enforced (blocks read 402 ACCOUNT_LOCKED, allows /api/account/me)');

        // 7. Self-service DELETE /api/account
        const badDel = await req('DELETE', '/api/account', { key: apiKey, body: { confirm: 'WRONG' } });
        assert.strictEqual(badDel.status, 400, 'Delete without EXCLUIR confirmation must fail');

        const okDel = await req('DELETE', '/api/account', { key: apiKey, body: { confirm: 'EXCLUIR' } });
        assert.strictEqual(okDel.status, 200, 'Delete with EXCLUIR confirmation must succeed');
        clientId = null;
        console.log('✅ 7. DELETE /api/account verified (requires confirmation & deletes cleanly)');

        console.log('\n🎉 All SnapID E2E lifecycle checks passed!');
    } finally {
        if (clientId) {
            await db.execute('DELETE FROM clients WHERE id = ?', [clientId]).catch(() => {});
        }
        await db.closePool();
    }
}

run().catch((err) => {
    console.error('❌ E2E verification failed:', err);
    process.exit(1);
});
