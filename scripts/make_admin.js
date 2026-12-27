const crypto = require('crypto');
const cp = require('child_process');

const apiKey = 'sk_6f68c2aadff3486bbd3ff8b76d54e20a';
const hash = crypto.createHash('sha256').update(apiKey).digest('hex');

try {
    console.log("Granting Admin to sha256 hash:", hash);
    const sql = `UPDATE clients SET is_admin = TRUE WHERE api_key = '${hash}';`;
    cp.execSync(`docker exec -i snapid-mysql mysql -u root -proot_secret_2024 snapid_db -e "${sql}"`);
    console.log("Success.");
} catch(e) { console.error(e); }
