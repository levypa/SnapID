const fs = require('fs');
const path = require('path');

const publicDir = path.join(__dirname, '../public');
const files = fs.readdirSync(publicDir).filter(f => f.endsWith('.html'));

files.forEach(file => {
    const filePath = path.join(publicDir, file);
    let content = fs.readFileSync(filePath, 'utf8');
    
    // Replace typical links like href="dashboard.html" or href="/dashboard.html"
    // Negatives lookahead ensures we don't mess with external urls (http...)
    content = content.replace(/href="\/?([^"/]+)\.html"/g, 'href="/$1"');
    
    fs.writeFileSync(filePath, content);
    console.log(`Links updated in ${file}`);
});
