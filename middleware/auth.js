// ================================================
// SnapID - Auth Middleware
// Validates API Key and attaches client to request
// ================================================

const Client = require('../models/Client');

/**
 * Middleware to authenticate requests via API Key.
 * Sets req.client with the authenticated client object.
 * API Key can be passed via:
 *   - Query parameter: ?key=sk_...
 *   - Request body: { key: "sk_..." }
 *   - Header: X-API-Key: sk_...
 */
async function authMiddleware(req, res, next) {
    try {
        const apiKey = req.query.key || req.body?.key || req.headers['x-api-key'];

        if (!apiKey) {
            return res.status(401).json({
                success: false,
                error: 'API Key obrigatória. Envie como query param (?key=), campo no body, ou header X-API-Key.',
                code: 'API_KEY_MISSING',
            });
        }

        const client = await Client.findByApiKey(apiKey);
        if (!client) {
            return res.status(401).json({
                success: false,
                error: 'API Key inválida, inativa ou Suspensa.',
                code: 'API_KEY_INVALID',
            });
        }

        req.client = client;
        req.apiKeyHash = Client.getApiKeyHash(apiKey);
        next();
    } catch (err) {
        console.error('Auth middleware error:', err);
        res.status(500).json({ success: false, error: 'Falha na autenticação' });
    }
}

module.exports = authMiddleware;
