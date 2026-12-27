// ================================================
// SnapID - Admin Auth Middleware
// Validates API Key AND checks admin privileges
// ================================================

const Client = require('../models/Client');

/**
 * Middleware to authenticate admin requests via API Key.
 * Requires the client to have is_admin = true.
 * API Key can be passed via:
 *   - Query parameter: ?key=sk_...
 *   - Request body: { key: "sk_..." }
 *   - Header: X-API-Key: sk_...
 */
async function adminAuthMiddleware(req, res, next) {
    try {
        const apiKey = req.query.key || req.body?.key || req.headers['x-api-key'];

        if (!apiKey) {
            return res.status(401).json({
                success: false,
                error: 'API Key obrigatória. Envie como query param (?key=), campo no body, ou header X-API-Key.',
                code: 'API_KEY_MISSING',
            });
        }

        // Use findByApiKeyAdmin to allow looking up admins even if they are not 'active' status
        const client = await Client.findByApiKeyAdmin(apiKey);
        if (!client) {
            return res.status(401).json({
                success: false,
                error: 'API Key inválida ou inativa.',
                code: 'API_KEY_INVALID',
            });
        }

        if (!client.is_admin) {
            return res.status(403).json({
                success: false,
                error: 'Acesso restrito a administradores.',
                code: 'ADMIN_REQUIRED',
            });
        }

        req.client = client;
        req.apiKeyHash = Client.getApiKeyHash(apiKey);
        next();
    } catch (err) {
        console.error('Admin auth middleware error:', err);
        res.status(500).json({ success: false, error: 'Falha na autenticação administrativa' });
    }
}

module.exports = adminAuthMiddleware;
