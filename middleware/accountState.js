// ================================================
// SnapID - Account Lifecycle State Middleware
// Enforces trial / active / grace_readonly / paywall_locked permissions
// ================================================

const Subscription = require('../models/Subscription');

/**
 * Attach effective account state to req.accountState
 */
async function attachAccountState(req, res, next) {
    try {
        if (!req.client) {
            return res.status(401).json({ success: false, error: 'Autenticação obrigatória' });
        }
        if (!req.accountState) {
            req.accountState = await Subscription.getEffectiveAccountState(req.client.id);
        }
        next();
    } catch (err) {
        console.error('attachAccountState error:', err);
        res.status(500).json({ success: false, error: 'Falha ao verificar status da conta' });
    }
}

/**
 * Require full write access (active or trial).
 * Blocks grace_readonly (403 ACCOUNT_READONLY), paywall_locked (402 ACCOUNT_LOCKED), no_plan (403 NO_SUBSCRIPTION).
 */
async function requireWriteAccess(req, res, next) {
    try {
        if (!req.client) {
            return res.status(401).json({ success: false, error: 'Autenticação obrigatória' });
        }
        if (!req.accountState) {
            req.accountState = await Subscription.getEffectiveAccountState(req.client.id);
        }

        const { state, grace_ends_at, lock_ends_at } = req.accountState;

        if (state === 'active' || state === 'trial') {
            return next();
        }

        if (state === 'grace_readonly') {
            return res.status(403).json({
                success: false,
                code: 'ACCOUNT_READONLY',
                error: 'Sua conta está em modo somente leitura (período de 30 dias após o vencimento). Você pode visualizar, baixar seus arquivos ou excluir sua conta. Contrate um plano para voltar a enviar arquivos e usar escrita na API.',
                grace_ends_at,
            });
        }

        if (state === 'paywall_locked') {
            return res.status(402).json({
                success: false,
                code: 'ACCOUNT_LOCKED',
                error: 'Sua conta está bloqueada por expiração do período de teste/assinatura. Contrate um plano para desbloquear o acesso aos seus arquivos ou exclua sua conta.',
                lock_ends_at,
            });
        }

        return res.status(403).json({
            success: false,
            code: 'NO_SUBSCRIPTION',
            error: 'Nenhuma assinatura ou período de teste ativo. Ative seu teste grátis ou contrate um plano.',
        });
    } catch (err) {
        console.error('requireWriteAccess error:', err);
        res.status(500).json({ success: false, error: 'Falha ao verificar permissões da conta' });
    }
}

/**
 * Require read access (active, trial, grace_readonly, or no_plan).
 * Blocks paywall_locked (402 ACCOUNT_LOCKED).
 */
async function requireReadAccess(req, res, next) {
    try {
        if (!req.client) {
            return res.status(401).json({ success: false, error: 'Autenticação obrigatória' });
        }
        if (!req.accountState) {
            req.accountState = await Subscription.getEffectiveAccountState(req.client.id);
        }

        if (req.accountState.state === 'paywall_locked') {
            return res.status(402).json({
                success: false,
                code: 'ACCOUNT_LOCKED',
                error: 'Sua conta está bloqueada. Seus dados continuam retidos temporariamente — contrate um plano para reativar ou exclua sua conta.',
                lock_ends_at: req.accountState.lock_ends_at,
            });
        }

        next();
    } catch (err) {
        console.error('requireReadAccess error:', err);
        res.status(500).json({ success: false, error: 'Falha ao verificar permissões da conta' });
    }
}

module.exports = {
    attachAccountState,
    requireWriteAccess,
    requireReadAccess,
};
