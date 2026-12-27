const fs = require('fs');

async function run() {
    const apiKey = 'sk_6f68c2aadff3486bbd3ff8b76d54e20a';
    console.log("Usando a API Key fornecida:", apiKey);

    // 1. Definir slug
    console.log("\nDefinindo username/slug...");
    const r2 = await fetch('http://localhost:3000/api/client/slug', {
        method: 'PUT', 
        headers: {'Content-Type': 'application/json', 'x-api-key': apiKey},
        body: JSON.stringify({slug: 'meu-usuario'})
    });
    const d2 = await r2.json();
    console.log("Resposta:", d2);

    // 2. Upload de arquivo
    console.log("\nFazendo upload de arquivo...");
    const filename = 'Relatório Financeiro Básico - 2026.txt';
    fs.writeFileSync(filename, 'SnapID Test');
    const fileBlob = new Blob([fs.readFileSync(filename)]);
    const fd = new FormData();
    fd.append('file', fileBlob, filename);

    const r3 = await fetch('http://localhost:3000/upload', {
        method: 'POST', 
        headers: {'x-api-key': apiKey}, 
        body: fd
    });
    const d3 = await r3.json();
    console.log("Upload:", JSON.stringify(d3, null, 2));

    fs.unlinkSync(filename);
}
run();
