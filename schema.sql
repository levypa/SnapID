-- Garantir charset UTF-8 na sessão do cliente MySQL
SET NAMES utf8mb4;
SET CHARACTER SET utf8mb4;

-- ================================================
-- SnapID v2 - Schema MySQL 8.0
-- Sistema de armazenamento unificado de arquivos
-- ================================================

CREATE DATABASE IF NOT EXISTS snapid_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE snapid_db;

-- -----------------------------------------------
-- 1. Tabela de Clientes
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS clients (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(100) NOT NULL UNIQUE,
    api_key VARCHAR(64) NOT NULL UNIQUE,
    api_key_hash VARCHAR(255) NOT NULL,
    slug VARCHAR(50) UNIQUE DEFAULT NULL,
    name VARCHAR(100) DEFAULT NULL,
    document_number VARCHAR(20) DEFAULT NULL,
    whatsapp VARCHAR(20) DEFAULT NULL,
    zip_code VARCHAR(20) DEFAULT NULL,
    street_name VARCHAR(150) DEFAULT NULL,
    street_number VARCHAR(20) DEFAULT NULL,
    neighborhood VARCHAR(100) DEFAULT NULL,
    city VARCHAR(100) DEFAULT NULL,
    federal_unit VARCHAR(2) DEFAULT NULL,
    status ENUM('active', 'suspended', 'cancelled') DEFAULT 'active',
    is_admin BOOLEAN DEFAULT FALSE,
    trial_used BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_api_key (api_key),
    INDEX idx_api_key_hash (api_key_hash),
    INDEX idx_email (email),
    INDEX idx_status (status)
) ENGINE=InnoDB;

-- -----------------------------------------------
-- 2. Tabela de Planos de Assinatura
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS plans (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,
    slug VARCHAR(50) NOT NULL UNIQUE,
    storage_limit_bytes BIGINT NOT NULL,
    monthly_price DECIMAL(10,2) NOT NULL,
    annual_price DECIMAL(10,2) NOT NULL,
    is_custom BOOLEAN DEFAULT FALSE,
    is_recommended BOOLEAN DEFAULT FALSE,
    is_trial BOOLEAN DEFAULT FALSE,
    is_active BOOLEAN DEFAULT TRUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_slug (slug),
    INDEX idx_active (is_active)
) ENGINE=InnoDB;

-- Planos padrão
INSERT INTO plans (name, slug, storage_limit_bytes, monthly_price, annual_price, is_recommended, is_trial, is_active) VALUES
    ('Trial Grátis',          'trial',          2147483648,    0.00,    0.00, FALSE, TRUE,  TRUE),
    ('Developer (Test)',      'developer',      512000000,     5.00,   50.00, FALSE, FALSE, FALSE),
    ('Micro',                 'micro',          21474836480,  37.14,  371.40, FALSE, FALSE, TRUE),
    ('Starter',               'starter',        85899345920, 106.20, 1062.00, TRUE,  FALSE, TRUE),
    ('Professional',          'professional',   214748364800, 265.50, 2655.00, FALSE, FALSE, TRUE),
    ('Business',              'business',       515396075520, 690.58, 6905.80, FALSE, FALSE, TRUE),
    ('Enterprise',            'enterprise',     1099511627776, 1381.16, 13811.60, FALSE, FALSE, TRUE)
ON DUPLICATE KEY UPDATE
    name = VALUES(name),
    is_trial = VALUES(is_trial),
    is_active = VALUES(is_active);

-- -----------------------------------------------
-- 3. Tabela de Assinaturas
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS subscriptions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    plan_id INT NOT NULL,
    billing_cycle ENUM('monthly', 'annual') NOT NULL DEFAULT 'monthly',
    status ENUM('active', 'trial', 'grace_readonly', 'paywall_locked', 'pending_payment', 'past_due', 'cancelled', 'expired') DEFAULT 'pending_payment',
    is_trial BOOLEAN DEFAULT FALSE,
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    grace_ends_at DATETIME DEFAULT NULL,
    lock_ends_at DATETIME DEFAULT NULL,
    cancelled_at DATETIME DEFAULT NULL,
    delinquency_emails_sent TINYINT NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE RESTRICT,
    INDEX idx_client (client_id),
    INDEX idx_status (status),
    INDEX idx_expires (expires_at)
) ENGINE=InnoDB;

-- -----------------------------------------------
-- 4. Tabela de Álbuns/Pastas Virtuais
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS albums (
    id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(255) DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    INDEX idx_client (client_id),
    UNIQUE KEY uk_client_album (client_id, name)
) ENGINE=InnoDB;

-- -----------------------------------------------
-- 5. Tabela de Arquivos
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS files (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    album_id INT DEFAULT NULL,
    uuid VARCHAR(36) NOT NULL UNIQUE,
    slug VARCHAR(255) DEFAULT NULL,
    original_name VARCHAR(255) NOT NULL,
    storage_path VARCHAR(500) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    category ENUM('image', 'video', 'audio', 'document', 'other') NOT NULL,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    public_url VARCHAR(512) DEFAULT NULL,
    protected_url VARCHAR(512) DEFAULT NULL,
    visibility ENUM('public', 'protected', 'private') DEFAULT 'public',
    is_deleted BOOLEAN DEFAULT FALSE,
    expires_at DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE SET NULL,
    INDEX idx_client (client_id),
    INDEX idx_album (album_id),
    INDEX idx_uuid (uuid),
    INDEX idx_category (category),
    INDEX idx_mime (mime_type),
    INDEX idx_visibility (visibility),
    INDEX idx_deleted (is_deleted),
    INDEX idx_expires (expires_at),
    INDEX idx_created (created_at),
    INDEX idx_client_category (client_id, category),
    INDEX idx_client_deleted (client_id, is_deleted),
    UNIQUE KEY uk_client_file_slug (client_id, slug)
) ENGINE=InnoDB;

-- -----------------------------------------------
-- 6. Tabela de Logs de Acesso
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS file_access_logs (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    file_id BIGINT NOT NULL,
    ip_address VARCHAR(45) DEFAULT NULL,
    user_agent VARCHAR(255) DEFAULT NULL,
    access_type ENUM('view', 'download', 'embed') DEFAULT 'view',
    accessed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE,
    INDEX idx_file (file_id),
    INDEX idx_accessed (accessed_at)
) ENGINE=InnoDB;

-- -----------------------------------------------
-- 7. Tabela de Estatísticas de Uso
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS usage_stats (
    id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    period_date DATE NOT NULL,
    storage_used_bytes BIGINT DEFAULT 0,
    files_count INT DEFAULT 0,
    bandwidth_bytes BIGINT DEFAULT 0,
    calculated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    UNIQUE KEY uk_client_period (client_id, period_date),
    INDEX idx_period (period_date)
) ENGINE=InnoDB;

-- -----------------------------------------------
-- 8. Tabela de Pagamentos (Mercado Pago)
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    subscription_id INT DEFAULT NULL,
    mp_payment_id VARCHAR(100) DEFAULT NULL,
    mp_preference_id VARCHAR(100) DEFAULT NULL,
    mp_status VARCHAR(50) DEFAULT NULL,
    amount DECIMAL(10,2) NOT NULL,
    currency VARCHAR(10) DEFAULT 'BRL',
    description VARCHAR(255) DEFAULT NULL,
    status ENUM('pending', 'approved', 'rejected', 'refunded', 'cancelled') DEFAULT 'pending',
    paid_at DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL,
    INDEX idx_client (client_id),
    INDEX idx_subscription (subscription_id),
    INDEX idx_mp_payment (mp_payment_id),
    INDEX idx_mp_preference (mp_preference_id),
    INDEX idx_status (status)
) ENGINE=InnoDB;

-- -----------------------------------------------
-- 9. Tabela de Mensagens do Admin (WhatsApp / E-mail)
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS admin_messages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    admin_id INT NOT NULL,
    sender_type ENUM('admin', 'client') NOT NULL DEFAULT 'admin',
    channel ENUM('email', 'whatsapp', 'system') NOT NULL,
    template_key VARCHAR(50) DEFAULT NULL,
    broadcast_id VARCHAR(36) DEFAULT NULL,
    subject VARCHAR(200) DEFAULT NULL,
    message TEXT NOT NULL,
    status ENUM('sent', 'opened', 'failed') DEFAULT 'sent',
    read_at DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    FOREIGN KEY (admin_id) REFERENCES clients(id) ON DELETE CASCADE,
    INDEX idx_client_created (client_id, created_at)
) ENGINE=InnoDB;
