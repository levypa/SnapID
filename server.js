// ================================================
// SnapID v2 - Server
// API de armazenamento unificado de arquivos
// MySQL + Google Cloud Storage
// ================================================

require('dotenv').config();
const express = require('express');
const multer = require('multer');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const cron = require('node-cron');
const fs = require('fs');
const { ZipArchive } = require('archiver');

// Config
const db = require('./config/database');
const { runAutoMigrations } = require('./config/migrations');
const gcs = require('./config/storage');
const mp = require('./config/payment');

// Models
const Client = require('./models/Client');
const File = require('./models/File');
const Plan = require('./models/Plan');
const Subscription = require('./models/Subscription');
const Album = require('./models/Album');

// Middleware
const authMiddleware = require('./middleware/auth');
const checkQuota = require('./middleware/quota');
const { attachAccountState, requireWriteAccess, requireReadAccess } = require('./middleware/accountState');

// Utilities
const urlUtils = require('./utils/url');
const { isValidCpfCnpj, cleanDocument } = require('./utils/document');
const {
    sendApiKeyEmail,
    sendTrialEndingEmail,
    sendGracePeriodStartedEmail,
    sendPaywallLockedEmail,
    sendDelinquencyWarningEmail,
    sendFarewellEmail,
    sendPaymentConfirmedEmail,
    sendAdminCustomEmail,
} = require('./utils/email');
const { slugify } = require('./utils/slug');

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

// ---- Middleware ----
const allowedOrigins = process.env.ALLOWED_ORIGINS 
    ? process.env.ALLOWED_ORIGINS.split(',') 
    : [
        'https://snapid.com.br',
        'https://admin.snapid.com.br',
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://192.168.15.2:3000'
      ];

app.use(cors({
    origin: function (origin, callback) {
        // origin é indefinido em requisições server-to-server (cURL, Postman, backends de clientes)
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error('Bloqueado pela política de CORS do SnapID.'));
        }
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key']
}));
app.use(express.json());

// Force friendly URLs by removing .html from browser address bar
app.use((req, res, next) => {
    if (req.method === 'GET' && (req.path === '/upload' || req.path === '/upload.html')) {
        return res.redirect(301, '/dashboard#files');
    }
    if (req.path.endsWith('.html') && req.method === 'GET') {
        const newPath = req.path.slice(0, -5);
        const search = req.url.slice(req.path.length);
        return res.redirect(301, newPath + search);
    }
    next();
});
app.use(express.static('public', { extensions: ['html'] }));

// ---- Multer Config (Disk storage for large file support) ----
const uploadDir = path.join(__dirname, 'tmp_uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => {
            cb(null, uploadDir);
        },
        filename: (req, file, cb) => {
            cb(null, crypto.randomUUID() + path.extname(file.originalname));
        }
    }),
    limits: { fileSize: 10737418240 }, // 10GB max
    fileFilter: (req, file, cb) => {
        // Accept all file types defined in CATEGORY_MAP
        const category = gcs.getCategory(file.mimetype);
        const maxSize = gcs.getMaxSize(category);

        // Store category on file for later use
        file.category = category;
        file.maxSizeForCategory = maxSize;

        cb(null, true);
    },
});

// ---- Database Connection & Safe Auto-Migrations ----
(async () => {
    const dbReady = await db.testConnection();
    if (dbReady) {
        try {
            await runAutoMigrations();
        } catch (migErr) {
            console.error('❌ Auto-migration failed on startup:', migErr.message);
        }
    }
    await gcs.testStorageConnection();
})();

// ====================================================
// ROUTES
// ====================================================

// ---- 0. Healthcheck (Docker Swarm / Traefik / CI/CD Smoke Test) ----
app.get('/health', async (req, res) => {
    try {
        await db.queryOne('SELECT 1 AS ok');
        res.status(200).json({
            status: 'ok',
            service: 'snapid',
            database: 'connected',
            storage_auth: gcs.getCredentialsSource ? gcs.getCredentialsSource() : 'unknown',
            uptime_seconds: Math.round(process.uptime()),
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        res.status(503).json({
            status: 'degraded',
            service: 'snapid',
            database: 'disconnected',
            error: err.message,
            timestamp: new Date().toISOString(),
        });
    }
});

// ---- 1. Client Registration ----
app.post('/api/register', async (req, res) => {
    try {
        const { email, name, whatsapp } = req.body;

        if (!email || !email.includes('@')) {
            return res.status(400).json({
                success: false,
                error: 'Um e-mail válido é obrigatório.',
            });
        }

        if (!name || !name.trim()) {
            return res.status(400).json({
                success: false,
                error: 'O nome é obrigatório.',
            });
        }

        if (!whatsapp || !whatsapp.trim()) {
            return res.status(400).json({
                success: false,
                error: 'O WhatsApp é obrigatório.',
            });
        }

        // Check if email already registered
        const existing = await Client.findByEmail(email);
        if (existing) {
            return res.status(409).json({
                success: false,
                error: 'E-mail já cadastrado. Utilize sua API Key existente.',
                code: 'EMAIL_EXISTS',
            });
        }

        const client = await Client.create(email, name.trim(), whatsapp.trim());

        // Auto-activate 30-day Free Trial (2 GB) without credit card
        let trialInfo = null;
        try {
            const trialPlan = await Plan.findTrialPlan();
            if (trialPlan) {
                const subId = await Subscription.createTrial(client.id, trialPlan.id);
                const state = await Subscription.getEffectiveAccountState(client.id);
                trialInfo = {
                    subscription_id: subId,
                    plan: trialPlan.name,
                    storage_limit: Plan.format(trialPlan).storage_limit_formatted,
                    expires_at: state.expires_at,
                    grace_ends_at: state.grace_ends_at,
                    days_remaining: state.days_remaining,
                };
            }
        } catch (trialErr) {
            console.error('Failed to auto-create trial on registration:', trialErr);
        }

        // Send Email asynchronously (do not block the response and catch errors silently)
        sendApiKeyEmail(client.email, client.name, client.apiKey, Boolean(trialInfo)).catch(err => {
            console.error('Failed to send welcome email:', err);
        });

        res.status(201).json({
            success: true,
            data: {
                id: client.id,
                email: client.email,
                name: client.name,
                whatsapp: client.whatsapp,
                api_key: client.apiKey,
                trial: trialInfo,
            },
            message: trialInfo
                ? 'Conta criada com sucesso! Seu teste grátis de 30 dias (2 GB) já está ativo.'
                : 'Cliente registrado com sucesso. Guarde sua API Key com segurança.',
        });
    } catch (err) {
        console.error('Registration error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 1.5. Client Key Recovery ----
app.post('/api/recover', async (req, res) => {
    try {
        const { email } = req.body;

        if (!email || !email.includes('@')) {
            return res.status(400).json({
                success: false,
                error: 'Um e-mail válido é obrigatório.',
            });
        }

        const client = await Client.findByEmail(email);
        if (!client) {
            // We return success to prevent email enumeration, but with a generic message
            return res.status(200).json({
                success: true,
                message: 'Se este e-mail estiver registrado, enviaremos a chave para ele em instantes.',
            });
        }

        // Send Email asynchronously
        sendApiKeyEmail(client.email, client.name, client.api_key).catch(err => {
            console.error('Failed to send recovery email:', err);
        });

        res.status(200).json({
            success: true,
            message: 'Se este e-mail estiver registrado, enviaremos a chave para ele em instantes.',
        });
    } catch (err) {
        console.error('Recovery error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 1.6. Activate Free Trial (for legacy accounts that never subscribed) ----
app.post('/api/trial/activate', authMiddleware, async (req, res) => {
    try {
        if (req.client.trial_used) {
            return res.status(409).json({
                success: false,
                code: 'TRIAL_ALREADY_USED',
                error: 'O período de teste grátis já foi utilizado nesta conta.',
            });
        }

        const hasAny = await Subscription.hasAnySubscription(req.client.id);
        if (hasAny) {
            await Client.markTrialUsed(req.client.id);
            return res.status(409).json({
                success: false,
                code: 'TRIAL_NOT_ELIGIBLE',
                error: 'Contas que já possuíram assinatura não são elegíveis ao teste grátis.',
            });
        }

        const trialPlan = await Plan.findTrialPlan();
        if (!trialPlan) {
            return res.status(503).json({
                success: false,
                error: 'Plano de teste grátis não configurado no momento.',
            });
        }

        const subId = await Subscription.createTrial(req.client.id, trialPlan.id);
        const accountState = await Subscription.getEffectiveAccountState(req.client.id);

        res.status(201).json({
            success: true,
            data: {
                subscription_id: subId,
                plan: trialPlan.name,
                storage_limit: Plan.format(trialPlan).storage_limit_formatted,
                account_state: accountState,
            },
            message: 'Teste grátis de 30 dias (2 GB) ativado com sucesso!',
        });
    } catch (err) {
        console.error('Trial activation error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 1.7. Authenticated Account Info (/api/account/me) ----
app.get('/api/account/me', authMiddleware, attachAccountState, async (req, res) => {
    try {
        const hasAnySub = await Subscription.hasAnySubscription(req.client.id);
        const canActivateTrial = !req.client.trial_used && !hasAnySub;
        const storageUsed = await File.getStorageUsed(req.client.id);
        const fileCount = await File.countByClient(req.client.id);
        let unreadMessages = 0;
        try {
            const unreadRow = await db.queryOne(
                `SELECT COUNT(*) AS total FROM admin_messages
                 WHERE client_id = ? AND sender_type = 'admin' AND channel IN ('system', 'email') AND read_at IS NULL`,
                [req.client.id]
            );
            unreadMessages = unreadRow ? unreadRow.total : 0;
        } catch { /* table may not exist during first boot */ }

        res.json({
            success: true,
            data: {
                id: req.client.id,
                email: req.client.email,
                name: req.client.name,
                whatsapp: req.client.whatsapp,
                slug: req.client.slug,
                is_admin: Boolean(req.client.is_admin),
                trial_used: Boolean(req.client.trial_used),
                can_activate_trial: canActivateTrial,
                unread_messages_count: unreadMessages,
                created_at: req.client.created_at,
                billing: {
                    document_number: req.client.document_number || '',
                    zip_code: req.client.zip_code || '',
                    street_name: req.client.street_name || '',
                    street_number: req.client.street_number || '',
                    neighborhood: req.client.neighborhood || '',
                    city: req.client.city || '',
                    federal_unit: req.client.federal_unit || '',
                },
                account_state: req.accountState,
                storage_used_bytes: storageUsed,
                storage_used_formatted: formatBytes(storageUsed),
                files_count: fileCount,
            },
        });
    } catch (err) {
        console.error('Account me error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 1.8. Update Own Profile ----
app.put('/api/account/profile', authMiddleware, async (req, res) => {
    try {
        const {
            name, whatsapp, document_number,
            zip_code, street_name, street_number,
            neighborhood, city, federal_unit,
        } = req.body;

        await Client.updateProfile(req.client.id, {
            name: name !== undefined ? String(name).trim() : undefined,
            whatsapp: whatsapp !== undefined ? String(whatsapp).trim() : undefined,
            document_number,
            zip_code,
            street_name,
            street_number,
            neighborhood,
            city,
            federal_unit: federal_unit ? String(federal_unit).toUpperCase().slice(0, 2) : federal_unit,
        });

        const updated = await Client.findById(req.client.id);
        res.json({
            success: true,
            data: {
                name: updated.name,
                whatsapp: updated.whatsapp,
                document_number: updated.document_number,
                zip_code: updated.zip_code,
                street_name: updated.street_name,
                street_number: updated.street_number,
                neighborhood: updated.neighborhood,
                city: updated.city,
                federal_unit: updated.federal_unit,
            },
            message: 'Perfil atualizado com sucesso.',
        });
    } catch (err) {
        console.error('Update profile error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 1.9. Self-Service Account Deletion ----
app.delete('/api/account', authMiddleware, async (req, res) => {
    try {
        if (req.client.is_admin) {
            return res.status(403).json({
                success: false,
                error: 'Contas administrativas não podem ser excluídas por esta rota.',
            });
        }

        const confirm = req.body?.confirm || req.query?.confirm;
        if (confirm !== 'EXCLUIR') {
            return res.status(400).json({
                success: false,
                code: 'CONFIRMATION_REQUIRED',
                error: 'Confirmação obrigatória. Envie { "confirm": "EXCLUIR" } para apagar permanentemente sua conta e todos os arquivos.',
            });
        }

        const clientId = req.client.id;
        const clientEmail = req.client.email;

        // 1. Delete physical files from GCS
        const files = await db.query(
            'SELECT storage_path FROM files WHERE client_id = ? AND storage_path IS NOT NULL',
            [clientId]
        );
        let deletedFiles = 0;
        for (const f of files) {
            try {
                await gcs.deleteFile(f.storage_path);
                deletedFiles++;
            } catch (gcsErr) {
                console.warn(`[Self-Delete] Failed to remove GCS object ${f.storage_path}:`, gcsErr.message);
            }
        }

        // 2. Delete client (CASCADE removes files, albums, subscriptions, payments)
        await db.execute('DELETE FROM clients WHERE id = ?', [clientId]);

        console.log(`🗑️ Client ${clientEmail} (ID ${clientId}) self-deleted account (${deletedFiles} GCS files removed).`);

        res.json({
            success: true,
            message: 'Sua conta e todos os seus arquivos foram excluídos permanentemente.',
            deleted_files: deletedFiles,
        });
    } catch (err) {
        console.error('Self-delete account error:', err);
        res.status(500).json({ success: false, error: 'Falha ao excluir conta.' });
    }
});

// ---- 1.10. Client In-App Messages (Inbox, Read, Reply) ----
app.get('/api/messages', authMiddleware, async (req, res) => {
    try {
        const rows = await db.query(
            `SELECT m.id, m.sender_type, m.channel, m.subject, m.message, m.status, m.read_at, m.created_at,
                    a.name AS admin_name
             FROM admin_messages m
             LEFT JOIN clients a ON a.id = m.admin_id
             WHERE m.client_id = ?
               AND (m.sender_type = 'client' OR m.channel IN ('system', 'email'))
             ORDER BY m.created_at ASC`,
            [req.client.id]
        );
        const unreadCount = rows.filter(r => r.sender_type === 'admin' && !r.read_at).length;

        res.json({
            success: true,
            unread_count: unreadCount,
            data: rows,
        });
    } catch (err) {
        console.error('Client list messages error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

app.put('/api/messages/read', authMiddleware, async (req, res) => {
    try {
        await db.execute(
            `UPDATE admin_messages SET read_at = NOW()
             WHERE client_id = ? AND sender_type = 'admin' AND read_at IS NULL`,
            [req.client.id]
        );
        res.json({ success: true });
    } catch (err) {
        console.error('Mark messages read error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/messages/reply', authMiddleware, async (req, res) => {
    try {
        const { message } = req.body;
        if (!message || !String(message).trim()) {
            return res.status(400).json({ success: false, error: 'Escreva uma mensagem antes de enviar.' });
        }

        // Resolve an admin_id (last admin who contacted this client, or first admin account)
        const lastAdmin = await db.queryOne(
            `SELECT admin_id FROM admin_messages WHERE client_id = ? AND sender_type = 'admin' ORDER BY created_at DESC LIMIT 1`,
            [req.client.id]
        );
        let adminId = lastAdmin ? lastAdmin.admin_id : null;
        if (!adminId) {
            const anyAdmin = await db.queryOne('SELECT id FROM clients WHERE is_admin = TRUE ORDER BY id ASC LIMIT 1');
            adminId = anyAdmin ? anyAdmin.id : req.client.id;
        }

        const cleanMsg = String(message).trim().slice(0, 4000);
        const msgId = await db.insert(
            `INSERT INTO admin_messages (client_id, admin_id, sender_type, channel, subject, message, status)
             VALUES (?, ?, 'client', 'system', NULL, ?, 'sent')`,
            [req.client.id, adminId, cleanMsg]
        );

        // Mark admin messages as read since client replied
        await db.execute(
            `UPDATE admin_messages SET read_at = NOW()
             WHERE client_id = ? AND sender_type = 'admin' AND read_at IS NULL`,
            [req.client.id]
        );

        res.status(201).json({
            success: true,
            data: {
                id: msgId,
                sender_type: 'client',
                channel: 'system',
                message: cleanMsg,
                created_at: new Date().toISOString(),
            },
            message: 'Resposta enviada para a equipe SnapID!',
        });
    } catch (err) {
        console.error('Client reply error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 2. Plans ----
app.get('/api/plans', async (req, res) => {
    try {
        const paidPlans = await Plan.findAllPaidActive();
        const trialPlan = await Plan.findTrialPlan();
        res.json({
            success: true,
            data: paidPlans.map(Plan.format),
            trial_plan: trialPlan ? Plan.format(trialPlan) : null,
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 3. Subscribe to a Plan (activates immediately, optional Mercado Pago checkout) ----
app.post('/api/subscribe', authMiddleware, async (req, res) => {
    try {
        const { plan_id, billing_cycle } = req.body;

        if (!plan_id) {
            return res.status(400).json({ success: false, error: 'plan_id é obrigatório' });
        }

        const plan = await Plan.findById(plan_id);
        if (!plan) {
            return res.status(404).json({ success: false, error: 'Plano não encontrado' });
        }

        // Check if already has active or pending subscription
        const existing = await Subscription.findActiveOrPendingByClient(req.client.id);
        if (existing) {
            return res.status(409).json({
                success: false,
                error: 'Você já possui uma assinatura ativa. Use /api/subscription/change para fazer upgrade ou downgrade.',
                current_plan: existing.plan_name,
            });
        }

        const cycle = billing_cycle === 'annual' ? 'annual' : 'monthly';
        const price = cycle === 'annual' ? parseFloat(plan.annual_price) : parseFloat(plan.monthly_price);

        // Create subscription as PENDING PAYMENT (activated by webhook after payment)
        const subId = await Subscription.create({
            client_id: req.client.id,
            plan_id: plan.id,
            billing_cycle: cycle,
        });

        // Create Mercado Pago checkout — MANDATORY
        let payment = null;
        try {
            const preference = await mp.createSubscriptionPreference({
                client: req.client,
                plan,
                billingCycle: cycle,
                subscriptionId: subId,
            });

            // Record pending payment
            await db.insert(
                `INSERT INTO payments (client_id, subscription_id, mp_preference_id, amount, description, status)
                 VALUES (?, ?, ?, ?, ?, 'pending')`,
                [req.client.id, subId, preference.preference_id, price, `Plano ${plan.name} (${cycle})`]
            );

            payment = {
                preference_id: preference.preference_id,
                checkout_url: preference.init_point,
                sandbox_url: preference.sandbox_init_point,
            };
        } catch (mpErr) {
            // Rollback: cancel the subscription if payment creation fails
            console.error('Mercado Pago checkout creation failed:', mpErr.message);
            await db.execute(
                `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW() WHERE id = ?`,
                [subId]
            );
            return res.status(502).json({
                success: false,
                error: 'Falha ao criar checkout de pagamento. Tente novamente.',
                details: mpErr.message,
            });
        }

        const subscription = await Subscription.findActiveOrPendingByClient(req.client.id);

        res.status(201).json({
            success: true,
            data: {
                subscription_id: subId,
                plan: plan.name,
                billing_cycle: cycle,
                price,
                storage_limit: Plan.format(plan).storage_limit_formatted,
                expires_at: subscription?.expires_at,
                payment,
            },
            message: 'Assinatura criada. Complete o pagamento pelo link de checkout para ativá-la.',
        });
    } catch (err) {
        console.error('Subscribe error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 4. Change Plan (Upgrade/Downgrade/Cycle Change) ----
app.put('/api/subscription/change', authMiddleware, async (req, res) => {
    try {
        const { plan_id, billing_cycle } = req.body;

        if (!plan_id) {
            return res.status(400).json({ success: false, error: 'plan_id é obrigatório' });
        }

        const plan = await Plan.findById(plan_id);
        if (!plan) {
            return res.status(404).json({ success: false, error: 'Plano não encontrado' });
        }

        const existing = await Subscription.findActiveOrPendingByClient(req.client.id);
        if (!existing) {
            return res.status(404).json({ success: false, error: 'Você não possui uma assinatura ativa para alterar.' });
        }

        const cycle = billing_cycle === 'annual' ? 'annual' : 'monthly';
        const price = cycle === 'annual' ? parseFloat(plan.annual_price) : parseFloat(plan.monthly_price);

        // Check if this is the same plan AND same cycle (no change needed)
        const isSamePlan = existing.plan_id === plan.id;
        const isSameCycle = existing.billing_cycle === cycle;

        if (isSamePlan && isSameCycle) {
            return res.status(400).json({
                success: false,
                error: 'Você já está neste plano com este ciclo de cobrança.',
            });
        }

        // For downgrade: check if current usage exceeds new limit
        if (!isSamePlan) {
            const storageUsed = await File.getStorageUsed(req.client.id);
            if (storageUsed > Number(plan.storage_limit_bytes)) {
                return res.status(403).json({
                    success: false,
                    error: 'Não é possível fazer downgrade: seu uso atual excede o limite do novo plano. Exclua alguns arquivos primeiro.',
                    code: 'DOWNGRADE_EXCEEDS_LIMIT',
                    details: {
                        current_usage: Plan.format({ storage_limit_bytes: storageUsed }).storage_limit_formatted,
                        new_plan_limit: Plan.format(plan).storage_limit_formatted,
                    },
                });
            }
        }

        // Create new subscription as pending_payment (active plan remains untouched until payment is approved)
        const newSubId = await Subscription.changePlan(req.client.id, plan.id, cycle);

        // Generate Mercado Pago checkout
        let payment = null;
        try {
            const preference = await mp.createSubscriptionPreference({
                client: req.client,
                plan,
                billingCycle: cycle,
                subscriptionId: newSubId,
            });

            // Record pending payment
            const changeType = isSamePlan ? 'Ciclo' : 'Plano';
            await db.insert(
                `INSERT INTO payments (client_id, subscription_id, mp_preference_id, amount, description, status)
                 VALUES (?, ?, ?, ?, ?, 'pending')`,
                [req.client.id, newSubId, preference.preference_id, price, `Troca de ${changeType}: ${plan.name} (${cycle})`]
            );

            payment = {
                preference_id: preference.preference_id,
                checkout_url: preference.init_point,
                sandbox_url: preference.sandbox_init_point,
            };
        } catch (mpErr) {
            // Rollback: cancel the subscription if payment creation fails
            console.error('Mercado Pago checkout creation failed on plan change:', mpErr.message);
            await db.execute(
                `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW() WHERE id = ?`,
                [newSubId]
            );
            return res.status(502).json({
                success: false,
                error: 'Falha ao conectar com o provedor de pagamentos. Tente novamente.',
                details: mpErr.message,
            });
        }

        const changeLabel = isSamePlan
            ? `Ciclo alterado para ${cycle === 'annual' ? 'Anual' : 'Mensal'}.`
            : 'Plano alterado com sucesso.';

        res.json({
            success: true,
            data: {
                subscription_id: newSubId,
                plan: plan.name,
                billing_cycle: cycle,
                price,
                payment,
            },
            message: payment
                ? `${changeLabel} Complete o pagamento pelo link de checkout para ativá-la.`
                : changeLabel,
        });
    } catch (err) {
        console.error('Change plan error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 5. Usage Info ----
app.get('/api/usage', authMiddleware, attachAccountState, async (req, res) => {
    try {
        const accountState = req.accountState;
        const subscription = accountState.subscription;
        const storageUsed = await File.getStorageUsed(req.client.id);
        const fileCount = await File.countByClient(req.client.id);
        const breakdown = await File.getStorageBreakdown(req.client.id);
        const storageLimit = accountState.storage_limit_bytes || 0;

        res.json({
            success: true,
            data: {
                plan: subscription ? subscription.plan_name : 'Sem plano',
                plan_slug: accountState.plan_slug || null,
                is_trial: accountState.is_trial,
                billing_cycle: accountState.billing_cycle || null,
                status: accountState.state,
                days_remaining: accountState.days_remaining,
                expires_at: accountState.expires_at || null,
                grace_ends_at: accountState.grace_ends_at || null,
                lock_ends_at: accountState.lock_ends_at || null,
                permissions: accountState.permissions,
                storage: {
                    used_bytes: storageUsed,
                    used_formatted: formatBytes(storageUsed),
                    limit_bytes: storageLimit,
                    limit_formatted: formatBytes(storageLimit),
                    available_bytes: Math.max(0, storageLimit - storageUsed),
                    available_formatted: formatBytes(Math.max(0, storageLimit - storageUsed)),
                    usage_percent: storageLimit > 0 ? Math.min(100, Math.round((storageUsed / storageLimit) * 100)) : 0,
                },
                files: {
                    total: fileCount,
                    breakdown: breakdown.map(b => ({
                        category: b.category,
                        count: b.file_count,
                        size_bytes: Number(b.total_bytes),
                        size_formatted: formatBytes(Number(b.total_bytes)),
                    })),
                },
            },
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 5.5 Resumable Upload (Direct-to-GCS) ----
app.post('/api/upload/resumable/init', authMiddleware, checkQuota, async (req, res) => {
    try {
        const { filename, mime_type, file_size } = req.body;
        
        if (!filename || !mime_type || !file_size) {
            return res.status(400).json({ success: false, error: 'filename, mime_type, and file_size are required.' });
        }

        const category = gcs.getCategory(mime_type);
        const maxSize = gcs.getMaxSize(category);

        if (Number(file_size) > maxSize) {
            return res.status(400).json({
                success: false,
                error: `O arquivo excede o limite da categoria "${category}". Máximo: ${formatBytes(maxSize)}, Recebido: ${formatBytes(Number(file_size))}`,
            });
        }

        const fileUuid = crypto.randomUUID();
        const ext = path.extname(filename).toLowerCase() || '.bin';
        const storagePath = gcs.buildStoragePath(req.apiKeyHash, category, fileUuid, ext);

        const origin = req.headers.origin || '*';

        const uploadUrl = await gcs.createResumableUploadSession(storagePath, mime_type, {
            originalName: filename,
            apiKey: req.client.api_key,
            uuid: fileUuid,
            origin: origin
        });

        res.status(200).json({
            success: true,
            data: {
                upload_url: uploadUrl,
                uuid: fileUuid,
                storage_path: storagePath,
                category: category,
                ext: ext,
            }
        });
    } catch (err) {
        console.error('Resumable init error:', err);
        const isCredErr = /default credentials|Could not load|ENOENT/i.test(err.message || '');
        res.status(isCredErr ? 503 : 500).json({
            success: false,
            code: isCredErr ? 'STORAGE_UNAVAILABLE' : 'UPLOAD_INIT_ERROR',
            error: isCredErr
                ? 'Serviço de armazenamento temporariamente indisponível. Tente novamente em instantes.'
                : err.message,
        });
    }
});

app.post('/api/upload/resumable/finalize', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const { uuid, storage_path, filename, mime_type, visibility, album_id, expiration, category } = req.body;

        if (!uuid || !storage_path || !filename) {
            return res.status(400).json({ success: false, error: 'uuid, storage_path, and filename are required.' });
        }

        // Verify if file actually exists in GCS and size matches
        const metadata = await gcs.getFileMetadata(storage_path);
        if (!metadata) {
            return res.status(404).json({ success: false, error: 'Arquivo não encontrado no GCS. O upload pode ter falhado ou não iniciado.' });
        }

        const actualSize = Number(metadata.size);

        // Friendly URL (slug) mechanism
        const ext = path.extname(filename).toLowerCase() || '.bin';
        let fileSlug = null;
        let finalFriendlyUrl = null;

        if (req.client.slug) {
            const baseSlug = slugify(filename.replace(ext, ''));
            fileSlug = baseSlug || 'arquivo';
            let counter = 1;

            while (await File.findByFriendlyUrl(req.client.slug, category, fileSlug)) {
                fileSlug = `${baseSlug || 'arquivo'}-${counter}`;
                counter++;
            }
            finalFriendlyUrl = `${BASE_URL}/u/${req.client.slug}/${category}/${fileSlug}${ext}`;
        }

        // Determine URLs
        const publicUrl = `https://storage.googleapis.com/${gcs.bucketName}/${storage_path}`;
        const protectedUrl = urlUtils.getProtectedUrl(uuid);

        let expiresAt = null;
        if (expiration) {
            expiresAt = new Date(Date.now() + parseInt(expiration) * 1000);
        }

        let finalAlbumId = null;
        let finalAlbumName = null;
        if (album_id) {
            const album = await Album.findById(parseInt(album_id));
            if (!album || album.client_id !== req.client.id) {
                return res.status(400).json({ success: false, error: 'Álbum não encontrado ou não pertence a você.' });
            }
            finalAlbumId = album.id;
            finalAlbumName = album.name;
        }

        // Save metadata to MySQL
        const fileId = await File.create({
            client_id: req.client.id,
            album_id: finalAlbumId,
            uuid: uuid,
            slug: fileSlug,
            original_name: filename,
            storage_path: storage_path,
            mime_type: mime_type,
            category: category,
            size_bytes: actualSize,
            public_url: publicUrl,
            protected_url: protectedUrl,
            visibility: visibility || 'public',
            expires_at: expiresAt,
        });

        res.status(201).json({
            success: true,
            data: {
                id: fileId,
                uuid: uuid,
                title: filename,
                category,
                mime_type,
                size: actualSize,
                size_formatted: formatBytes(actualSize),
                url: publicUrl,
                public_url: urlUtils.getPublicUrl(uuid, ext),
                protected_url: protectedUrl,
                friendly_url: finalFriendlyUrl,
                delete_url: urlUtils.getDeleteUrl(uuid),
                visibility: visibility || 'public',
                album_id: finalAlbumId,
                album_name: finalAlbumName,
                expiration: expiration ? parseInt(expiration) : null,
            },
        });

    } catch (err) {
        console.error('Resumable finalize error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 6. Upload File ----
app.post('/upload', authMiddleware, upload.single('file'), checkQuota, async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ success: false, error: 'Nenhum arquivo enviado. Use o campo "file" no formulário.' });
    }

    try {
        const file = req.file;
        // Fix encoding for special characters (Multer defaults to latin1)
        file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');

        const category = gcs.getCategory(file.mimetype);
        const maxSize = gcs.getMaxSize(category);

        // Check file size against category limit
        if (file.size > maxSize) {
            return res.status(400).json({
                success: false,
                error: `File too large for category "${category}". Max: ${formatBytes(maxSize)}, Got: ${formatBytes(file.size)}`,
            });
        }

        // Check quota
        if (file.size > req.quota.storageAvailable) {
            return res.status(403).json({
                success: false,
                error: 'Cota de armazenamento excedida. Faça upgrade do seu plano.',
                code: 'QUOTA_EXCEEDED',
            });
        }

        // Generate file UUID and path
        const fileUuid = crypto.randomUUID();
        const ext = path.extname(file.originalname).toLowerCase() || '.bin';
        const storagePath = gcs.buildStoragePath(req.apiKeyHash, category, fileUuid, ext);

        // Friendly URL (slug) mechanism
        let fileSlug = null;
        let finalFriendlyUrl = null;

        if (req.client.slug) {
            const baseSlug = slugify(file.originalname.replace(ext, ''));
            fileSlug = baseSlug || 'arquivo';
            let counter = 1;

            // Ensure uniqueness within this client and category
            while (await File.findByFriendlyUrl(req.client.slug, category, fileSlug)) {
                fileSlug = `${baseSlug || 'arquivo'}-${counter}`;
                counter++;
            }
            finalFriendlyUrl = `${BASE_URL}/u/${req.client.slug}/${category}/${fileSlug}${ext}`;
        }

        // Upload to GCS streaming from disk
        const uploadResult = await gcs.uploadFileFromDisk(file.path, storagePath, file.mimetype, {
            originalName: file.originalname,
            apiKey: req.client.api_key,
            uuid: fileUuid,
        });

        // Determine visibility
        const visibility = req.body.visibility || 'public';

        // Generate URLs
        const publicUrl = urlUtils.getPublicUrl(fileUuid, ext);
        const protectedUrl = urlUtils.getProtectedUrl(fileUuid);

        // Set expiration if provided (in seconds)
        let expiresAt = null;
        if (req.body.expiration) {
            expiresAt = new Date(Date.now() + parseInt(req.body.expiration) * 1000);
        }

        // Validate album_id if provided
        let albumId = null;
        let albumName = null;
        if (req.body.album_id) {
            const album = await Album.findById(parseInt(req.body.album_id));
            if (!album || album.client_id !== req.client.id) {
                return res.status(400).json({ success: false, error: 'Álbum não encontrado ou não pertence a você.' });
            }
            albumId = album.id;
            albumName = album.name;
        }

        // Save metadata to MySQL
        const fileId = await File.create({
            client_id: req.client.id,
            album_id: albumId,
            uuid: fileUuid,
            slug: fileSlug,
            original_name: file.originalname,
            storage_path: storagePath,
            mime_type: file.mimetype,
            category,
            size_bytes: file.size,
            public_url: uploadResult.publicUrl,
            protected_url: protectedUrl,
            visibility,
            expires_at: expiresAt,
        });

        res.status(201).json({
            success: true,
            data: {
                id: fileId,
                uuid: fileUuid,
                title: file.originalname,
                category,
                mime_type: file.mimetype,
                size: file.size,
                size_formatted: formatBytes(file.size),
                url: uploadResult.publicUrl,
                public_url: publicUrl,
                protected_url: protectedUrl,
                friendly_url: finalFriendlyUrl,
                delete_url: urlUtils.getDeleteUrl(fileUuid),
                visibility,
                album_id: albumId,
                album_name: albumName,
                expiration: req.body.expiration ? parseInt(req.body.expiration) : null,
            },
        });
    } catch (err) {
        console.error('Upload error:', err);
        const isCredErr = /default credentials|Could not load|ENOENT/i.test(err.message || '');
        res.status(isCredErr ? 503 : 500).json({
            success: false,
            code: isCredErr ? 'STORAGE_UNAVAILABLE' : 'UPLOAD_ERROR',
            error: isCredErr
                ? 'Serviço de armazenamento temporariamente indisponível. Tente novamente em instantes.'
                : err.message,
        });
    } finally {
        if (req.file && req.file.path && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
    }
});

// ---- 7. List My Files ----
app.get('/api/files', authMiddleware, requireReadAccess, async (req, res) => {
    try {
        const { category, visibility, album_id, limit, offset } = req.query;
        
        // Ensure limit and offset are integers, fallback to defaults
        const parsedLimit = limit ? parseInt(limit, 10) : 20;
        const parsedOffset = offset ? parseInt(offset, 10) : 0;

        const files = await File.findByClient(req.client.id, {
            category, 
            visibility,
            album_id,
            limit: isNaN(parsedLimit) ? 20 : parsedLimit,
            offset: isNaN(parsedOffset) ? 0 : parsedOffset,
        });

        const total = await File.countByClient(req.client.id);

        res.json({
            success: true,
            count: files.length,
            total,
            data: files.map(f => ({
                uuid: f.uuid,
                title: f.original_name,
                category: f.category,
                mime_type: f.mime_type,
                size: Number(f.size_bytes),
                size_formatted: formatBytes(Number(f.size_bytes)),
                public_url: f.public_url,
                protected_url: f.protected_url,
                visibility: f.visibility,
                album_id: f.album_id,
                album_name: f.album_name || null,
                created_at: f.created_at,
                expires_at: f.expires_at,
            })),
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 7b. Download All Files as ZIP ----
app.get('/api/files/download-all', authMiddleware, requireReadAccess, async (req, res) => {
    try {
        // Fetch all non-deleted files for this client
        const files = await File.findByClient(req.client.id, { limit: 999999 });

        if (!files || files.length === 0) {
            return res.status(404).json({ success: false, error: 'Nenhum arquivo encontrado para download.' });
        }

        // Set response headers for ZIP download
        const dateStr = new Date().toISOString().slice(0, 10);
        const zipFilename = `snapid-files-${dateStr}.zip`;
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);

        // Create ZIP archive
        const archive = new ZipArchive({ zlib: { level: 5 } });

        archive.on('error', (err) => {
            console.error('Archive error:', err);
            if (!res.headersSent) {
                res.status(500).json({ success: false, error: 'Falha ao criar arquivo ZIP.' });
            }
        });

        // Pipe archive to response
        archive.pipe(res);

        // Add each file from GCS to the archive
        for (const file of files) {
            try {
                // Verify the file exists in GCS to prevent stream errors from aborting the ZIP
                const exists = await gcs.fileExists(file.storage_path);
                if (!exists) {
                    console.warn(`[ZIP] File ${file.uuid} (${file.original_name}) not found in GCS. Skipping.`);
                    continue;
                }

                const stream = gcs.createReadStream(file.storage_path);
                
                // Add error listener to prevent process crashes if streaming fails mid-way
                stream.on('error', (streamErr) => {
                    console.error(`[ZIP] Stream error for file ${file.uuid} (${file.original_name}):`, streamErr);
                });

                // Organize by category folders, use original name
                const archivePath = `${file.category}/${file.original_name}`;
                archive.append(stream, { name: archivePath });
            } catch (fileErr) {
                console.warn(`[ZIP] Skipping file ${file.uuid}: ${fileErr.message}`);
            }
        }

        // Finalize the archive
        await archive.finalize();

        console.log(`📦 ZIP download completed for client ${req.client.email} (${files.length} files)`);
    } catch (err) {
        console.error('Download-all error:', err);
        if (!res.headersSent) {
            res.status(500).json({ success: false, error: 'Falha ao gerar download.' });
        }
    }
});

// ---- 8. Get File Details ----
app.get('/api/files/:uuid', async (req, res) => {
    try {
        const file = await File.findByUuid(req.params.uuid);
        if (!file) {
            return res.status(404).json({ success: false, error: 'Arquivo não encontrado' });
        }

        // For protected files, require API key
        if (file.visibility === 'protected' || file.visibility === 'private') {
            const apiKey = req.query.key || req.headers['x-api-key'];
            if (!apiKey) {
                return res.status(401).json({ success: false, error: 'API Key obrigatória para arquivos protegidos' });
            }
            const client = await Client.findByApiKey(apiKey);
            if (!client || client.id !== file.client_id) {
                return res.status(403).json({ success: false, error: 'Acesso não autorizado' });
            }
        }

        res.json({
            success: true,
            data: {
                uuid: file.uuid,
                title: file.original_name,
                category: file.category,
                mime_type: file.mime_type,
                size: Number(file.size_bytes),
                size_formatted: formatBytes(Number(file.size_bytes)),
                public_url: file.public_url,
                visibility: file.visibility,
                created_at: file.created_at,
                expires_at: file.expires_at,
            },
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 9. Serve File (Public/Signed Access) ----
app.get('/file/:uuidWithExt', async (req, res) => {
    try {
        // Parse UUID from param (may have extension)
        const param = req.params.uuidWithExt;
        const uuid = param.replace(/\.[^.]+$/, ''); // Remove extension

        const file = await File.findByUuid(uuid);
        if (!file) {
            return res.status(404).json({ success: false, error: 'Arquivo não encontrado' });
        }

        // Check owner's account lifecycle state (block public links when paywall_locked)
        const ownerState = await Subscription.getEffectiveAccountState(file.client_id);
        if (!ownerState.permissions.can_public_serve) {
            return res.status(402).json({
                success: false,
                code: 'ACCOUNT_LOCKED',
                error: 'Este arquivo está temporariamente indisponível porque a conta do proprietário está bloqueada.',
            });
        }

        // Check visibility
        if (file.visibility === 'private') {
            return res.status(403).json({ success: false, error: 'Este arquivo é privado' });
        }

        if (file.visibility === 'protected') {
            // Verify signed token
            const { token, expires } = req.query;
            if (!token || !expires) {
                return res.status(401).json({ success: false, error: 'Token assinado obrigatório para arquivos protegidos' });
            }
            if (!urlUtils.verifySignedUrl(uuid, token, parseInt(expires))) {
                return res.status(403).json({ success: false, error: 'Token inválido ou expirado' });
            }
        }

        // Log access
        try {
            await db.insert(
                'INSERT INTO file_access_logs (file_id, ip_address, user_agent, access_type) VALUES (?, ?, ?, ?)',
                [file.id, req.ip, req.headers['user-agent']?.substring(0, 255) || '', 'view']
            );
        } catch { /* non-critical */ }

        // Redirect to GCS URL or stream
        if (file.public_url) {
            return res.redirect(302, file.public_url);
        }

        // Fallback: stream from GCS
        res.setHeader('Content-Type', file.mime_type);
        res.setHeader('Content-Disposition', `inline; filename="${file.original_name}"`);
        gcs.createReadStream(file.storage_path).pipe(res);
    } catch (err) {
        console.error('File serve error:', err);
        res.status(500).json({ success: false, error: 'Falha ao servir o arquivo' });
    }
});

// ---- 10. Delete File ----
app.delete('/api/files/:uuid', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const file = await File.findByUuid(req.params.uuid);
        if (!file) {
            return res.status(404).json({ success: false, error: 'Arquivo não encontrado' });
        }

        // Ownership check
        if (file.client_id !== req.client.id) {
            return res.status(403).json({ success: false, error: 'Você não é o dono deste arquivo' });
        }

        // Delete from GCS
        await gcs.deleteFile(file.storage_path);

        // Soft-delete in MySQL
        await File.softDelete(file.uuid);

        res.json({ success: true, message: 'Arquivo excluído com sucesso' });
    } catch (err) {
        console.error('Delete error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 11. Generate Signed URL ----
app.post('/api/files/:uuid/signed-url', authMiddleware, requireReadAccess, async (req, res) => {
    try {
        const file = await File.findByUuid(req.params.uuid);
        if (!file) {
            return res.status(404).json({ success: false, error: 'Arquivo não encontrado' });
        }

        if (file.client_id !== req.client.id) {
            return res.status(403).json({ success: false, error: 'Você não é o dono deste arquivo' });
        }

        const expiresIn = parseInt(req.body.expires_in) || 3600;
        const ext = path.extname(file.original_name).toLowerCase();
        const signed = urlUtils.generateSignedUrl(file.uuid, ext, expiresIn);

        // Also generate GCS signed URL for direct access
        const gcsSignedUrl = await gcs.generateSignedUrl(file.storage_path, expiresIn);

        res.json({
            success: true,
            data: {
                signed_url: signed.url,
                gcs_signed_url: gcsSignedUrl,
                expires_at: new Date(signed.expires * 1000).toISOString(),
                expires_in_seconds: expiresIn,
            },
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- 12. Subscription History ----
app.get('/api/subscription/history', authMiddleware, async (req, res) => {
    try {
        const history = await Subscription.getHistory(req.client.id);
        res.json({
            success: true,
            data: history.map(s => ({
                id: s.id,
                plan: s.plan_name,
                billing_cycle: s.billing_cycle,
                status: s.status,
                storage_limit: formatBytes(Number(s.storage_limit_bytes)),
                started_at: s.started_at,
                expires_at: s.expires_at,
                cancelled_at: s.cancelled_at,
            })),
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- Client Slug Management ----
app.put('/api/client/slug', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const { slug } = req.body;
        if (!slug || typeof slug !== 'string') {
            return res.status(400).json({ success: false, error: 'O slug é obrigatório.' });
        }

        const cleanSlug = slugify(slug);
        
        if (cleanSlug.length < 3) {
            return res.status(400).json({ success: false, error: 'O slug deve conter no mínimo 3 caracteres válidos.' });
        }

        // Verifica se outro cliente já possui esse slug
        const existing = await Client.findBySlug(cleanSlug);
        if (existing && existing.id !== req.client.id) {
            return res.status(409).json({ success: false, error: 'Esse username/slug já está em uso.' });
        }

        await Client.updateSlug(req.client.id, cleanSlug);

        res.json({
            success: true,
            data: { slug: cleanSlug },
            message: 'Username atualizado com sucesso. Seus novos uploads agora terão URLs amigáveis.',
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- Serve File by Friendly URL ----
app.get('/u/:clientSlug/:category/:fileSlug', async (req, res) => {
    try {
        const { clientSlug, category, fileSlug } = req.params;

        // Strip extension if present in fileSlug
        const cleanFileSlug = fileSlug.replace(/\.[^.]+$/, '');

        const file = await File.findByFriendlyUrl(clientSlug, category, cleanFileSlug);
        if (!file) {
            return res.status(404).json({ success: false, error: 'Arquivo não encontrado' });
        }

        // Check owner's account lifecycle state (block public links when paywall_locked)
        const ownerState = await Subscription.getEffectiveAccountState(file.client_id);
        if (!ownerState.permissions.can_public_serve) {
            return res.status(402).json({
                success: false,
                code: 'ACCOUNT_LOCKED',
                error: 'Este arquivo está temporariamente indisponível porque a conta do proprietário está bloqueada.',
            });
        }

        // Reutiliza a lógica de proteção
        if (file.visibility === 'private') {
            return res.status(403).json({ success: false, error: 'Este arquivo é privado' });
        }

        if (file.visibility === 'protected') {
            const { token, expires } = req.query;
            if (!token || !expires) {
                return res.status(401).json({ success: false, error: 'Token obrigatório para arquivos protegidos' });
            }
            if (!urlUtils.verifySignedUrl(file.uuid, token, parseInt(expires))) {
                return res.status(403).json({ success: false, error: 'Token inválido ou expirado' });
            }
        }

        try {
            await db.insert(
                'INSERT INTO file_access_logs (file_id, ip_address, user_agent, access_type) VALUES (?, ?, ?, ?)',
                [file.id, req.ip, req.headers['user-agent']?.substring(0, 255) || '', 'view']
            );
        } catch { /* non-critical */ }

        if (file.public_url) {
            return res.redirect(302, file.public_url);
        }

        res.setHeader('Content-Type', file.mime_type);
        res.setHeader('Content-Disposition', `inline; filename="${file.original_name}"`);
        gcs.createReadStream(file.storage_path).pipe(res);
    } catch (err) {
        console.error('Friendly URL serve error:', err);
        res.status(500).json({ success: false, error: 'Falha ao servir o arquivo' });
    }
});

// ====================================================
// PAYMENT ROUTES (Mercado Pago)
// ====================================================

// ---- 13. Mercado Pago Webhook (IPN) ----
app.post('/api/payments/webhook', async (req, res) => {
    try {
        // === Validação de assinatura x-signature (HMAC SHA256) ===
        const webhookSecret = process.env.MP_WEBHOOK_SECRET;
        if (webhookSecret) {
            const xSignature = req.headers['x-signature'];
            const xRequestId = req.headers['x-request-id'];

            if (!xSignature || !xRequestId) {
                console.warn('⚠️ Webhook recebido sem x-signature ou x-request-id');
                return res.sendStatus(401);
            }

            // Parse ts e v1 do header x-signature
            const signatureParts = {};
            xSignature.split(',').forEach(part => {
                const [key, value] = part.trim().split('=');
                if (key && value) signatureParts[key.trim()] = value.trim();
            });

            const ts = signatureParts['ts'];
            const v1 = signatureParts['v1'];

            if (!ts || !v1) {
                console.warn('⚠️ Webhook x-signature mal-formatado');
                return res.sendStatus(401);
            }

            // Construir manifest e calcular HMAC
            const dataId = req.query['data.id'] || (req.body.data && req.body.data.id);
            const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
            const computedHmac = crypto
                .createHmac('sha256', webhookSecret)
                .update(manifest)
                .digest('hex');

            if (computedHmac !== v1) {
                console.warn('⚠️ Webhook x-signature inválido — possível chamada fraudulenta');
                return res.sendStatus(401);
            }
        } else {
            console.warn('⚠️ MP_WEBHOOK_SECRET não configurado — validação de assinatura desabilitada');
        }

        // === Processar notificação ===
        const { type, data } = req.body;

        if (type === 'payment') {
            const paymentInfo = await mp.getPayment(data.id);
            const mpStatus = paymentInfo.status; // approved, pending, rejected, etc.
            
            // Parse external_reference (handle both new SNAPID-SUB format and old JSON format)
            const extRefRaw = paymentInfo.external_reference || '';
            let subscriptionId = null;
            
            if (extRefRaw.startsWith('SNAPID-SUB-')) {
                subscriptionId = parseInt(extRefRaw.replace('SNAPID-SUB-', ''), 10);
            } else {
                try {
                    const parsed = JSON.parse(extRefRaw);
                    subscriptionId = parsed.subscription_id;
                } catch(e) {
                    console.warn(`Webhook: Invalid external_reference format: ${extRefRaw}`);
                }
            }

            // Map MP status to our status
            const statusMap = {
                approved: 'approved',
                pending: 'pending',
                in_process: 'pending',
                rejected: 'rejected',
                refunded: 'refunded',
                cancelled: 'cancelled',
                charged_back: 'refunded',
            };
            const ourStatus = statusMap[mpStatus] || 'pending';

            if (subscriptionId) {
                // Update payment record — busca por subscription_id
                const updatedRows = await db.execute(
                    `UPDATE payments SET mp_payment_id = ?, mp_status = ?, status = ?, 
                     paid_at = IF(? = 'approved', NOW(), paid_at), updated_at = NOW()
                     WHERE subscription_id = ? AND status = 'pending'
                     ORDER BY created_at DESC LIMIT 1`,
                    [String(data.id), mpStatus, ourStatus, ourStatus, subscriptionId]
                );

                console.log(`📦 Webhook payment ${data.id}: status=${mpStatus}, updated=${updatedRows} row(s)`);

                // If payment approved, activate the subscription
                if (mpStatus === 'approved') {
                    const activated = await Subscription.activatePaid(subscriptionId);
                    if (activated) {
                        console.log(`✅ Payment approved: subscription ${subscriptionId} activated`);
                        notifySubscriptionActivated(subscriptionId).catch(() => {});
                    }
                } else if (['rejected', 'cancelled', 'refunded'].includes(mpStatus)) {
                    // Cancel the pending upgrade if payment failed
                    await db.execute(
                        `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW()
                         WHERE id = ? AND status = 'pending_payment'`,
                        [subscriptionId]
                    );
                    
                    console.log(`❌ Payment ${mpStatus}: pending subscription ${subscriptionId} cancelled.`);
                }
            } else {
                console.warn(`Webhook ignored: No subscription_id extracted from payment ${data.id}`);
            }
        }

        res.sendStatus(200);
    } catch (err) {
        console.error('Webhook error:', err);
        res.sendStatus(200); // Always return 200 to MP
    }
});

// ---- 13b. Transparent Checkout — Create Payment In-Page ----
app.post('/api/payments/create', authMiddleware, async (req, res) => {
    try {
        const {
            plan_id,
            billing_cycle,
            payment_method_id,
            token,
            installments,
            issuer_id,
            payer_email,
            document_number,
            zip_code,
            street_name,
            street_number,
            neighborhood,
            city,
            federal_unit,
        } = req.body;

        if (!plan_id || !payment_method_id) {
            return res.status(400).json({
                success: false,
                error: 'plan_id e payment_method_id são obrigatórios',
            });
        }

        // Validate CPF/CNPJ with check digits for Pix and Boleto before calling Mercado Pago
        if (payment_method_id === 'pix' || payment_method_id === 'bolbradesco') {
            const effectiveDoc = cleanDocument(document_number || req.client.document_number);
            if (!effectiveDoc || !isValidCpfCnpj(effectiveDoc)) {
                return res.status(400).json({
                    success: false,
                    code: 'INVALID_DOCUMENT',
                    error: 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido para gerar o pagamento.',
                });
            }
        }

        // Save CPF/CNPJ and address if provided
        if (document_number || zip_code) {
            await db.execute(
                `UPDATE clients SET 
                 document_number = COALESCE(?, document_number),
                 zip_code = COALESCE(?, zip_code),
                 street_name = COALESCE(?, street_name),
                 street_number = COALESCE(?, street_number),
                 neighborhood = COALESCE(?, neighborhood),
                 city = COALESCE(?, city),
                 federal_unit = COALESCE(?, federal_unit)
                 WHERE id = ?`,
                [
                    document_number || null,
                    zip_code || null,
                    street_name || null,
                    street_number || null,
                    neighborhood || null,
                    city || null,
                    federal_unit || null,
                    req.client.id
                ]
            );
            if (document_number) req.client.document_number = document_number;
            if (zip_code) req.client.zip_code = zip_code;
            if (street_name) req.client.street_name = street_name;
            if (street_number) req.client.street_number = street_number;
            if (neighborhood) req.client.neighborhood = neighborhood;
            if (city) req.client.city = city;
            if (federal_unit) req.client.federal_unit = federal_unit;
        }

        const plan = await Plan.findById(plan_id);
        if (!plan || !plan.is_active) {
            return res.status(404).json({ success: false, error: 'Plano não encontrado ou inativo.' });
        }

        if (plan.is_trial || parseFloat(plan.monthly_price) <= 0) {
            return res.status(400).json({
                success: false,
                error: 'O plano Trial Grátis não precisa de pagamento. Ele é ativado gratuitamente.',
            });
        }

        const cycle = billing_cycle === 'annual' ? 'annual' : 'monthly';

        // Guard: prevent downgrade if current storage usage exceeds target plan limit
        const storageUsed = await File.getStorageUsed(req.client.id);
        if (storageUsed > Number(plan.storage_limit_bytes)) {
            return res.status(403).json({
                success: false,
                code: 'DOWNGRADE_EXCEEDS_LIMIT',
                error: `Seu uso atual (${formatBytes(storageUsed)}) excede o limite do plano ${plan.name} (${formatBytes(Number(plan.storage_limit_bytes))}). Exclua alguns arquivos ou escolha um plano maior.`,
            });
        }

        // Guard: prevent duplicate purchase of identical active paid plan & cycle (unless expiring within 7 days)
        const currentState = await Subscription.getEffectiveAccountState(req.client.id);
        if (
            currentState.state === 'active' &&
            !currentState.is_trial &&
            currentState.plan_id === plan.id &&
            currentState.billing_cycle === cycle &&
            currentState.days_remaining > 7
        ) {
            return res.status(409).json({
                success: false,
                code: 'ALREADY_ON_PLAN',
                error: `Você já possui o plano ${plan.name} (${cycle === 'annual' ? 'Anual' : 'Mensal'}) ativo por mais ${currentState.days_remaining} dias.`,
            });
        }

        // Create new subscription as pending_payment (cancels old pending_payment subs cleanly)
        const subscriptionId = await Subscription.changePlan(req.client.id, plan.id, cycle);

        // Create transparent payment via MP API
        const paymentResult = await mp.createTransparentPayment({
            client: req.client,
            plan,
            billingCycle: cycle,
            subscriptionId,
            paymentMethodId: payment_method_id,
            token,
            installments: installments || 1,
            issuerId: issuer_id,
            payerEmail: payer_email || req.client.email,
        });

        const price = cycle === 'annual'
            ? parseFloat(plan.annual_price)
            : parseFloat(plan.monthly_price);

        const mappedStatus = paymentResult.status === 'approved'
            ? 'approved'
            : (['rejected', 'cancelled'].includes(paymentResult.status) ? paymentResult.status : 'pending');

        // Record payment
        await db.insert(
            `INSERT INTO payments (client_id, subscription_id, mp_payment_id, mp_status, amount, description, status, paid_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                req.client.id,
                subscriptionId,
                String(paymentResult.payment_id),
                paymentResult.status,
                price,
                `Plano ${plan.name} (${cycle})`,
                mappedStatus,
                paymentResult.status === 'approved' ? new Date() : null,
            ]
        );

        // If instantly approved (credit card), activate subscription immediately
        if (paymentResult.status === 'approved') {
            const activated = await Subscription.activatePaid(subscriptionId);
            if (activated) {
                notifySubscriptionActivated(subscriptionId).catch(() => {});
            }
            console.log(`✅ Transparent payment approved: subscription ${subscriptionId} activated`);
        } else if (['rejected', 'cancelled'].includes(paymentResult.status)) {
            await db.execute(
                `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW()
                 WHERE id = ? AND status = 'pending_payment'`,
                [subscriptionId]
            );
            console.log(`❌ Transparent payment ${paymentResult.status}: pending subscription ${subscriptionId} cancelled.`);
        }

        const rejectionMessages = {
            cc_rejected_insufficient_amount: 'Saldo ou limite insuficiente no cartão.',
            cc_rejected_bad_filled_card_number: 'Número do cartão inválido. Confira os dígitos.',
            cc_rejected_bad_filled_date: 'Data de validade do cartão inválida.',
            cc_rejected_bad_filled_security_code: 'Código de segurança (CVV) inválido.',
            cc_rejected_bad_filled_other: 'Dados do cartão incorretos. Revise e tente novamente.',
            cc_rejected_call_for_authorize: 'Pagamento não autorizado pelo emissor. Contate o banco do cartão.',
            cc_rejected_card_disabled: 'Cartão desativado. Ative o cartão junto ao banco.',
            cc_rejected_high_risk: 'Pagamento recusado por segurança. Tente via Pix ou outro cartão.',
            cc_rejected_other_reason: 'Pagamento recusado pelo banco emissor.',
        };

        const friendlyError = paymentResult.status === 'rejected'
            ? (rejectionMessages[paymentResult.status_detail] || 'Pagamento recusado pelo emissor do cartão. Tente outro cartão ou pague via Pix.')
            : null;

        res.json({
            success: true,
            data: {
                subscription_id: subscriptionId,
                plan: plan.name,
                billing_cycle: cycle,
                price,
                payment: {
                    ...paymentResult,
                    friendly_message: friendlyError,
                },
            },
            message: paymentResult.status === 'approved'
                ? 'Pagamento aprovado! Sua assinatura foi ativada imediatamente.'
                : (friendlyError || 'Pagamento gerado. Aguardando confirmação.'),
        });
    } catch (err) {
        console.error('Transparent payment error:', err);
        res.status(500).json({
            success: false,
            error: err.message || 'Falha ao processar pagamento',
        });
    }
});

// ---- 13c. Real-time Payment Status Polling (Pix / Boleto) ----
app.get('/api/payments/:mpPaymentId/status', authMiddleware, async (req, res) => {
    try {
        const mpPaymentId = String(req.params.mpPaymentId).trim();
        const paymentRow = await db.queryOne(
            'SELECT * FROM payments WHERE mp_payment_id = ? AND client_id = ? ORDER BY created_at DESC LIMIT 1',
            [mpPaymentId, req.client.id]
        );

        if (!paymentRow) {
            return res.status(404).json({ success: false, error: 'Pagamento não encontrado.' });
        }

        let currentStatus = paymentRow.status;
        let mpStatus = paymentRow.mp_status;
        let subscriptionActivated = false;

        // If still pending locally, check Mercado Pago directly for instant confirmation
        if (currentStatus === 'pending' && process.env.MP_ACCESS_TOKEN) {
            try {
                const mpInfo = await mp.getPayment(mpPaymentId);
                mpStatus = mpInfo.status;
                const statusMap = {
                    approved: 'approved',
                    pending: 'pending',
                    in_process: 'pending',
                    rejected: 'rejected',
                    refunded: 'refunded',
                    cancelled: 'cancelled',
                    charged_back: 'refunded',
                };
                const mapped = statusMap[mpStatus] || 'pending';

                if (mapped !== currentStatus) {
                    currentStatus = mapped;
                    await db.execute(
                        `UPDATE payments SET mp_status = ?, status = ?,
                         paid_at = IF(? = 'approved', NOW(), paid_at), updated_at = NOW()
                         WHERE id = ?`,
                        [mpStatus, currentStatus, currentStatus, paymentRow.id]
                    );

                    if (currentStatus === 'approved' && paymentRow.subscription_id) {
                        subscriptionActivated = await Subscription.activatePaid(paymentRow.subscription_id);
                        if (subscriptionActivated) {
                            notifySubscriptionActivated(paymentRow.subscription_id).catch(() => {});
                        }
                    } else if (['rejected', 'cancelled', 'refunded'].includes(currentStatus) && paymentRow.subscription_id) {
                        await db.execute(
                            `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW()
                             WHERE id = ? AND status = 'pending_payment'`,
                            [paymentRow.subscription_id]
                        );
                    }
                }
            } catch (pollErr) {
                console.warn(`[Payment Poll] Could not query MP payment ${mpPaymentId}:`, pollErr.message);
            }
        }

        res.json({
            success: true,
            data: {
                payment_id: mpPaymentId,
                status: currentStatus,
                mp_status: mpStatus,
                subscription_id: paymentRow.subscription_id,
                subscription_activated: subscriptionActivated || currentStatus === 'approved',
            },
        });
    } catch (err) {
        console.error('Payment status poll error:', err);
        res.status(500).json({ success: false, error: 'Falha ao consultar status do pagamento.' });
    }
});

// ---- 13d. Expose MP Public Key for Frontend SDK ----
app.get('/api/payments/public-key', (req, res) => {
    const publicKey = process.env.MP_PUBLIC_KEY;
    if (!publicKey) {
        return res.status(500).json({ success: false, error: 'MP_PUBLIC_KEY not configured' });
    }
    res.json({ success: true, public_key: publicKey });
});

// ---- 14. Payment Success Redirect ----
app.get('/api/payments/success', async (req, res) => {
    const { payment_id } = req.query;
    res.redirect(`/dashboard.html?payment=success&payment_id=${payment_id || ''}`);
});

// ---- 15. Payment Failure Redirect ----
app.get('/api/payments/failure', async (req, res) => {
    res.redirect('/dashboard.html?payment=failure');
});

// ---- 16. Payment Pending Redirect ----
app.get('/api/payments/pending', async (req, res) => {
    res.redirect('/dashboard.html?payment=pending');
});

// ---- 17. Payment History ----
app.get('/api/payments/history', authMiddleware, async (req, res) => {
    try {
        const payments = await db.query(
            `SELECT p.*, s.billing_cycle, pl.name AS plan_name
             FROM payments p
             LEFT JOIN subscriptions s ON s.id = p.subscription_id
             LEFT JOIN plans pl ON pl.id = s.plan_id
             WHERE p.client_id = ?
             ORDER BY p.created_at DESC`,
            [req.client.id]
        );

        res.json({
            success: true,
            data: payments.map(p => ({
                id: p.id,
                plan: p.plan_name,
                amount: parseFloat(p.amount),
                currency: p.currency,
                status: p.status,
                mp_status: p.mp_status,
                description: p.description,
                paid_at: p.paid_at,
                created_at: p.created_at,
            })),
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ====================================================
// CRON JOBS
// ====================================================

// Cleanup expired files (every hour)
cron.schedule('0 * * * *', async () => {
    console.log('[Cron] Running expired files cleanup...');
    try {
        const expiredFiles = await File.findExpired();
        for (const f of expiredFiles) {
            await gcs.deleteFile(f.storage_path);
            await File.softDelete(f.uuid);
            console.log(`[Cron] Cleaned up expired file: ${f.uuid}`);
        }
        if (expiredFiles.length > 0) {
            console.log(`[Cron] Cleaned up ${expiredFiles.length} expired files`);
        }
    } catch (err) {
        console.error('[Cron] Cleanup error:', err);
    }
});

// ====================================================
// ALBUM ROUTES (Álbuns/Pastas Virtuais)
// ====================================================

// ---- AL1. Create Album ----
app.post('/api/albums', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const { name, description } = req.body;

        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, error: 'O nome do álbum é obrigatório.' });
        }

        const trimmedName = name.trim();
        if (trimmedName.length > 100) {
            return res.status(400).json({ success: false, error: 'O nome do álbum deve ter no máximo 100 caracteres.' });
        }

        // Check for duplicate name
        const exists = await Album.nameExists(req.client.id, trimmedName);
        if (exists) {
            return res.status(409).json({
                success: false,
                error: 'Já existe um álbum com este nome.',
                code: 'ALBUM_NAME_EXISTS',
            });
        }

        const albumId = await Album.create(req.client.id, trimmedName, description || null);

        res.status(201).json({
            success: true,
            data: {
                id: albumId,
                name: trimmedName,
                description: description || null,
                file_count: 0,
            },
            message: 'Álbum criado com sucesso.',
        });
    } catch (err) {
        console.error('Create album error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- AL2. List My Albums ----
app.get('/api/albums', authMiddleware, requireReadAccess, async (req, res) => {
    try {
        const albums = await Album.findByClient(req.client.id);

        res.json({
            success: true,
            count: albums.length,
            data: albums.map(a => ({
                id: a.id,
                name: a.name,
                description: a.description,
                file_count: a.file_count,
                total_size_bytes: Number(a.total_bytes),
                total_size_formatted: formatBytes(Number(a.total_bytes)),
                created_at: a.created_at,
                updated_at: a.updated_at,
            })),
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- AL3. Get Album Details ----
app.get('/api/albums/:id', authMiddleware, requireReadAccess, async (req, res) => {
    try {
        const album = await Album.findById(parseInt(req.params.id));
        if (!album) {
            return res.status(404).json({ success: false, error: 'Álbum não encontrado.' });
        }

        if (album.client_id !== req.client.id) {
            return res.status(403).json({ success: false, error: 'Acesso não autorizado.' });
        }

        const fileCount = await Album.countFiles(album.id);

        res.json({
            success: true,
            data: {
                id: album.id,
                name: album.name,
                description: album.description,
                file_count: fileCount,
                created_at: album.created_at,
                updated_at: album.updated_at,
            },
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- AL4. Update Album ----
app.put('/api/albums/:id', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const album = await Album.findById(parseInt(req.params.id));
        if (!album) {
            return res.status(404).json({ success: false, error: 'Álbum não encontrado.' });
        }

        if (album.client_id !== req.client.id) {
            return res.status(403).json({ success: false, error: 'Acesso não autorizado.' });
        }

        const { name, description } = req.body;

        if (name !== undefined) {
            const trimmedName = name.trim();
            if (!trimmedName) {
                return res.status(400).json({ success: false, error: 'O nome do álbum não pode ser vazio.' });
            }
            if (trimmedName.length > 100) {
                return res.status(400).json({ success: false, error: 'O nome do álbum deve ter no máximo 100 caracteres.' });
            }

            const exists = await Album.nameExists(req.client.id, trimmedName, album.id);
            if (exists) {
                return res.status(409).json({ success: false, error: 'Já existe um álbum com este nome.', code: 'ALBUM_NAME_EXISTS' });
            }
        }

        await Album.update(album.id, {
            name: name !== undefined ? name.trim() : undefined,
            description: description !== undefined ? description : undefined,
        });

        const updated = await Album.findById(album.id);

        res.json({
            success: true,
            data: {
                id: updated.id,
                name: updated.name,
                description: updated.description,
                updated_at: updated.updated_at,
            },
            message: 'Álbum atualizado com sucesso.',
        });
    } catch (err) {
        console.error('Update album error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- AL5. Delete Album ----
app.delete('/api/albums/:id', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const album = await Album.findById(parseInt(req.params.id));
        if (!album) {
            return res.status(404).json({ success: false, error: 'Álbum não encontrado.' });
        }

        if (album.client_id !== req.client.id) {
            return res.status(403).json({ success: false, error: 'Acesso não autorizado.' });
        }

        const fileCount = await Album.countFiles(album.id);
        await Album.delete(album.id);

        res.json({
            success: true,
            message: `Álbum "${album.name}" excluído com sucesso. ${fileCount} arquivo(s) foram desvinculados.`,
        });
    } catch (err) {
        console.error('Delete album error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- AL6. List Files in Album ----
app.get('/api/albums/:id/files', authMiddleware, requireReadAccess, async (req, res) => {
    try {
        const album = await Album.findById(parseInt(req.params.id));
        if (!album) {
            return res.status(404).json({ success: false, error: 'Álbum não encontrado.' });
        }

        if (album.client_id !== req.client.id) {
            return res.status(403).json({ success: false, error: 'Acesso não autorizado.' });
        }

        const { category, limit, offset } = req.query;
        const parsedLimit = limit ? parseInt(limit, 10) : 20;
        const parsedOffset = offset ? parseInt(offset, 10) : 0;

        const files = await File.findByClient(req.client.id, {
            category,
            album_id: album.id,
            limit: isNaN(parsedLimit) ? 20 : parsedLimit,
            offset: isNaN(parsedOffset) ? 0 : parsedOffset,
        });

        const total = await Album.countFiles(album.id);

        res.json({
            success: true,
            album: { id: album.id, name: album.name },
            count: files.length,
            total,
            data: files.map(f => ({
                uuid: f.uuid,
                title: f.original_name,
                category: f.category,
                mime_type: f.mime_type,
                size: Number(f.size_bytes),
                size_formatted: formatBytes(Number(f.size_bytes)),
                public_url: f.public_url,
                protected_url: f.protected_url,
                visibility: f.visibility,
                created_at: f.created_at,
            })),
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- AL7. Move File to Album ----
app.put('/api/files/:uuid/album', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const file = await File.findByUuid(req.params.uuid);
        if (!file) {
            return res.status(404).json({ success: false, error: 'Arquivo não encontrado.' });
        }

        if (file.client_id !== req.client.id) {
            return res.status(403).json({ success: false, error: 'Você não é o dono deste arquivo.' });
        }

        const { album_id } = req.body;

        // Allow null to remove from album
        if (album_id !== null && album_id !== undefined) {
            const album = await Album.findById(parseInt(album_id));
            if (!album || album.client_id !== req.client.id) {
                return res.status(400).json({ success: false, error: 'Álbum não encontrado ou não pertence a você.' });
            }
        }

        await File.updateAlbum(req.params.uuid, album_id !== null && album_id !== undefined ? parseInt(album_id) : null);

        const targetAlbumName = album_id ? (await Album.findById(parseInt(album_id)))?.name : null;

        res.json({
            success: true,
            data: {
                uuid: file.uuid,
                album_id: album_id !== null && album_id !== undefined ? parseInt(album_id) : null,
                album_name: targetAlbumName || null,
            },
            message: album_id ? `Arquivo movido para o álbum "${targetAlbumName}".` : 'Arquivo removido do álbum.',
        });
    } catch (err) {
        console.error('Move file to album error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ====================================================
// ADMIN ROUTES
// ====================================================

const adminAuth = require('./middleware/adminAuth');

// ---- A1. Admin Dashboard Stats ----
app.get('/api/admin/stats', adminAuth, async (req, res) => {
    try {
        const totalClients = await db.queryOne('SELECT COUNT(*) as total FROM clients');
        const activeClients = await db.queryOne("SELECT COUNT(*) as total FROM clients WHERE status = 'active'");
        const suspendedClients = await db.queryOne("SELECT COUNT(*) as total FROM clients WHERE status = 'suspended'");

        const activeSubs = await db.queryOne("SELECT COUNT(*) as total FROM subscriptions WHERE status = 'active'");
        const trialSubs = await db.queryOne("SELECT COUNT(*) as total FROM subscriptions WHERE status = 'trial'");
        const graceSubs = await db.queryOne("SELECT COUNT(*) as total FROM subscriptions WHERE status = 'grace_readonly'");
        const lockedSubs = await db.queryOne("SELECT COUNT(*) as total FROM subscriptions WHERE status = 'paywall_locked'");
        const pendingSubs = await db.queryOne("SELECT COUNT(*) as total FROM subscriptions WHERE status = 'pending_payment'");

        const totalFiles = await db.queryOne("SELECT COUNT(*) as total FROM files WHERE is_deleted = FALSE AND (expires_at IS NULL OR expires_at > NOW())");
        const totalStorage = await db.queryOne("SELECT COALESCE(SUM(size_bytes), 0) as total FROM files WHERE is_deleted = FALSE AND (expires_at IS NULL OR expires_at > NOW())");

        const revenue = await db.queryOne("SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE status = 'approved'");
        const pendingRevenue = await db.queryOne("SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE status = 'pending'");

        const planBreakdown = await db.query(
            `SELECT p.name, COUNT(s.id) as count
             FROM plans p
             LEFT JOIN subscriptions s ON s.plan_id = p.id AND s.status = 'active'
             WHERE p.is_active = TRUE
             GROUP BY p.id, p.name
             ORDER BY p.id`
        );

        const recentClients = await db.query(
            'SELECT id, email, name, whatsapp, status, created_at FROM clients ORDER BY created_at DESC LIMIT 5'
        );

        res.json({
            success: true,
            data: {
                clients: {
                    total: totalClients.total,
                    active: activeClients.total,
                    suspended: suspendedClients.total,
                },
                subscriptions: {
                    active: activeSubs.total,
                    trial: trialSubs.total,
                    grace_readonly: graceSubs.total,
                    paywall_locked: lockedSubs.total,
                    pending_payment: pendingSubs.total,
                },
                files: {
                    total: totalFiles.total,
                    total_storage_bytes: Number(totalStorage.total),
                    total_storage_formatted: formatBytes(Number(totalStorage.total)),
                },
                revenue: {
                    approved: parseFloat(revenue.total),
                    pending: parseFloat(pendingRevenue.total),
                },
                plan_breakdown: planBreakdown,
                recent_clients: recentClients,
            },
        });
    } catch (err) {
        console.error('Admin stats error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A2. Admin List Clients ----
app.get('/api/admin/clients', adminAuth, async (req, res) => {
    try {
        const { search, status, limit, offset } = req.query;
        const parsedLimit = limit ? parseInt(limit, 10) : 20;
        const parsedOffset = offset ? parseInt(offset, 10) : 0;

        const filters = {
            search: search || null,
            status: status || null,
            limit: isNaN(parsedLimit) ? 20 : parsedLimit,
            offset: isNaN(parsedOffset) ? 0 : parsedOffset,
        };

        const clients = await Client.findAllPaginated(filters);
        const total = await Client.countAll(filters);

        // For each client, get their effective account state and storage info
        const data = [];
        for (const c of clients) {
            const state = await Subscription.getEffectiveAccountState(c.id);
            const sub = state.subscription;
            const storageUsed = await File.getStorageUsed(c.id);
            const fileCount = await File.countByClient(c.id);

            data.push({
                id: c.id,
                email: c.email,
                name: c.name,
                whatsapp: c.whatsapp,
                status: c.status,
                is_admin: !!c.is_admin,
                created_at: c.created_at,
                plan: sub ? sub.plan_name : 'Sem plano',
                billing_cycle: sub?.billing_cycle || null,
                subscription_status: state.state,
                is_trial: state.is_trial,
                expires_at: state.expires_at || null,
                storage_used_bytes: storageUsed,
                storage_used_formatted: formatBytes(storageUsed),
                storage_limit_bytes: state.storage_limit_bytes || 0,
                storage_limit_formatted: formatBytes(state.storage_limit_bytes || 0),
                files_count: fileCount,
            });
        }

        res.json({
            success: true,
            count: data.length,
            total,
            data,
        });
    } catch (err) {
        console.error('Admin list clients error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A3. Admin Get Client Detail ----
app.get('/api/admin/clients/:id', adminAuth, async (req, res) => {
    try {
        const client = await Client.findById(parseInt(req.params.id));
        if (!client) {
            return res.status(404).json({ success: false, error: 'Cliente não encontrado' });
        }

        const sub = await Subscription.findActiveByClient(client.id);
        const storageUsed = await File.getStorageUsed(client.id);
        const fileCount = await File.countByClient(client.id);
        const breakdown = await File.getStorageBreakdown(client.id);
        const subHistory = await Subscription.getHistory(client.id);

        const payments = await db.query(
            `SELECT p.*, pl.name AS plan_name
             FROM payments p
             LEFT JOIN subscriptions s ON s.id = p.subscription_id
             LEFT JOIN plans pl ON pl.id = s.plan_id
             WHERE p.client_id = ?
             ORDER BY p.created_at DESC LIMIT 10`,
            [client.id]
        );

        res.json({
            success: true,
            data: {
                id: client.id,
                email: client.email,
                name: client.name,
                whatsapp: client.whatsapp,
                status: client.status,
                is_admin: !!client.is_admin,
                created_at: client.created_at,
                subscription: sub ? {
                    plan: sub.plan_name,
                    billing_cycle: sub.billing_cycle,
                    status: sub.status,
                    expires_at: sub.expires_at,
                    storage_limit: formatBytes(Number(sub.storage_limit_bytes)),
                } : null,
                storage: {
                    used_bytes: storageUsed,
                    used_formatted: formatBytes(storageUsed),
                    files_count: fileCount,
                    breakdown: breakdown.map(b => ({
                        category: b.category,
                        count: b.file_count,
                        size_formatted: formatBytes(Number(b.total_bytes)),
                    })),
                },
                subscription_history: subHistory.map(s => ({
                    plan: s.plan_name,
                    billing_cycle: s.billing_cycle,
                    status: s.status,
                    started_at: s.started_at,
                    expires_at: s.expires_at,
                })),
                recent_payments: payments.map(p => ({
                    amount: parseFloat(p.amount),
                    status: p.status,
                    description: p.description,
                    created_at: p.created_at,
                })),
            },
        });
    } catch (err) {
        console.error('Admin client detail error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A4. Admin Update Client Status ----
app.put('/api/admin/clients/:id/status', adminAuth, async (req, res) => {
    try {
        const { status } = req.body;
        const clientId = parseInt(req.params.id);

        const validStatuses = ['active', 'suspended', 'cancelled'];
        if (!status || !validStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                error: `Status inválido. Use um de: ${validStatuses.join(', ')}`,
            });
        }

        const client = await Client.findById(clientId);
        if (!client) {
            return res.status(404).json({ success: false, error: 'Cliente não encontrado' });
        }

        // Prevent admin from modifying own status
        if (client.id === req.client.id) {
            return res.status(403).json({
                success: false,
                error: 'Você não pode alterar seu próprio status.',
            });
        }

        await db.execute('UPDATE clients SET status = ? WHERE id = ?', [status, clientId]);

        console.log(`[Admin] Client ${client.email} status changed to "${status}" by admin ${req.client.email}`);

        res.json({
            success: true,
            data: {
                id: client.id,
                email: client.email,
                previous_status: client.status,
                new_status: status,
            },
            message: `Status do cliente atualizado para "${status}".`,
        });
    } catch (err) {
        console.error('Admin update status error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A5. Delete Client (Wipe Data) ----
app.delete('/api/admin/clients/:id', adminAuth, async (req, res) => {
    try {
        const clientId = parseInt(req.params.id);
        
        // Prevent admin from deleting themselves
        if (clientId === req.client.id) {
            return res.status(403).json({ success: false, error: 'Você não pode excluir sua própria conta administrativa.' });
        }

        const client = await Client.findById(clientId);
        if (!client) {
            return res.status(404).json({ success: false, error: 'Cliente não encontrado.' });
        }

        // 1. Apagar arquivos físicos do GCS
        const files = await db.query('SELECT storage_path FROM files WHERE client_id = ? AND storage_path IS NOT NULL', [clientId]);
        
        let deletedCount = 0;
        let failedCount = 0;
        for (const f of files) {
            try {
                // Ignore missing files or false returns, we just want to attempt to clean up
                await gcs.deleteFile(f.storage_path);
                deletedCount++;
            } catch (err) {
                console.warn(`[GCS Warning] Falha ao deletar ${f.storage_path}:`, err.message);
                failedCount++;
            }
        }

        // 2. Apagar Cliente do Banco (CASCADE apagará as linahs atreladas em db.files, db.subscriptions, etc)
        await db.execute('DELETE FROM clients WHERE id = ?', [clientId]);

        console.log(`[Admin] Client ${client.email} DELETED. GCS: ${deletedCount} files removed, ${failedCount} failed.`);

        res.json({ success: true, message: 'Cliente e todos os dados foram excluídos permanentemente.' });
    } catch (err) {
        console.error('Admin delete client error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A5b. Admin Send Message to Single Client (System, WhatsApp or Email) ----
app.post('/api/admin/clients/:id/message', adminAuth, async (req, res) => {
    try {
        const clientId = parseInt(req.params.id, 10);
        const { channel, template_key, subject, message } = req.body;

        if (!['system', 'email', 'whatsapp'].includes(channel)) {
            return res.status(400).json({ success: false, error: 'Canal inválido. Use "system", "email" ou "whatsapp".' });
        }

        if (!message || !String(message).trim()) {
            return res.status(400).json({ success: false, error: 'A mensagem é obrigatória.' });
        }

        const client = await Client.findById(clientId);
        if (!client) {
            return res.status(404).json({ success: false, error: 'Cliente não encontrado.' });
        }

        const cleanMsg = String(message).trim();
        const cleanSubject = subject ? String(subject).trim().slice(0, 200) : null;

        // Mark any unread client replies as read since admin is responding
        await db.execute(
            `UPDATE admin_messages SET read_at = NOW()
             WHERE client_id = ? AND sender_type = 'client' AND read_at IS NULL`,
            [client.id]
        );

        if (channel === 'system') {
            const msgId = await db.insert(
                `INSERT INTO admin_messages (client_id, admin_id, sender_type, channel, template_key, subject, message, status)
                 VALUES (?, ?, 'admin', 'system', ?, ?, ?, 'sent')`,
                [client.id, req.client.id, template_key || null, cleanSubject, cleanMsg]
            );
            return res.json({
                success: true,
                data: { id: msgId, channel: 'system', status: 'sent' },
                message: `Mensagem enviada via sistema para ${client.name || client.email}.`,
            });
        }

        if (channel === 'whatsapp') {
            let digits = String(client.whatsapp || '').replace(/\D/g, '');
            if (!digits) {
                return res.status(400).json({ success: false, error: 'Este cliente não possui número de WhatsApp cadastrado.' });
            }
            if (digits.length === 10 || digits.length === 11) {
                digits = '55' + digits;
            }
            const whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(cleanMsg)}`;

            const msgId = await db.insert(
                `INSERT INTO admin_messages (client_id, admin_id, sender_type, channel, template_key, subject, message, status)
                 VALUES (?, ?, 'admin', 'whatsapp', ?, NULL, ?, 'opened')`,
                [client.id, req.client.id, template_key || null, cleanMsg]
            );

            return res.json({
                success: true,
                data: { id: msgId, channel: 'whatsapp', whatsapp_url: whatsappUrl },
                message: 'Link do WhatsApp gerado e registrado no histórico.',
            });
        }

        // Email channel
        if (!cleanSubject) {
            return res.status(400).json({ success: false, error: 'O assunto do e-mail é obrigatório.' });
        }

        const sent = await sendAdminCustomEmail(client.email, client.name, cleanSubject, cleanMsg, req.client.email);
        const status = sent ? 'sent' : 'failed';

        const msgId = await db.insert(
            `INSERT INTO admin_messages (client_id, admin_id, sender_type, channel, template_key, subject, message, status)
             VALUES (?, ?, 'admin', 'email', ?, ?, ?, ?)`,
            [client.id, req.client.id, template_key || null, cleanSubject, cleanMsg, status]
        );

        if (!sent) {
            return res.status(502).json({
                success: false,
                error: 'Não foi possível enviar o e-mail (verifique as credenciais SMTP/Resend). A tentativa foi registrada no histórico.',
            });
        }

        res.json({
            success: true,
            data: { id: msgId, channel: 'email', status: 'sent' },
            message: `E-mail enviado com sucesso para ${client.email}.`,
        });
    } catch (err) {
        console.error('Admin send message error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A5c. Admin List Messages Thread for a Client ----
app.get('/api/admin/clients/:id/messages', adminAuth, async (req, res) => {
    try {
        const clientId = parseInt(req.params.id, 10);
        if (req.query.mark_read === 'true') {
            await db.execute(
                `UPDATE admin_messages SET read_at = NOW()
                 WHERE client_id = ? AND sender_type = 'client' AND read_at IS NULL`,
                [clientId]
            );
        }

        const rows = await db.query(
            `SELECT m.id, m.sender_type, m.channel, m.template_key, m.broadcast_id, m.subject, m.message, m.status, m.read_at, m.created_at,
                    a.name AS admin_name, a.email AS admin_email
             FROM admin_messages m
             LEFT JOIN clients a ON a.id = m.admin_id
             WHERE m.client_id = ?
             ORDER BY m.created_at ASC
             LIMIT 100`,
            [clientId]
        );

        res.json({ success: true, data: rows });
    } catch (err) {
        console.error('Admin list messages error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A5d. Admin Broadcast 1-to-Many (System, Email or WhatsApp Queue) ----
app.post('/api/admin/messages/broadcast', adminAuth, async (req, res) => {
    try {
        const { channel, client_ids, segment, plan_id, template_key, subject, message } = req.body;

        if (!['system', 'email', 'whatsapp'].includes(channel)) {
            return res.status(400).json({ success: false, error: 'Canal inválido. Use "system", "email" ou "whatsapp".' });
        }
        if (!message || !String(message).trim()) {
            return res.status(400).json({ success: false, error: 'A mensagem é obrigatória.' });
        }
        if (channel === 'email' && (!subject || !String(subject).trim())) {
            return res.status(400).json({ success: false, error: 'O assunto do e-mail é obrigatório.' });
        }

        // Resolve target clients
        let targetClients = [];
        if (Array.isArray(client_ids) && client_ids.length > 0) {
            const cleanIds = client_ids.map(id => parseInt(id, 10)).filter(n => !isNaN(n));
            if (cleanIds.length > 0) {
                const placeholders = cleanIds.map(() => '?').join(',');
                targetClients = await db.query(
                    `SELECT id, name, email, whatsapp, status FROM clients WHERE id IN (${placeholders})`,
                    cleanIds
                );
            }
        } else if (segment) {
            const allClients = await db.query(
                "SELECT id, name, email, whatsapp, status FROM clients WHERE is_admin = FALSE AND status = 'active' ORDER BY created_at DESC"
            );
            for (const c of allClients) {
                const st = await Subscription.getEffectiveAccountState(c.id);
                c._planName = st.plan_name || 'SnapID';
                c._state = st.state;
                c._planId = st.plan_id || null;

                if (segment === 'all_active') targetClients.push(c);
                else if (segment === 'trial' && st.state === 'trial') targetClients.push(c);
                else if (segment === 'grace_readonly' && st.state === 'grace_readonly') targetClients.push(c);
                else if (segment === 'paywall_locked' && st.state === 'paywall_locked') targetClients.push(c);
                else if (segment === 'plan' && plan_id && Number(st.plan_id) === Number(plan_id)) targetClients.push(c);
            }
        }

        if (!targetClients.length) {
            return res.status(400).json({ success: false, error: 'Nenhum cliente encontrado para os critérios selecionados.' });
        }

        // Hydrate plan name for explicitly selected clients
        for (const c of targetClients) {
            if (!c._planName) {
                const st = await Subscription.getEffectiveAccountState(c.id);
                c._planName = st.plan_name || 'SnapID';
            }
        }

        const broadcastId = crypto.randomUUID();
        const rawMsg = String(message).trim();
        const rawSubj = subject ? String(subject).trim().slice(0, 200) : null;

        const personalize = (tpl, c) => {
            if (!tpl) return null;
            const firstName = (c.name || 'cliente').trim().split(/\s+/)[0];
            return tpl.replace(/\{nome\}/g, firstName).replace(/\{plano\}/g, c._planName || 'SnapID');
        };

        if (channel === 'system') {
            for (const c of targetClients) {
                const pMsg = personalize(rawMsg, c);
                const pSubj = personalize(rawSubj, c);
                await db.insert(
                    `INSERT INTO admin_messages (client_id, admin_id, sender_type, channel, template_key, broadcast_id, subject, message, status)
                     VALUES (?, ?, 'admin', 'system', ?, ?, ?, ?, 'sent')`,
                    [c.id, req.client.id, template_key || null, broadcastId, pSubj, pMsg]
                );
            }
            return res.json({
                success: true,
                data: { broadcast_id: broadcastId, channel: 'system', total: targetClients.length, sent: targetClients.length, failed: 0 },
                message: `Mensagem via sistema entregue para ${targetClients.length} cliente(s).`,
            });
        }

        if (channel === 'email') {
            let sentCount = 0;
            let failedCount = 0;
            for (const c of targetClients) {
                const pMsg = personalize(rawMsg, c);
                const pSubj = personalize(rawSubj, c);
                const ok = await sendAdminCustomEmail(c.email, c.name, pSubj, pMsg, req.client.email);
                if (ok) sentCount++; else failedCount++;
                await db.insert(
                    `INSERT INTO admin_messages (client_id, admin_id, sender_type, channel, template_key, broadcast_id, subject, message, status)
                     VALUES (?, ?, 'admin', 'email', ?, ?, ?, ?, ?)`,
                    [c.id, req.client.id, template_key || null, broadcastId, pSubj, pMsg, ok ? 'sent' : 'failed']
                );
            }
            return res.json({
                success: true,
                data: { broadcast_id: broadcastId, channel: 'email', total: targetClients.length, sent: sentCount, failed: failedCount },
                message: `Envio concluído: ${sentCount} e-mail(s) enviado(s)${failedCount ? `, ${failedCount} falha(s)` : ''}.`,
            });
        }

        // WhatsApp guided queue (1/N)
        const queue = [];
        let skippedNoWhatsapp = 0;
        for (const c of targetClients) {
            let digits = String(c.whatsapp || '').replace(/\D/g, '');
            if (digits.length < 10) {
                skippedNoWhatsapp++;
                continue;
            }
            if (digits.length === 10 || digits.length === 11) digits = '55' + digits;
            const pMsg = personalize(rawMsg, c);
            const whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(pMsg)}`;

            const msgId = await db.insert(
                `INSERT INTO admin_messages (client_id, admin_id, sender_type, channel, template_key, broadcast_id, subject, message, status)
                 VALUES (?, ?, 'admin', 'whatsapp', ?, ?, NULL, ?, 'opened')`,
                [c.id, req.client.id, template_key || null, broadcastId, pMsg]
            );
            queue.push({
                message_id: msgId,
                client_id: c.id,
                name: c.name || c.email,
                email: c.email,
                whatsapp: c.whatsapp,
                plan: c._planName,
                message: pMsg,
                whatsapp_url: whatsappUrl,
            });
        }

        res.json({
            success: true,
            data: {
                broadcast_id: broadcastId,
                channel: 'whatsapp',
                total: queue.length,
                skipped_no_whatsapp: skippedNoWhatsapp,
                whatsapp_queue: queue,
            },
            message: `Fila de WhatsApp preparada com ${queue.length} destinatário(s).`,
        });
    } catch (err) {
        console.error('Admin broadcast error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A5e. Admin Inbox — List All Conversations & Unread Client Replies ----
app.get('/api/admin/messages/conversations', adminAuth, async (req, res) => {
    try {
        const rows = await db.query(
            `SELECT c.id AS client_id, c.name, c.email, c.whatsapp, c.status,
                    COUNT(m.id) AS total_messages,
                    SUM(CASE WHEN m.sender_type = 'client' AND m.read_at IS NULL THEN 1 ELSE 0 END) AS unread_from_client,
                    MAX(m.created_at) AS last_at,
                    SUBSTRING_INDEX(GROUP_CONCAT(m.message ORDER BY m.created_at DESC SEPARATOR '|||'), '|||', 1) AS last_message,
                    SUBSTRING_INDEX(GROUP_CONCAT(m.sender_type ORDER BY m.created_at DESC SEPARATOR ','), ',', 1) AS last_sender_type,
                    SUBSTRING_INDEX(GROUP_CONCAT(m.channel ORDER BY m.created_at DESC SEPARATOR ','), ',', 1) AS last_channel
             FROM admin_messages m
             JOIN clients c ON c.id = m.client_id
             GROUP BY c.id, c.name, c.email, c.whatsapp, c.status
             ORDER BY unread_from_client DESC, last_at DESC`
        );

        const totalUnread = rows.reduce((acc, r) => acc + Number(r.unread_from_client || 0), 0);

        res.json({
            success: true,
            total_unread: totalUnread,
            data: rows.map(r => ({
                ...r,
                unread_from_client: Number(r.unread_from_client || 0),
                total_messages: Number(r.total_messages || 0),
            })),
        });
    } catch (err) {
        console.error('Admin conversations error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A6. Admin List Plans ----
app.get('/api/admin/plans', adminAuth, async (req, res) => {
    try {
        const { show_inactive } = req.query;
        let query = 'SELECT * FROM plans';
        if (!show_inactive || show_inactive !== 'true') {
            query += ' WHERE is_active = TRUE';
        }
        query += ' ORDER BY storage_limit_bytes ASC';
        const plans = await db.query(query);

        // Count active & total subscriptions per plan
        const data = [];
        for (const p of plans) {
            const subCount = await db.queryOne(
                "SELECT COUNT(*) as total FROM subscriptions WHERE plan_id = ? AND status IN ('active', 'trial', 'pending_payment')",
                [p.id]
            );
            const totalSubCount = await db.queryOne(
                'SELECT COUNT(*) as total FROM subscriptions WHERE plan_id = ?',
                [p.id]
            );
            data.push({
                id: p.id,
                name: p.name,
                slug: p.slug,
                storage_limit_bytes: Number(p.storage_limit_bytes),
                storage_limit_formatted: formatBytes(Number(p.storage_limit_bytes)),
                monthly_price: parseFloat(p.monthly_price),
                annual_price: parseFloat(p.annual_price),
                is_custom: !!p.is_custom,
                is_recommended: !!p.is_recommended,
                is_trial: !!p.is_trial,
                is_active: !!p.is_active,
                active_subscriptions: subCount.total,
                total_subscriptions: totalSubCount.total,
                created_at: p.created_at,
            });
        }

        res.json({ success: true, count: data.length, data });
    } catch (err) {
        console.error('Admin list plans error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A7. Admin Get Plan Detail ----
app.get('/api/admin/plans/:id', adminAuth, async (req, res) => {
    try {
        const plan = await db.queryOne('SELECT * FROM plans WHERE id = ?', [parseInt(req.params.id)]);
        if (!plan) {
            return res.status(404).json({ success: false, error: 'Plano não encontrado.' });
        }

        const subCount = await db.queryOne(
            "SELECT COUNT(*) as total FROM subscriptions WHERE plan_id = ? AND status IN ('active', 'trial', 'pending_payment')",
            [plan.id]
        );
        const totalSubCount = await db.queryOne(
            'SELECT COUNT(*) as total FROM subscriptions WHERE plan_id = ?',
            [plan.id]
        );

        res.json({
            success: true,
            data: {
                id: plan.id,
                name: plan.name,
                slug: plan.slug,
                storage_limit_bytes: Number(plan.storage_limit_bytes),
                storage_limit_formatted: formatBytes(Number(plan.storage_limit_bytes)),
                monthly_price: parseFloat(plan.monthly_price),
                annual_price: parseFloat(plan.annual_price),
                is_custom: !!plan.is_custom,
                is_recommended: !!plan.is_recommended,
                is_trial: !!plan.is_trial,
                is_active: !!plan.is_active,
                active_subscriptions: subCount.total,
                total_subscriptions: totalSubCount.total,
                created_at: plan.created_at,
            },
        });
    } catch (err) {
        console.error('Admin get plan error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A8. Admin Create Plan ----
app.post('/api/admin/plans', adminAuth, async (req, res) => {
    try {
        const {
            name, slug, storage_limit_bytes,
            monthly_price, annual_price,
            is_recommended, is_trial, is_active,
        } = req.body;

        if (!name || !slug || !storage_limit_bytes || monthly_price === undefined || annual_price === undefined) {
            return res.status(400).json({ success: false, error: 'Todos os campos obrigatórios devem ser preenchidos: name, slug, storage_limit_bytes, monthly_price, annual_price.' });
        }

        if (Number(storage_limit_bytes) <= 0) {
            return res.status(400).json({ success: false, error: 'A cota de armazenamento deve ser maior que zero.' });
        }

        if (parseFloat(monthly_price) < 0 || parseFloat(annual_price) < 0) {
            return res.status(400).json({ success: false, error: 'Os preços não podem ser negativos.' });
        }

        // Validate slug format
        const slugRegex = /^[a-z0-9_-]+$/;
        if (!slugRegex.test(slug)) {
            return res.status(400).json({ success: false, error: 'O slug deve conter apenas letras minúsculas, números, hifens e underscores.' });
        }

        // Check for duplicate name or slug
        const existingName = await db.queryOne('SELECT id FROM plans WHERE name = ?', [name]);
        if (existingName) {
            return res.status(409).json({ success: false, error: 'Já existe um plano com esse nome.' });
        }

        const existingSlug = await db.queryOne('SELECT id FROM plans WHERE slug = ?', [slug]);
        if (existingSlug) {
            return res.status(409).json({ success: false, error: 'Já existe um plano com esse slug.' });
        }

        // Enforce single recommended plan at a time
        if (is_recommended) {
            await db.execute('UPDATE plans SET is_recommended = FALSE WHERE is_recommended = TRUE');
        }

        const id = await db.insert(
            `INSERT INTO plans (name, slug, storage_limit_bytes, monthly_price, annual_price, is_custom, is_recommended, is_trial, is_active)
             VALUES (?, ?, ?, ?, ?, FALSE, ?, ?, ?)`,
            [
                name.trim(),
                slug.trim(),
                Number(storage_limit_bytes),
                parseFloat(monthly_price),
                parseFloat(annual_price),
                Boolean(is_recommended),
                Boolean(is_trial),
                is_active !== undefined ? Boolean(is_active) : true,
            ]
        );

        console.log(`[Admin] Plan "${name}" created by ${req.client.email}`);

        res.status(201).json({
            success: true,
            data: { id, name: name.trim(), slug: slug.trim() },
            message: `Plano "${name.trim()}" criado com sucesso.`,
        });
    } catch (err) {
        console.error('Admin create plan error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A9. Admin Update Plan ----
app.put('/api/admin/plans/:id', adminAuth, async (req, res) => {
    try {
        const planId = parseInt(req.params.id);
        const plan = await db.queryOne('SELECT * FROM plans WHERE id = ?', [planId]);
        if (!plan) {
            return res.status(404).json({ success: false, error: 'Plano não encontrado.' });
        }

        const {
            name, slug, storage_limit_bytes,
            monthly_price, annual_price,
            is_recommended, is_trial, is_active,
        } = req.body;

        if (storage_limit_bytes !== undefined && Number(storage_limit_bytes) <= 0) {
            return res.status(400).json({ success: false, error: 'A cota de armazenamento deve ser maior que zero.' });
        }
        if ((monthly_price !== undefined && parseFloat(monthly_price) < 0) ||
            (annual_price !== undefined && parseFloat(annual_price) < 0)) {
            return res.status(400).json({ success: false, error: 'Os preços não podem ser negativos.' });
        }

        // Check for duplicate name or slug (excluding current plan)
        if (name && name !== plan.name) {
            const existingName = await db.queryOne('SELECT id FROM plans WHERE name = ? AND id != ?', [name, planId]);
            if (existingName) {
                return res.status(409).json({ success: false, error: 'Já existe um plano com esse nome.' });
            }
        }

        if (slug && slug !== plan.slug) {
            const slugRegex = /^[a-z0-9_-]+$/;
            if (!slugRegex.test(slug)) {
                return res.status(400).json({ success: false, error: 'O slug deve conter apenas letras minúsculas, números, hifens e underscores.' });
            }
            const existingSlug = await db.queryOne('SELECT id FROM plans WHERE slug = ? AND id != ?', [slug, planId]);
            if (existingSlug) {
                return res.status(409).json({ success: false, error: 'Já existe um plano com esse slug.' });
            }
        }

        // Enforce single recommended plan at a time
        if (is_recommended === true) {
            await db.execute('UPDATE plans SET is_recommended = FALSE WHERE id != ?', [planId]);
        }

        // Build dynamic update
        const updates = [];
        const params = [];

        if (name !== undefined) { updates.push('name = ?'); params.push(name.trim()); }
        if (slug !== undefined) { updates.push('slug = ?'); params.push(slug.trim()); }
        if (storage_limit_bytes !== undefined) { updates.push('storage_limit_bytes = ?'); params.push(Number(storage_limit_bytes)); }
        if (monthly_price !== undefined) { updates.push('monthly_price = ?'); params.push(parseFloat(monthly_price)); }
        if (annual_price !== undefined) { updates.push('annual_price = ?'); params.push(parseFloat(annual_price)); }
        if (is_recommended !== undefined) { updates.push('is_recommended = ?'); params.push(Boolean(is_recommended)); }
        if (is_trial !== undefined) { updates.push('is_trial = ?'); params.push(Boolean(is_trial)); }
        if (is_active !== undefined) { updates.push('is_active = ?'); params.push(Boolean(is_active)); }

        if (updates.length === 0) {
            return res.status(400).json({ success: false, error: 'Nenhum campo para atualizar.' });
        }

        params.push(planId);
        await db.execute(`UPDATE plans SET ${updates.join(', ')} WHERE id = ?`, params);

        console.log(`[Admin] Plan "${plan.name}" (ID ${planId}) updated by ${req.client.email}`);

        const updated = await db.queryOne('SELECT * FROM plans WHERE id = ?', [planId]);

        res.json({
            success: true,
            data: {
                id: updated.id,
                name: updated.name,
                slug: updated.slug,
                storage_limit_bytes: Number(updated.storage_limit_bytes),
                storage_limit_formatted: formatBytes(Number(updated.storage_limit_bytes)),
                monthly_price: parseFloat(updated.monthly_price),
                annual_price: parseFloat(updated.annual_price),
                is_custom: !!updated.is_custom,
                is_recommended: !!updated.is_recommended,
                is_trial: !!updated.is_trial,
                is_active: !!updated.is_active,
            },
            message: `Plano "${updated.name}" atualizado com sucesso.`,
        });
    } catch (err) {
        console.error('Admin update plan error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ---- A10. Admin Delete Plan (soft-delete by default; hard-delete with ?hard=true if zero subscription history) ----
app.delete('/api/admin/plans/:id', adminAuth, async (req, res) => {
    try {
        const planId = parseInt(req.params.id);
        const hardDelete = req.query.hard === 'true';
        const plan = await db.queryOne('SELECT * FROM plans WHERE id = ?', [planId]);
        if (!plan) {
            return res.status(404).json({ success: false, error: 'Plano não encontrado.' });
        }

        if (hardDelete) {
            if (plan.is_trial) {
                return res.status(403).json({
                    success: false,
                    code: 'TRIAL_PLAN_PROTECTED',
                    error: 'O plano Trial Grátis é protegido contra exclusão definitiva. Você pode editar sua cota ou desativá-lo.',
                });
            }

            const totalSubs = await db.queryOne(
                'SELECT COUNT(*) as total FROM subscriptions WHERE plan_id = ?',
                [planId]
            );
            if (totalSubs.total > 0) {
                return res.status(409).json({
                    success: false,
                    code: 'PLAN_HAS_HISTORY',
                    error: `Não é possível excluir definitivamente "${plan.name}" pois possui ${totalSubs.total} registro(s) no histórico de assinaturas. Use Desativar para ocultá-lo com segurança.`,
                });
            }

            await db.execute('DELETE FROM plans WHERE id = ?', [planId]);
            console.log(`[Admin] Plan "${plan.name}" (ID ${planId}) HARD DELETED by ${req.client.email}`);
            return res.json({
                success: true,
                message: `Plano "${plan.name}" excluído definitivamente.`,
            });
        }

        // Soft delete - block if active subscriptions exist
        const activeSubs = await db.queryOne(
            "SELECT COUNT(*) as total FROM subscriptions WHERE plan_id = ? AND status IN ('active', 'trial', 'pending_payment')",
            [planId]
        );

        if (activeSubs.total > 0) {
            return res.status(409).json({
                success: false,
                error: `Não é possível desativar o plano "${plan.name}" pois possui ${activeSubs.total} assinatura(s) ativa(s).`,
            });
        }

        await db.execute('UPDATE plans SET is_active = FALSE WHERE id = ?', [planId]);
        console.log(`[Admin] Plan "${plan.name}" (ID ${planId}) deactivated by ${req.client.email}`);

        res.json({
            success: true,
            message: `Plano "${plan.name}" desativado com sucesso.`,
        });
    } catch (err) {
        console.error('Admin delete plan error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// Lifecycle transitions (daily at midnight):
// 1. active/trial past expires_at -> grace_readonly (Days 31-60)
// 2. grace_readonly past grace_ends_at -> paywall_locked (Days 61-90)
// 3. paywall_locked past lock_ends_at -> Day 90 cleanup & suspend
cron.schedule('0 0 * * *', async () => {
    console.log('[Cron] Running daily subscription lifecycle transitions...');
    try {
        // Phase 1: active/trial -> grace_readonly
        const expired = await Subscription.findExpired();
        for (const sub of expired) {
            await Subscription.markGraceReadOnly(sub.id);
            await sendGracePeriodStartedEmail(sub.email, sub.client_name, Boolean(sub.is_trial));
            console.log(`[Cron] Subscription ${sub.id} (${sub.email}) -> grace_readonly`);
        }

        // Phase 2: grace_readonly -> paywall_locked
        const graceExpired = await Subscription.findGraceExpired();
        for (const sub of graceExpired) {
            await Subscription.markPaywallLocked(sub.id);
            await sendPaywallLockedEmail(sub.email, sub.client_name);
            console.log(`[Cron] Subscription ${sub.id} (${sub.email}) -> paywall_locked`);
        }

        // Phase 3: paywall_locked past Day 90 -> delete GCS files & suspend account
        const paywallExpired = await Subscription.findPaywallExpired();
        for (const sub of paywallExpired) {
            const deletedCount = await deleteAllClientFiles(sub.client_id);
            await sendFarewellEmail(sub.email, sub.client_name);
            await db.execute(
                "UPDATE subscriptions SET status = 'expired', delinquency_emails_sent = 5 WHERE id = ?",
                [sub.id]
            );
            await db.execute(
                "UPDATE clients SET status = 'suspended', updated_at = NOW() WHERE id = ?",
                [sub.client_id]
            );
            console.log(`[Cron] Day 90 cleanup: removed ${deletedCount} files and suspended ${sub.email}`);
        }
    } catch (err) {
        console.error('[Cron] Lifecycle transition error:', err);
    }
});

// Preventive lifecycle reminders (daily at 09:00)
cron.schedule('0 9 * * *', async () => {
    console.log('[Cron] Running daily lifecycle reminder emails...');
    try {
        // 1. Trial ending in <= 5 days (delinquency_emails_sent = 0)
        const endingTrials = await db.query(
            `SELECT s.*, c.email, c.name AS client_name
             FROM subscriptions s
             JOIN clients c ON c.id = s.client_id
             WHERE s.status = 'trial'
               AND s.delinquency_emails_sent = 0
               AND s.expires_at BETWEEN NOW() AND DATE_ADD(NOW(), INTERVAL 5 DAY)`
        );
        for (const sub of endingTrials) {
            const daysLeft = Math.max(1, Math.ceil((new Date(sub.expires_at) - Date.now()) / 86400000));
            const sent = await sendTrialEndingEmail(sub.email, sub.client_name, daysLeft);
            if (sent) {
                await db.execute('UPDATE subscriptions SET delinquency_emails_sent = 1 WHERE id = ?', [sub.id]);
            }
        }

        // 2. Paywall locked with <= 7 days before permanent deletion (delinquency_emails_sent < 4)
        const nearDeletion = await db.query(
            `SELECT s.*, c.email, c.name AS client_name
             FROM subscriptions s
             JOIN clients c ON c.id = s.client_id
             WHERE s.status = 'paywall_locked'
               AND c.status = 'active'
               AND s.delinquency_emails_sent < 4
               AND COALESCE(s.lock_ends_at, DATE_ADD(s.expires_at, INTERVAL 60 DAY)) BETWEEN NOW() AND DATE_ADD(NOW(), INTERVAL 7 DAY)`
        );
        for (const sub of nearDeletion) {
            const lockEnds = sub.lock_ends_at ? new Date(sub.lock_ends_at) : new Date(new Date(sub.expires_at).getTime() + 60 * 86400000);
            const daysLeft = Math.max(1, Math.ceil((lockEnds - Date.now()) / 86400000));
            const sent = await sendDelinquencyWarningEmail(sub.email, sub.client_name, 4, daysLeft);
            if (sent) {
                await db.execute('UPDATE subscriptions SET delinquency_emails_sent = 4 WHERE id = ?', [sub.id]);
            }
        }
    } catch (err) {
        console.error('[Cron] Reminder cycle error:', err);
    }
});

/**
 * Delete all files for a client from GCS and soft-delete in MySQL
 * @param {number} clientId
 * @returns {Promise<number>} Number of files deleted
 */
async function deleteAllClientFiles(clientId) {
    const files = await File.findByClient(clientId, { limit: 999999 });
    let deletedCount = 0;

    for (const file of files) {
        try {
            await gcs.deleteFile(file.storage_path);
            deletedCount++;
        } catch (err) {
            console.warn(`[Cleanup] Failed to delete GCS file ${file.storage_path}: ${err.message}`);
        }
    }

    // Soft-delete all files in bulk
    await db.execute(
        'UPDATE files SET is_deleted = TRUE, updated_at = NOW() WHERE client_id = ? AND is_deleted = FALSE',
        [clientId]
    );

    return deletedCount;
}

// ====================================================
// UTILITY
// ====================================================

/**
 * Send payment confirmation email once when a subscription is activated
 * @param {number} subscriptionId
 */
async function notifySubscriptionActivated(subscriptionId) {
    try {
        const row = await db.queryOne(
            `SELECT s.billing_cycle, s.expires_at, p.name AS plan_name,
                    p.monthly_price, p.annual_price, c.email, c.name AS client_name
             FROM subscriptions s
             JOIN plans p ON p.id = s.plan_id
             JOIN clients c ON c.id = s.client_id
             WHERE s.id = ?`,
            [subscriptionId]
        );
        if (!row) return;
        const amount = row.billing_cycle === 'annual' ? row.annual_price : row.monthly_price;
        await sendPaymentConfirmedEmail(
            row.email,
            row.client_name,
            row.plan_name,
            row.billing_cycle,
            amount,
            row.expires_at
        );
    } catch (err) {
        console.error('Failed to send payment confirmation email:', err.message);
    }
}

function formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 Bytes';
    const units = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + ' ' + units[i];
}

// ====================================================
// START SERVER
// ====================================================

const server = app.listen(PORT, () => {
    console.log(`\n🚀 SnapID v2 running on port ${PORT}`);
    console.log(`📁 Base URL: ${BASE_URL}`);
    console.log(`☁️  Bucket: ${process.env.GOOGLE_CLOUD_BUCKET_NAME || 'snapid'}`);
    console.log(`🗄️  Database: MySQL (${process.env.MYSQL_HOST || 'localhost'}:${process.env.MYSQL_PORT || '3306'})\n`);
});

// Remove HTTP timeout to allow large 10GB file uploads
server.setTimeout(0);
server.requestTimeout = 0;
server.headersTimeout = 0;
server.keepAliveTimeout = 0;

// Graceful shutdown
process.on('SIGTERM', async () => {
    console.log('Shutting down gracefully...');
    await db.closePool();
    process.exit(0);
});

process.on('SIGINT', async () => {
    console.log('Shutting down gracefully...');
    await db.closePool();
    process.exit(0);
});
