-- ================================================
-- SnapID v2 - Migration: Add is_admin column
-- Run: mysql -u snapid_user -p snapid_db < scripts/migrate-add-admin.sql
-- ================================================

ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN DEFAULT FALSE AFTER status;
