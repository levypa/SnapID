// ================================================
// SnapID - Email Utility
// Handles sending lifecycle & onboarding emails using Nodemailer
// ================================================

const nodemailer = require('nodemailer');

const getEnvString = (key, defaultValue = '') => {
    const val = process.env[key];
    return val ? val.replace(/^["']|["']$/g, '') : defaultValue;
};

const transporter = nodemailer.createTransport({
    host: getEnvString('SMTP_HOST', 'smtp.resend.com'),
    port: parseInt(process.env.SMTP_PORT) || 465,
    secure: process.env.SMTP_SECURE === 'true' || true,
    auth: {
        user: getEnvString('SMTP_USER', 'resend'),
        pass: getEnvString('SMTP_PASS', getEnvString('RESEND_API_KEY')),
    },
});

function hasMailCredentials() {
    return !!(process.env.RESEND_API_KEY || (process.env.SMTP_USER && process.env.SMTP_PASS));
}

function getSender() {
    const fromName = getEnvString('RESEND_FROM_NAME', getEnvString('SMTP_FROM_NAME', 'SnapID'));
    const fromEmail = getEnvString('RESEND_FROM_EMAIL', getEnvString('SMTP_FROM', 'onboarding@resend.dev'));
    return `"${fromName}" <${fromEmail}>`;
}

function getBaseUrl() {
    return getEnvString('BASE_URL', 'http://localhost:3000');
}

function wrapEmailLayout(headerColor, title, bodyHtml) {
    return `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1f2937; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden; background: #ffffff;">
            <div style="background: ${headerColor}; padding: 24px; text-align: center; color: #ffffff;">
                <h1 style="margin: 0; font-size: 22px; font-weight: 700;">${title}</h1>
            </div>
            <div style="padding: 28px; line-height: 1.6;">
                ${bodyHtml}
            </div>
            <div style="background-color: #f9fafb; padding: 16px; text-align: center; font-size: 12px; color: #6b7280; border-top: 1px solid #e5e7eb;">
                <p style="margin: 0;">&copy; ${new Date().getFullYear()} SnapID — API de Armazenamento de Arquivos em Nuvem.</p>
            </div>
        </div>
    `;
}

/**
 * Send welcome / API Key email
 */
async function sendApiKeyEmail(to, name, apiKey, hasTrial = true) {
    if (!hasMailCredentials()) {
        console.warn('⚠️ Mail credentials missing. Email not sent.');
        return false;
    }

    const baseUrl = getBaseUrl();
    const trialNote = hasTrial
        ? `<div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:14px 16px;margin:18px 0;color:#065f46;font-size:14px;">
             <strong>🎉 Seu teste grátis de 30 dias (2 GB) já está ativo!</strong><br>
             Você pode enviar arquivos, criar álbuns e integrar sua API imediatamente — sem cartão de crédito.
           </div>`
        : '';

    const html = wrapEmailLayout(
        '#09090b',
        'Bem-vindo ao SnapID',
        `
        <p style="font-size:15px;">Olá <strong>${name || 'desenvolvedor'}</strong>,</p>
        <p style="font-size:15px;">Sua conta no SnapID está pronta! Abaixo está sua Chave de API exclusiva:</p>
        <div style="background:#f3f4f6;padding:16px;border-radius:8px;text-align:center;margin:20px 0;">
            <span style="font-size:12px;color:#6b7280;display:block;margin-bottom:6px;">Sua Chave de API (mantenha em sigilo):</span>
            <code style="font-size:16px;color:#059669;font-weight:700;background:#ffffff;padding:10px 16px;border-radius:6px;display:inline-block;border:1px solid #d1d5db;">${apiKey}</code>
        </div>
        ${trialNote}
        <div style="text-align:center;margin-top:26px;">
            <a href="${baseUrl}/dashboard" style="background:#10b981;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;margin:4px;">Abrir Meu Painel</a>
            <a href="${baseUrl}/docs" style="background:#111827;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;margin:4px;">Ver Documentação</a>
        </div>
        `
    );

    try {
        await transporter.sendMail({
            from: getSender(),
            to,
            subject: 'Sua Chave de API SnapID + 30 dias grátis ativos!',
            html,
        });
        console.log(`✉️ Welcome email sent to ${to}`);
        return true;
    } catch (error) {
        console.error('❌ Error sending welcome email:', error);
        return false;
    }
}

/**
 * Send trial ending soon email (e.g. 5 days left)
 */
async function sendTrialEndingEmail(to, name, daysRemaining) {
    if (!hasMailCredentials()) return false;
    const baseUrl = getBaseUrl();

    const html = wrapEmailLayout(
        '#0284c7',
        `Faltam ${daysRemaining} dias no seu teste grátis`,
        `
        <p style="font-size:15px;">Olá <strong>${name || 'desenvolvedor'}</strong>,</p>
        <p style="font-size:15px;">Seu período de teste grátis de 30 dias no SnapID termina em <strong>${daysRemaining} dia(s)</strong>.</p>
        <p style="font-size:15px;">Ao final dos 30 dias, você poderá contratar um plano pago ou continuar por mais <strong>30 dias em modo somente leitura</strong> (visualização, download completo em ZIP e exclusão de conta).</p>
        <div style="text-align:center;margin-top:24px;">
            <a href="${baseUrl}/pricing" style="background:#10b981;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;">Escolher Meu Plano</a>
        </div>
        `
    );

    try {
        await transporter.sendMail({
            from: getSender(),
            to,
            subject: `SnapID — Faltam ${daysRemaining} dias no seu período de teste grátis`,
            html,
        });
        return true;
    } catch (error) {
        console.error('❌ Error sending trial ending email:', error);
        return false;
    }
}

/**
 * Send notification when account enters 30-day grace_readonly mode
 */
async function sendGracePeriodStartedEmail(to, name, isTrial = false) {
    if (!hasMailCredentials()) return false;
    const baseUrl = getBaseUrl();
    const reason = isTrial ? 'Seu período de teste grátis de 30 dias terminou' : 'Sua assinatura expirou';

    const html = wrapEmailLayout(
        '#d97706',
        'Sua conta entrou em modo Somente Leitura',
        `
        <p style="font-size:15px;">Olá <strong>${name || 'cliente'}</strong>,</p>
        <p style="font-size:15px;">${reason}. Nos próximos <strong>30 dias</strong>, sua conta permanecerá disponível em <strong>modo somente leitura</strong>:</p>
        <ul style="font-size:14px;line-height:1.8;">
            <li>Seus arquivos e links públicos continuam acessíveis.</li>
            <li>Você pode visualizar e baixar todos os seus arquivos em ZIP.</li>
            <li>Novos uploads e alterações na API ficam pausados até a contratação de um plano.</li>
            <li>Você também pode excluir sua conta a qualquer momento no Painel.</li>
        </ul>
        <div style="text-align:center;margin-top:24px;">
            <a href="${baseUrl}/pricing" style="background:#10b981;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;margin:4px;">Contratar um Plano</a>
            <a href="${baseUrl}/dashboard" style="background:#374151;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;margin:4px;">Baixar Meus Arquivos</a>
        </div>
        `
    );

    try {
        await transporter.sendMail({
            from: getSender(),
            to,
            subject: 'SnapID — Sua conta entrou em modo somente leitura (30 dias)',
            html,
        });
        return true;
    } catch (error) {
        console.error('❌ Error sending grace period email:', error);
        return false;
    }
}

/**
 * Send notification when account enters paywall_locked (Days 61–90 retention)
 */
async function sendPaywallLockedEmail(to, name) {
    if (!hasMailCredentials()) return false;
    const baseUrl = getBaseUrl();

    const html = wrapEmailLayout(
        '#dc2626',
        'Conta bloqueada — Seus dados serão retidos por 30 dias',
        `
        <p style="font-size:15px;">Olá <strong>${name || 'cliente'}</strong>,</p>
        <p style="font-size:15px;">O período de 30 dias em modo somente leitura chegou ao fim. O acesso aos seus arquivos e links públicos foi temporariamente bloqueado.</p>
        <div style="background:#fef2f2;border-left:4px solid #dc2626;padding:14px 16px;border-radius:6px;margin:18px 0;font-size:14px;color:#991b1b;">
            <strong>Retenção de dados:</strong> Seus arquivos continuarão guardados com segurança por mais <strong>30 dias</strong>. Após esse prazo, serão excluídos definitivamente.
        </div>
        <p style="font-size:15px;">Contrate um plano para desbloquear tudo imediatamente ou acesse o painel para excluir sua conta.</p>
        <div style="text-align:center;margin-top:24px;">
            <a href="${baseUrl}/pricing" style="background:#10b981;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;">Reativar Minha Conta</a>
        </div>
        `
    );

    try {
        await transporter.sendMail({
            from: getSender(),
            to,
            subject: '⚠️ SnapID — Sua conta foi bloqueada (dados retidos por 30 dias)',
            html,
        });
        return true;
    } catch (error) {
        console.error('❌ Error sending paywall email:', error);
        return false;
    }
}

/**
 * Send delinquency warning email before final deletion
 */
async function sendDelinquencyWarningEmail(to, name, emailNumber, daysRemaining) {
    if (!hasMailCredentials()) return false;
    const baseUrl = getBaseUrl();

    const html = wrapEmailLayout(
        '#b91c1c',
        `Aviso importante — Exclusão em ${daysRemaining} dia(s)`,
        `
        <p style="font-size:15px;">Olá <strong>${name || 'cliente'}</strong>,</p>
        <p style="font-size:15px;">Sua conta SnapID permanece bloqueada por falta de assinatura ativa. Seus arquivos retidos serão excluídos permanentemente em aproximadamente <strong>${daysRemaining} dia(s)</strong>.</p>
        <div style="text-align:center;margin-top:24px;">
            <a href="${baseUrl}/pricing" style="background:#10b981;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;">Contratar Plano e Manter Dados</a>
        </div>
        `
    );

    try {
        await transporter.sendMail({
            from: getSender(),
            to,
            subject: `⚠️ SnapID — Seus dados serão excluídos em ${daysRemaining} dia(s)`,
            html,
        });
        return true;
    } catch (error) {
        console.error('❌ Error sending delinquency warning:', error);
        return false;
    }
}

/**
 * Send farewell email after Day 90 cleanup
 */
async function sendFarewellEmail(to, name) {
    if (!hasMailCredentials()) return false;
    const baseUrl = getBaseUrl();

    const html = wrapEmailLayout(
        '#09090b',
        'Obrigado por testar o SnapID',
        `
        <p style="font-size:15px;">Olá <strong>${name || 'cliente'}</strong>,</p>
        <p style="font-size:15px;">Conforme avisado anteriormente, o prazo de retenção encerrou e seus arquivos foram removidos com segurança.</p>
        <p style="font-size:15px;">Você pode voltar ao SnapID sempre que precisar de armazenamento rápido e API simples.</p>
        <div style="text-align:center;margin-top:24px;">
            <a href="${baseUrl}/pricing" style="background:#10b981;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;">Ver Planos SnapID</a>
        </div>
        `
    );

    try {
        await transporter.sendMail({
            from: getSender(),
            to,
            subject: 'Obrigado por usar o SnapID — Esperamos você de volta!',
            html,
        });
        return true;
    } catch (error) {
        console.error('❌ Error sending farewell email:', error);
        return false;
    }
}

/**
 * Send payment confirmed & plan activated email
 */
async function sendPaymentConfirmedEmail(to, name, planName, billingCycle, amount, expiresAt) {
    if (!hasMailCredentials()) return false;
    const baseUrl = getBaseUrl();
    const cycleLabel = billingCycle === 'annual' ? 'Anual (365 dias)' : 'Mensal (30 dias)';
    const priceLabel = Number(amount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const expLabel = expiresAt ? new Date(expiresAt).toLocaleDateString('pt-BR') : '—';

    const html = wrapEmailLayout(
        '#059669',
        'Pagamento confirmado — Plano ativado!',
        `
        <p style="font-size:15px;">Olá <strong>${name || 'cliente'}</strong>,</p>
        <p style="font-size:15px;">Recebemos a confirmação do seu pagamento e sua assinatura no <strong>SnapID</strong> já está ativa!</p>
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:16px;margin:18px 0;font-size:14px;color:#065f46;">
            <strong>Plano:</strong> ${planName}<br>
            <strong>Ciclo:</strong> ${cycleLabel}<br>
            <strong>Valor pago:</strong> ${priceLabel}<br>
            <strong>Válido até:</strong> ${expLabel}
        </div>
        <div style="text-align:center;margin-top:24px;">
            <a href="${baseUrl}/dashboard" style="background:#10b981;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;">Acessar Meu Painel</a>
        </div>
        `
    );

    try {
        await transporter.sendMail({
            from: getSender(),
            to,
            subject: `✅ SnapID — Pagamento confirmado! Plano ${planName} ativo`,
            html,
        });
        console.log(`✉️ Payment confirmation email sent to ${to}`);
        return true;
    } catch (error) {
        console.error('❌ Error sending payment confirmation email:', error);
        return false;
    }
}

/**
 * Send a custom admin message email to a client
 */
async function sendAdminCustomEmail(to, name, subject, message, replyTo = null) {
    if (!hasMailCredentials()) {
        console.warn('⚠️ Mail credentials missing. Admin custom email not sent.');
        return false;
    }

    const baseUrl = getBaseUrl();
    const safeMsg = String(message || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br>');

    const html = wrapEmailLayout(
        '#09090b',
        subject || 'Mensagem da equipe SnapID',
        `
        <div style="font-size:15px;color:#1f2937;line-height:1.7;">${safeMsg}</div>
        <div style="text-align:center;margin-top:26px;">
            <a href="${baseUrl}/dashboard#messages" style="background:#10b981;color:#ffffff;padding:11px 22px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;margin:4px;">Responder no Painel</a>
            <a href="${baseUrl}/pricing" style="background:#111827;color:#ffffff;padding:11px 22px;text-decoration:none;border-radius:8px;font-weight:600;display:inline-block;margin:4px;">Ver Planos</a>
        </div>
        `
    );

    try {
        const mailOpts = {
            from: getSender(),
            to,
            subject: subject || 'Mensagem da equipe SnapID',
            html,
        };
        if (replyTo) mailOpts.replyTo = replyTo;
        await transporter.sendMail(mailOpts);
        console.log(`✉️ Admin custom email sent to ${to}`);
        return true;
    } catch (error) {
        console.error('❌ Error sending admin custom email:', error);
        return false;
    }
}

module.exports = {
    sendApiKeyEmail,
    sendTrialEndingEmail,
    sendGracePeriodStartedEmail,
    sendPaywallLockedEmail,
    sendDelinquencyWarningEmail,
    sendFarewellEmail,
    sendPaymentConfirmedEmail,
    sendAdminCustomEmail,
};
