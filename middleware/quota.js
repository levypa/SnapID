// ================================================
// SnapID - Quota Middleware
// Verifies account state and storage quota before upload
// ================================================

const fs = require('fs');
const File = require('../models/File');
const Subscription = require('../models/Subscription');

function cleanupTempFile(req) {
    if (req.file && req.file.path && fs.existsSync(req.file.path)) {
        try {
            fs.unlinkSync(req.file.path);
        } catch { /* ignore */ }
    }
}

/**
 * Middleware to check if client has write access and storage quota available.
 * Must be used AFTER auth middleware (req.client must exist).
 * Attaches req.quota and req.accountState with usage info.
 */
async function checkQuota(req, res, next) {
    try {
        const client = req.client;
        if (!client) {
            cleanupTempFile(req);
            return res.status(401).json({ success: false, error: 'Autenticação obrigatória' });
        }

        const accountState = req.accountState || await Subscription.getEffectiveAccountState(client.id);
        req.accountState = accountState;

        if (accountState.state === 'grace_readonly') {
            cleanupTempFile(req);
            return res.status(403).json({
                success: false,
                code: 'ACCOUNT_READONLY',
                error: 'Sua conta está em modo somente leitura. Contrate um plano para voltar a enviar arquivos.',
                grace_ends_at: accountState.grace_ends_at,
            });
        }

        if (accountState.state === 'paywall_locked') {
            cleanupTempFile(req);
            return res.status(402).json({
                success: false,
                code: 'ACCOUNT_LOCKED',
                error: 'Sua conta está bloqueada. Contrate um plano para desbloquear o envio de arquivos.',
                lock_ends_at: accountState.lock_ends_at,
            });
        }

        if (!accountState.permissions.can_upload || !accountState.subscription) {
            cleanupTempFile(req);
            return res.status(403).json({
                success: false,
                code: 'NO_SUBSCRIPTION',
                error: 'Nenhuma assinatura ou teste grátis ativo. Ative seu período de teste ou assine um plano.',
            });
        }

        const subscription = accountState.subscription;
        const storageUsed = await File.getStorageUsed(client.id);
        const storageLimit = Number(subscription.storage_limit_bytes);
        const storageAvailable = storageLimit - storageUsed;

        req.quota = {
            subscription,
            storageUsed,
            storageLimit,
            storageAvailable,
            usagePercent: storageLimit > 0 ? Math.round((storageUsed / storageLimit) * 100) : 0,
        };

        if (req.file) {
            if (req.file.size > storageAvailable) {
                cleanupTempFile(req);
                return res.status(403).json({
                    success: false,
                    error: 'Cota de armazenamento excedida. Faça upgrade do seu plano.',
                    code: 'QUOTA_EXCEEDED',
                    details: {
                        plan: subscription.plan_name,
                        storage_limit: formatBytes(storageLimit),
                        storage_used: formatBytes(storageUsed),
                        storage_available: formatBytes(Math.max(0, storageAvailable)),
                        file_size: formatBytes(req.file.size),
                    },
                });
            }
        } else if (req.body && req.body.file_size) {
            const requestedSize = Number(req.body.file_size);
            if (requestedSize > storageAvailable) {
                return res.status(403).json({
                    success: false,
                    error: 'Cota de armazenamento excedida para o tamanho deste arquivo. Faça upgrade do seu plano.',
                    code: 'QUOTA_EXCEEDED',
                    details: {
                        plan: subscription.plan_name,
                        storage_limit: formatBytes(storageLimit),
                        storage_used: formatBytes(storageUsed),
                        storage_available: formatBytes(Math.max(0, storageAvailable)),
                        file_size: formatBytes(requestedSize),
                    },
                });
            }
        }

        next();
    } catch (err) {
        cleanupTempFile(req);
        console.error('Quota check error:', err);
        res.status(500).json({ success: false, error: 'Falha ao verificar cota de armazenamento' });
    }
}

function formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 Bytes';
    const units = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + ' ' + units[i];
}

module.exports = checkQuota;
