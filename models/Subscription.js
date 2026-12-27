// ================================================
// SnapID - Subscription Model (MySQL)
// ================================================

const db = require('../config/database');

const DAY_MS = 24 * 60 * 60 * 1000;

const Subscription = {
    /**
     * Create a new paid subscription (pending_payment)
     * @param {Object} data
     * @returns {Promise<number>} Insert ID
     */
    async create(data) {
        const durationDays = data.billing_cycle === 'annual' ? 365 : 30;
        const expiresAt = new Date(Date.now() + durationDays * DAY_MS);
        const graceEndsAt = new Date(expiresAt.getTime() + 30 * DAY_MS);
        const lockEndsAt = new Date(expiresAt.getTime() + 60 * DAY_MS);

        return db.insert(
            `INSERT INTO subscriptions (client_id, plan_id, billing_cycle, status, is_trial, expires_at, grace_ends_at, lock_ends_at)
             VALUES (?, ?, ?, 'pending_payment', FALSE, ?, ?, ?)`,
            [data.client_id, data.plan_id, data.billing_cycle || 'monthly', expiresAt, graceEndsAt, lockEndsAt]
        );
    },

    /**
     * Create a 30-day free trial subscription and mark client.trial_used = TRUE
     * @param {number} clientId
     * @param {number} trialPlanId
     * @returns {Promise<number>} Insert ID
     */
    async createTrial(clientId, trialPlanId) {
        return db.transaction(async (conn) => {
            const now = Date.now();
            const expiresAt = new Date(now + 30 * DAY_MS);
            const graceEndsAt = new Date(now + 60 * DAY_MS);
            const lockEndsAt = new Date(now + 90 * DAY_MS);

            const [result] = await conn.execute(
                `INSERT INTO subscriptions (client_id, plan_id, billing_cycle, status, is_trial, started_at, expires_at, grace_ends_at, lock_ends_at)
                 VALUES (?, ?, 'monthly', 'trial', TRUE, NOW(), ?, ?, ?)`,
                [clientId, trialPlanId, expiresAt, graceEndsAt, lockEndsAt]
            );

            await conn.execute(
                'UPDATE clients SET trial_used = TRUE, updated_at = NOW() WHERE id = ?',
                [clientId]
            );

            return result.insertId;
        });
    },

    /**
     * Find active or trial subscription (valid for uploads/writes)
     * @param {number} clientId
     * @returns {Promise<Object|null>}
     */
    async findActiveByClient(clientId) {
        return db.queryOne(
            `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug,
                    p.storage_limit_bytes, p.monthly_price, p.annual_price,
                    p.is_recommended, p.is_trial AS plan_is_trial
             FROM subscriptions s
             JOIN plans p ON p.id = s.plan_id
             WHERE s.client_id = ?
               AND s.status IN ('active', 'trial')
               AND s.expires_at > NOW()
             ORDER BY s.status = 'active' DESC, s.created_at DESC
             LIMIT 1`,
            [clientId]
        );
    },

    /**
     * Find the latest relevant subscription for lifecycle state calculation
     * (active, trial, grace_readonly, paywall_locked, expired, past_due)
     * @param {number} clientId
     * @returns {Promise<Object|null>}
     */
    async findLatestRelevantByClient(clientId) {
        return db.queryOne(
            `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug,
                    p.storage_limit_bytes, p.monthly_price, p.annual_price,
                    p.is_recommended, p.is_trial AS plan_is_trial
             FROM subscriptions s
             JOIN plans p ON p.id = s.plan_id
             WHERE s.client_id = ?
               AND s.status IN ('active', 'trial', 'grace_readonly', 'paywall_locked', 'expired', 'past_due')
             ORDER BY
               FIELD(s.status, 'active', 'trial', 'grace_readonly', 'paywall_locked', 'expired', 'past_due'),
               s.created_at DESC
             LIMIT 1`,
            [clientId]
        );
    },

    /**
     * Compute real-time effective lifecycle state & permissions for a client.
     * Guarantees accurate access control even before the midnight cron runs.
     * @param {number} clientId
     * @returns {Promise<Object>}
     */
    async getEffectiveAccountState(clientId) {
        const sub = await this.findLatestRelevantByClient(clientId);

        if (!sub) {
            return {
                state: 'no_plan',
                subscription: null,
                is_trial: false,
                plan_name: null,
                plan_slug: null,
                billing_cycle: null,
                storage_limit_bytes: 0,
                days_remaining: 0,
                expires_at: null,
                grace_ends_at: null,
                lock_ends_at: null,
                permissions: {
                    can_upload: false,
                    can_write: false,
                    can_view_files: true,
                    can_download: true,
                    can_public_serve: true,
                    can_delete_account: true,
                    can_upgrade: true,
                },
            };
        }

        const now = Date.now();
        const expiresAt = new Date(sub.expires_at);
        const graceEndsAt = sub.grace_ends_at
            ? new Date(sub.grace_ends_at)
            : new Date(expiresAt.getTime() + 30 * DAY_MS);
        const lockEndsAt = sub.lock_ends_at
            ? new Date(sub.lock_ends_at)
            : new Date(expiresAt.getTime() + 60 * DAY_MS);

        let effectiveState;
        let daysRemaining = 0;

        if (sub.status === 'active' && now <= expiresAt.getTime()) {
            effectiveState = 'active';
            daysRemaining = Math.max(1, Math.ceil((expiresAt.getTime() - now) / DAY_MS));
        } else if (sub.status === 'trial' && now <= expiresAt.getTime()) {
            effectiveState = 'trial';
            daysRemaining = Math.max(1, Math.ceil((expiresAt.getTime() - now) / DAY_MS));
        } else if (sub.status !== 'paywall_locked' && now <= graceEndsAt.getTime()) {
            effectiveState = 'grace_readonly';
            daysRemaining = Math.max(1, Math.ceil((graceEndsAt.getTime() - now) / DAY_MS));
        } else {
            effectiveState = 'paywall_locked';
            daysRemaining = Math.max(0, Math.ceil((lockEndsAt.getTime() - now) / DAY_MS));
        }

        const isFullAccess = effectiveState === 'active' || effectiveState === 'trial';
        const isReadOnly = effectiveState === 'grace_readonly';

        return {
            state: effectiveState,
            subscription: sub,
            is_trial: Boolean(sub.is_trial || sub.plan_is_trial),
            plan_id: sub.plan_id,
            plan_name: sub.plan_name,
            plan_slug: sub.plan_slug,
            billing_cycle: sub.billing_cycle,
            storage_limit_bytes: Number(sub.storage_limit_bytes),
            days_remaining: daysRemaining,
            started_at: sub.started_at,
            expires_at: expiresAt.toISOString(),
            grace_ends_at: graceEndsAt.toISOString(),
            lock_ends_at: lockEndsAt.toISOString(),
            permissions: {
                can_upload: isFullAccess,
                can_write: isFullAccess,
                can_view_files: isFullAccess || isReadOnly,
                can_download: isFullAccess || isReadOnly,
                can_public_serve: isFullAccess || isReadOnly,
                can_delete_account: true,
                can_upgrade: true,
            },
        };
    },

    /**
     * Find active, trial, OR pending_payment subscription for a client.
     * @param {number} clientId
     * @returns {Promise<Object|null>}
     */
    async findActiveOrPendingByClient(clientId) {
        return db.queryOne(
            `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug,
                    p.storage_limit_bytes, p.monthly_price, p.annual_price,
                    p.is_recommended, p.is_trial AS plan_is_trial
             FROM subscriptions s
             JOIN plans p ON p.id = s.plan_id
             WHERE s.client_id = ? AND s.status IN ('active', 'trial', 'pending_payment')
             ORDER BY FIELD(s.status, 'active', 'trial', 'pending_payment'), s.created_at DESC
             LIMIT 1`,
            [clientId]
        );
    },

    /**
     * Check if client has ever had any subscription
     * @param {number} clientId
     * @returns {Promise<boolean>}
     */
    async hasAnySubscription(clientId) {
        const row = await db.queryOne(
            'SELECT COUNT(*) AS total FROM subscriptions WHERE client_id = ?',
            [clientId]
        );
        return row ? row.total > 0 : false;
    },

    /**
     * Cancel a subscription
     * @param {number} subscriptionId
     * @returns {Promise<number>}
     */
    async cancel(subscriptionId) {
        return db.execute(
            `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW() WHERE id = ?`,
            [subscriptionId]
        );
    },

    /**
     * Upgrade/downgrade: cancel pending_payment subs and create a new pending_payment subscription
     * @param {number} clientId
     * @param {number} newPlanId
     * @param {string} billingCycle
     * @returns {Promise<number>} New subscription ID
     */
    async changePlan(clientId, newPlanId, billingCycle = 'monthly') {
        return db.transaction(async (conn) => {
            await conn.execute(
                `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW()
                 WHERE client_id = ? AND status = 'pending_payment'`,
                [clientId]
            );

            const durationDays = billingCycle === 'annual' ? 365 : 30;
            const expiresAt = new Date(Date.now() + durationDays * DAY_MS);
            const graceEndsAt = new Date(expiresAt.getTime() + 30 * DAY_MS);
            const lockEndsAt = new Date(expiresAt.getTime() + 60 * DAY_MS);

            const [result] = await conn.execute(
                `INSERT INTO subscriptions (client_id, plan_id, billing_cycle, status, is_trial, expires_at, grace_ends_at, lock_ends_at)
                 VALUES (?, ?, ?, 'pending_payment', FALSE, ?, ?, ?)`,
                [clientId, newPlanId, billingCycle, expiresAt, graceEndsAt, lockEndsAt]
            );

            return result.insertId;
        });
    },

    /**
     * Activate a paid subscription (called from webhook, transparent checkout, or status polling).
     * Cancels prior active/trial/grace/paywall subscriptions for the client and unlocks the account.
     * @param {number} subscriptionId
     * @returns {Promise<boolean>} true if activated now, false if already active
     */
    async activatePaid(subscriptionId) {
        return db.transaction(async (conn) => {
            const [rows] = await conn.execute(
                'SELECT * FROM subscriptions WHERE id = ? FOR UPDATE',
                [subscriptionId]
            );
            const sub = rows[0];
            if (!sub || sub.status === 'active') {
                return false;
            }

            // Cancel any previous active/trial/grace/paywall/expired subscriptions for this client
            await conn.execute(
                `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW()
                 WHERE client_id = ? AND id != ?
                   AND status IN ('active', 'trial', 'grace_readonly', 'paywall_locked', 'expired', 'past_due')`,
                [sub.client_id, subscriptionId]
            );

            const durationDays = sub.billing_cycle === 'annual' ? 365 : 30;
            await conn.execute(
                `UPDATE subscriptions
                 SET status = 'active',
                     is_trial = FALSE,
                     started_at = NOW(),
                     expires_at = DATE_ADD(NOW(), INTERVAL ? DAY),
                     grace_ends_at = DATE_ADD(NOW(), INTERVAL ? DAY),
                     lock_ends_at = DATE_ADD(NOW(), INTERVAL ? DAY),
                     delinquency_emails_sent = 0
                 WHERE id = ?`,
                [durationDays, durationDays + 30, durationDays + 60, subscriptionId]
            );

            // Ensure client is active and trial_used is true
            await conn.execute(
                "UPDATE clients SET status = 'active', trial_used = TRUE, updated_at = NOW() WHERE id = ?",
                [sub.client_id]
            );

            return true;
        });
    },

    /**
     * Find active/trial subscriptions whose expires_at has passed (ready for grace_readonly)
     * @returns {Promise<Array>}
     */
    async findExpired() {
        return db.query(
            `SELECT s.*, c.email, c.name AS client_name
             FROM subscriptions s
             JOIN clients c ON c.id = s.client_id
             WHERE s.status IN ('active', 'trial') AND s.expires_at < NOW()`
        );
    },

    /**
     * Find grace_readonly subscriptions whose grace_ends_at has passed (ready for paywall_locked)
     * @returns {Promise<Array>}
     */
    async findGraceExpired() {
        return db.query(
            `SELECT s.*, c.email, c.name AS client_name
             FROM subscriptions s
             JOIN clients c ON c.id = s.client_id
             WHERE s.status IN ('grace_readonly', 'expired')
               AND COALESCE(s.grace_ends_at, DATE_ADD(s.expires_at, INTERVAL 30 DAY)) < NOW()`
        );
    },

    /**
     * Find paywall_locked subscriptions whose lock_ends_at has passed (ready for Day 90 cleanup)
     * @returns {Promise<Array>}
     */
    async findPaywallExpired() {
        return db.query(
            `SELECT s.*, c.email, c.name AS client_name
             FROM subscriptions s
             JOIN clients c ON c.id = s.client_id
             WHERE s.status = 'paywall_locked'
               AND c.status = 'active'
               AND COALESCE(s.lock_ends_at, DATE_ADD(s.expires_at, INTERVAL 60 DAY)) < NOW()`
        );
    },

    /**
     * Transition subscription to grace_readonly
     * @param {number} subscriptionId
     * @returns {Promise<number>}
     */
    async markGraceReadOnly(subscriptionId) {
        return db.execute(
            `UPDATE subscriptions
             SET status = 'grace_readonly',
                 grace_ends_at = COALESCE(grace_ends_at, DATE_ADD(expires_at, INTERVAL 30 DAY)),
                 lock_ends_at = COALESCE(lock_ends_at, DATE_ADD(expires_at, INTERVAL 60 DAY))
             WHERE id = ?`,
            [subscriptionId]
        );
    },

    /**
     * Transition subscription to paywall_locked
     * @param {number} subscriptionId
     * @returns {Promise<number>}
     */
    async markPaywallLocked(subscriptionId) {
        return db.execute(
            `UPDATE subscriptions
             SET status = 'paywall_locked',
                 lock_ends_at = COALESCE(lock_ends_at, DATE_ADD(expires_at, INTERVAL 60 DAY))
             WHERE id = ?`,
            [subscriptionId]
        );
    },

    /**
     * Mark subscription as expired (legacy helper)
     * @param {number} subscriptionId
     * @returns {Promise<number>}
     */
    async expire(subscriptionId) {
        return this.markGraceReadOnly(subscriptionId);
    },

    /**
     * Get subscription history for a client
     * @param {number} clientId
     * @returns {Promise<Array>}
     */
    async getHistory(clientId) {
        return db.query(
            `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug, p.storage_limit_bytes, p.is_trial AS plan_is_trial
             FROM subscriptions s
             JOIN plans p ON p.id = s.plan_id
             WHERE s.client_id = ?
             ORDER BY s.created_at DESC`,
            [clientId]
        );
    },

    /**
     * Get the storage limit for a client
     * @param {number} clientId
     * @returns {Promise<number>}
     */
    async getStorageLimit(clientId) {
        const sub = await this.findActiveByClient(clientId);
        return sub ? Number(sub.storage_limit_bytes) : 0;
    },
};

module.exports = Subscription;
