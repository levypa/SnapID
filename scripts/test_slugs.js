const fs = require('fs');
const path = require('path');

async function run() {
    try {
        console.log("1. Registrando novo cliente...");
        const email = `test-${Date.now()}@test.com`;
        const r1 = await fetch('http://localhost:3000/api/register', {
            method: 'POST', 
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({email, name:'Test User', whatsapp:'11999999999'})
        });
        const d1 = await r1.json();
        console.log("Register response:", d1.success ? "Success" : d1);
        if (!d1.success) return;
        const apiKey = d1.data.api_key;
        const clientId = d1.data.id;

        console.log("Injetando assinatura ativa para não esbarrar em NO_SUBSCRIPTION...");
        require('child_process').execSync(`docker exec -i snapid-mysql mysql -u root -proot_secret_2024 snapid_db -e "INSERT INTO subscriptions (client_id, plan_id, status, expires_at) VALUES (${clientId}, 1, 'active', DATE_ADD(NOW(), INTERVAL 1 MONTH));"`);

        console.log("\n2. Definindo slug (username)...");
        const r2 = await fetch('http://localhost:3000/api/client/slug', {
            method: 'PUT', 
            headers: {'Content-Type': 'application/json', 'x-api-key': apiKey},
            body: JSON.stringify({slug: 'tester-john-doe'})
        });
        const d2 = await r2.json();
        console.log("Set slug response:", d2.success ? "Success: " + d2.data.slug : d2);

        console.log("\n3. Fazendo upload de arquivo com nome complexo...");
        const filename = 'Foto de Férias çãó!@#.jpg';
        fs.writeFileSync(filename, 'dummy content bytes');
        
        // Node 18 native boundary Form
        const fileBlob = new Blob([fs.readFileSync(filename)]);
        const fd = new FormData();
        fd.append('file', fileBlob, filename);
        
        const r3 = await fetch('http://localhost:3000/upload', {
            method: 'POST', 
            headers: {'x-api-key': apiKey}, 
            body: fd
        });
        const d3 = await r3.json();
        console.log("Upload response:", d3.success ? "Success (friendly_url=" + d3.data.friendly_url + ")" : d3);
        
        fs.unlinkSync(filename); // cleanup

        if (d3.success && d3.data.friendly_url) {
            console.log("\n4. Testando o acesso via Friendly URL...");
            const r4 = await fetch(d3.data.friendly_url, { redirect: 'manual' });
            console.log("Friendly URL status:", r4.status);
            console.log("Redirect Location:", r4.headers.get('location'));
        }

        console.log("\n5. Testando acesso via UUID original...");
        if (d3.data && d3.data.public_url) {
            const r5 = await fetch(d3.data.public_url, { redirect: 'manual' });
            console.log("UUID URL status:", r5.status);
            console.log("Redirect Location:", r5.headers.get('location'));
        }

    } catch (e) {
        console.error("Test failed:", e);
    }
}
run();
