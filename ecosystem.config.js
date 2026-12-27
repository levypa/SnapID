// SnapID v2 - Ecosystem PM2
// Arquivo de configuração para PM2

module.exports = {
  apps: [{
    name: 'snapid',
    script: 'server.js',
    instances: 2,
    autorestart: true,
    watch: false,
    // 2GB para suportar uploads grandes via streaming
    max_memory_restart: '2G',
    env: {
      NODE_ENV: 'development',
      PORT: 3000
    },
    env_production: {
      NODE_ENV: 'production',
      PORT: 3000
    },
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    log_file: './logs/combined.log',
    time: true,
    // Graceful shutdown
    kill_timeout: 10000,
    listen_timeout: 8000,
    // Node.js flags para uploads grandes
    node_args: '--max-old-space-size=2048',
  }]
};
