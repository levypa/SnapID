-- ================================================
-- SnapID — Manual SQL Reference: Free 30-Day Trial & Lifecycle
-- NOTE: These migrations now run AUTOMATICALLY and safely on server
-- startup via `config/migrations.js` (or `npm run migrate:db`),
-- using INFORMATION_SCHEMA checks and GET_LOCK() for zero data loss.
--
-- This SQL file is provided only as a pure MySQL 8.0+ manual fallback.
-- ================================================

SET NAMES utf8mb4;

-- 1. Clients: add trial_used if missing
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'trial_used');
SET @sql := IF(@col = 0, 'ALTER TABLE clients ADD COLUMN trial_used BOOLEAN NOT NULL DEFAULT FALSE AFTER is_admin', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Plans: add is_trial if missing
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'plans' AND COLUMN_NAME = 'is_trial');
SET @sql := IF(@col = 0, 'ALTER TABLE plans ADD COLUMN is_trial BOOLEAN NOT NULL DEFAULT FALSE AFTER is_recommended', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Soft-deactivate Developer (Test (never deleted, preserving all FKs)
UPDATE plans SET name = 'Developer (Test)', is_active = FALSE WHERE slug = 'developer';

-- Upsert Trial Grátis (2 GB)
INSERT INTO plans (name, slug, storage_limit_bytes, monthly_price, annual_price, is_custom, is_recommended, is_trial, is_active)
VALUES ('Trial Grátis', 'trial', 2147483648, 0.00, 0.00, FALSE, FALSE, TRUE, TRUE)
ON DUPLICATE KEY UPDATE
    name = 'Trial Grátis',
    storage_limit_bytes = 2147483648,
    monthly_price = 0.00,
    annual_price = 0.00,
    is_trial = TRUE,
    is_active = TRUE;

-- 3. Subscriptions: expand status ENUM (preserving all existing values)
ALTER TABLE subscriptions
    MODIFY COLUMN status ENUM(
        'active',
        'trial',
        'grace_readonly',
        'paywall_locked',
        'pending_payment',
        'past_due',
        'cancelled',
        'expired'
    ) DEFAULT 'pending_payment';

-- Add lifecycle columns safely if missing
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'is_trial');
SET @sql := IF(@col = 0, 'ALTER TABLE subscriptions ADD COLUMN is_trial BOOLEAN NOT NULL DEFAULT FALSE AFTER status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'grace_ends_at');
SET @sql := IF(@col = 0, 'ALTER TABLE subscriptions ADD COLUMN grace_ends_at DATETIME DEFAULT NULL AFTER expires_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'lock_ends_at');
SET @sql := IF(@col = 0, 'ALTER TABLE subscriptions ADD COLUMN lock_ends_at DATETIME DEFAULT NULL AFTER grace_ends_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'delinquency_emails_sent');
SET @sql := IF(@col = 0, 'ALTER TABLE subscriptions ADD COLUMN delinquency_emails_sent TINYINT NOT NULL DEFAULT 0 AFTER cancelled_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Safe non-destructive backfill
UPDATE clients c
SET c.trial_used = TRUE
WHERE c.trial_used = FALSE
  AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.client_id = c.id);

UPDATE subscriptions
SET grace_ends_at = COALESCE(grace_ends_at, DATE_ADD(expires_at, INTERVAL 30 DAY)),
    lock_ends_at  = COALESCE(lock_ends_at,  DATE_ADD(expires_at, INTERVAL 60 DAY))
WHERE grace_ends_at IS NULL OR lock_ends_at IS NULL;
