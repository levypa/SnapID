#!/usr/bin/env node
// ================================================
// SnapID - Make Admin Script
// Usage: node scripts/make-admin.js <email>
// ================================================

require('dotenv').config();
const db = require('../config/database');

async function makeAdmin() {
    const email = process.argv[2];

    if (!email) {
        console.error('❌ Uso: node scripts/make-admin.js <email>');
        process.exit(1);
    }

    try {
        const client = await db.queryOne('SELECT id, email, name, is_admin FROM clients WHERE email = ?', [email]);

        if (!client) {
            console.error(`❌ Cliente com e-mail "${email}" não encontrado.`);
            process.exit(1);
        }

        if (client.is_admin) {
            console.log(`ℹ️  "${email}" já é admin.`);
            process.exit(0);
        }

        await db.execute('UPDATE clients SET is_admin = TRUE WHERE id = ?', [client.id]);
        console.log(`✅ "${email}" agora é administrador do SnapID.`);
    } catch (err) {
        console.error('❌ Erro:', err.message);
    } finally {
        await db.closePool();
    }
}

makeAdmin();
