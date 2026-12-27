const fs = require('fs');
const cp = require('child_process');

async function test() {
    try {
        console.log("1. Criando Admin de Teste...");
        const rAdmin = await fetch('http://localhost:3000/api/register', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({email: `admin-${Date.now()}@test.com`, name: 'Admin', whatsapp: '119'})
        });
        const dAdmin = await rAdmin.json();
        const adminId = dAdmin.data.id;
        const adminKey = dAdmin.data.api_key;

        // Promote to admin
        cp.execSync(`docker exec -i snapid-mysql mysql -u root -proot_secret_2024 snapid_db -e "UPDATE clients SET is_admin = TRUE WHERE id = ${adminId};"`);
        console.log("Admin pronto. ID:", adminId);

        console.log("\n2. Criando Usuário de Teste (Vítima)...");
        const rVictim = await fetch('http://localhost:3000/api/register', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({email: `victim-${Date.now()}@test.com`, name: 'Delete Tester', whatsapp: '119'})
        });
        const dVictim = await rVictim.json();
        const victimId = dVictim.data.id;
        const victimKey = dVictim.data.api_key;

        console.log("Injetando assinatura no usuário vítima...");
        cp.execSync(`docker exec -i snapid-mysql mysql -u root -proot_secret_2024 snapid_db -e "INSERT INTO subscriptions (client_id, plan_id, status, expires_at) VALUES (${victimId}, 1, 'active', DATE_ADD(NOW(), INTERVAL 1 MONTH));"`);

        console.log("3. Enviando arquivo como usuário vítima...");
        const filename = 'para-ser-deletado.txt';
        fs.writeFileSync(filename, 'Este arquivo deve sumir do GCS');
        const fileBlob = new Blob([fs.readFileSync(filename)]);
        const fd = new FormData();
        fd.append('file', fileBlob, filename);

        const r2 = await fetch('http://localhost:3000/upload', {
            method: 'POST', headers: {'x-api-key': victimKey}, body: fd
        });
        const d2 = await r2.json();
        console.log("Upload:", d2.success ? "Enviado." : d2);
        fs.unlinkSync(filename);

        console.log("\n4. Acionando DELETE via Admin Endpoint...");
        const r3 = await fetch(`http://localhost:3000/api/admin/clients/${victimId}`, {
            method: 'DELETE',
            headers: {'X-API-Key': adminKey}
        });
        const d3 = await r3.json();
        console.log("Delete Response:", d3);

        console.log("\n5. Confirmando deleção no Banco de Dados...");
        const check = cp.execSync(`docker exec -i snapid-mysql mysql -u root -proot_secret_2024 snapid_db -e "SELECT id FROM clients WHERE id = ${victimId};"`).toString();
        if (check.trim() === '') {
            console.log("Sucesso: Vítima não existe mais no DB.");
        } else {
            console.log("Falha: Vítima ainda existe no DB.\n", check);
        }

    } catch(e) { console.error("Erro:", e); }
}

test();
