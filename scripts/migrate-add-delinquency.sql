-- ================================================
-- SnapID — Migration: Add delinquency tracking
-- Adds column to track how many delinquency
-- emails have been sent to expired subscribers.
-- ================================================

ALTER TABLE subscriptions
  ADD COLUMN delinquency_emails_sent TINYINT NOT NULL DEFAULT 0 AFTER cancelled_at;
