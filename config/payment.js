// ================================================
// SnapID - Mercado Pago Payment Module
// ================================================

const crypto = require('crypto');
const { MercadoPagoConfig, Preference, Payment } = require('mercadopago');

const mpClient = new MercadoPagoConfig({
    accessToken: process.env.MP_ACCESS_TOKEN,
});

const preferenceClient = new Preference(mpClient);
const paymentClient = new Payment(mpClient);

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

/**
 * Create a Mercado Pago checkout preference for a subscription
 * @param {Object} options
 * @returns {Promise<Object>} Preference with init_point URL
 */
async function createSubscriptionPreference(options) {
    const { client, plan, billingCycle, subscriptionId } = options;

    const price = billingCycle === 'annual'
        ? parseFloat(plan.annual_price)
        : parseFloat(plan.monthly_price);

    const periodLabel = billingCycle === 'annual' ? 'Anual' : 'Mensal';

    const preferenceBody = {
        items: [
            {
                id: `plan_${plan.id}_${billingCycle}`,
                title: `SnapID - Plano ${plan.name} (${periodLabel})`,
                description: `Armazenamento ${formatBytes(Number(plan.storage_limit_bytes))} - ${periodLabel}`,
                quantity: 1,
                currency_id: 'BRL',
                unit_price: price,
            },
        ],
        payer: {
            email: client.email,
            name: client.name || '',
        },
        external_reference: `SNAPID-SUB-${subscriptionId}`,
        back_urls: {
            success: `${BASE_URL}/api/payments/success`,
            failure: `${BASE_URL}/api/payments/failure`,
            pending: `${BASE_URL}/api/payments/pending`,
        },
        auto_return: 'approved',
        notification_url: `${BASE_URL}/api/payments/webhook`,
        statement_descriptor: 'SNAPID',
    };

    const preference = await preferenceClient.create({
        body: preferenceBody,
    });

    return {
        preference_id: preference.id,
        init_point: preference.init_point,
        sandbox_init_point: preference.sandbox_init_point,
    };
}

/**
 * Create a transparent payment directly via Mercado Pago API
 * Supports: credit_card, pix, bolbradesco (boleto)
 * @param {Object} options
 * @returns {Promise<Object>} Payment result
 */
async function createTransparentPayment(options) {
    const {
        client,
        plan,
        billingCycle,
        subscriptionId,
        paymentMethodId,
        token,          // card token from MP.js
        installments,
        issuerId,
        payerEmail,
    } = options;

    const price = billingCycle === 'annual'
        ? parseFloat(plan.annual_price)
        : parseFloat(plan.monthly_price);

    const periodLabel = billingCycle === 'annual' ? 'Anual' : 'Mensal';

    const paymentBody = {
        transaction_amount: price,
        description: `SnapID - Plano ${plan.name} (${periodLabel})`,
        payment_method_id: paymentMethodId,
        external_reference: `SNAPID-SUB-${subscriptionId}`,
        notification_url: `${BASE_URL}/api/payments/webhook`,
        statement_descriptor: 'SNAPID',
        payer: {
            email: payerEmail || client.email,
        },
    };

    // MP API requires first and last name for Pix and Boletos
    if (client.name && client.name.trim()) {
        const nameParts = client.name.trim().split(/\s+/);
        paymentBody.payer.first_name = nameParts[0];
        paymentBody.payer.last_name = nameParts.length > 1 ? nameParts.slice(1).join(' ') : nameParts[0];
    } else {
        paymentBody.payer.first_name = 'Cliente';
        paymentBody.payer.last_name = 'SnapID';
    }

    // Pix: set explicit 30-minute expiration in ISO-8601 format with -03:00 offset
    if (paymentMethodId === 'pix') {
        const expiresMs = Date.now() + 30 * 60 * 1000;
        paymentBody.date_of_expiration = formatIsoWithOffset(new Date(expiresMs), -3);
    }

    if (client.document_number) {
        const docClean = client.document_number.replace(/\D/g, '');
        if (docClean) {
            paymentBody.payer.identification = {
                type: docClean.length > 11 ? 'CNPJ' : 'CPF',
                number: docClean
            };
        }
    }

    if (client.zip_code) {
        paymentBody.payer.address = {
            zip_code: client.zip_code.replace(/\D/g, ''),
            street_name: client.street_name || 'Não informado',
            street_number: client.street_number || 'S/N',
            neighborhood: client.neighborhood || 'Não informado',
            city: client.city || 'Não informado',
            federal_unit: client.federal_unit ? client.federal_unit.toUpperCase() : 'SP'
        };
    }

    // Credit card — requires token and installments
    if (token) {
        paymentBody.token = token;
        paymentBody.installments = installments || 1;
        if (issuerId) paymentBody.issuer_id = issuerId;
    }

    const idempotencyKey = `snapid-sub-${subscriptionId}-${paymentMethodId}-${crypto.randomUUID()}`;
    const payment = await paymentClient.create({
        body: paymentBody,
        requestOptions: { idempotencyKey },
    });

    const result = {
        payment_id: payment.id,
        status: payment.status,
        status_detail: payment.status_detail,
        payment_method_id: payment.payment_method_id,
        date_of_expiration: payment.date_of_expiration || paymentBody.date_of_expiration || null,
    };

    // Pix — include QR code data
    if (payment.point_of_interaction && payment.point_of_interaction.transaction_data) {
        const txData = payment.point_of_interaction.transaction_data;
        result.pix_qr_code = txData.qr_code;
        result.pix_qr_code_base64 = txData.qr_code_base64;
        result.pix_ticket_url = txData.ticket_url;
    }

    // Boleto — include ticket URL
    if (payment.transaction_details && payment.transaction_details.external_resource_url) {
        result.boleto_url = payment.transaction_details.external_resource_url;
    }
    if (payment.barcode && payment.barcode.content) {
        result.boleto_barcode = payment.barcode.content;
    }

    return result;
}

/**
 * Get payment details from Mercado Pago
 * @param {string} paymentId
 * @returns {Promise<Object>}
 */
async function getPayment(paymentId) {
    return paymentClient.get({ id: paymentId });
}

/**
 * Format Date as ISO-8601 string with fixed timezone offset (e.g. -03:00 for America/Sao_Paulo)
 */
function formatIsoWithOffset(date, offsetHours = -3) {
    const shifted = new Date(date.getTime() + offsetHours * 3600 * 1000);
    const pad = (n, len = 2) => String(n).padStart(len, '0');
    const sign = offsetHours >= 0 ? '+' : '-';
    const absH = pad(Math.abs(offsetHours));
    return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}` +
        `T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}.000${sign}${absH}:00`;
}

/**
 * Format bytes helper
 */
function formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 Bytes';
    const units = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + ' ' + units[i];
}

module.exports = {
    mpClient,
    createSubscriptionPreference,
    createTransparentPayment,
    getPayment,
};
