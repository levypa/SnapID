# SnapID v2 - Dockerfile
# API de armazenamento unificado de arquivos

FROM node:20-alpine

# Instalar timezone data
RUN apk add --no-cache tzdata
ENV TZ=America/Sao_Paulo

# Criar diretório da aplicação
WORKDIR /app

# Copiar arquivos de dependências
COPY package*.json ./

# Instalar dependências
RUN npm ci --omit=dev

# Copiar código da aplicação
COPY . .

# Expor porta
EXPOSE 3000

# Definir variáveis de ambiente padrão
ENV NODE_ENV=production
ENV PORT=3000

# Healthcheck nativo para Docker Swarm / Portainer
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Comando para iniciar a aplicação
CMD ["node", "server.js"]
