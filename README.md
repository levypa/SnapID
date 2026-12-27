# SnapID v2 — Armazenamento Unificado de Arquivos

API para hospedagem de arquivos (imagens, vídeos, áudios, documentos) com planos de assinatura, URLs públicas/protegidas, e armazenamento no Google Cloud Storage.

Lembre-se de verificar se há um proxy reverso (Nginx, Cloudflare, etc.) na frente do servidor. Se houver, ajuste também:

Nginx: client_max_body_size 4G; e proxy_read_timeout 600;
Cloudflare: Limite do plano Free é 100MB — só Enterprise suporta 5GB.


## 🚀 Funcionalidades

- ✅ Upload de múltiplos tipos de arquivo (imagens, vídeos, áudios, PDFs, etc.)
- ✅ Armazenamento no Google Cloud Storage (bucket `snapid`)
- ✅ Planos de assinatura com controle de cota
- ✅ URLs públicas, protegidas e assinadas (estilo ImageBB)
- ✅ Autenticação por API Key vinculada ao e-mail
- ✅ Banco de dados MySQL 8.0 para metadados
- ✅ Soft-delete e expiração automática de arquivos
- ✅ Cron jobs para cleanup e expiração de assinaturas

## 📋 Pré-requisitos

- Node.js 18+
- MySQL 8.0+
- Conta Google Cloud com bucket configurado

## ⚡ Instalação Local

```bash
# Clone o repositório
git clone https://github.com/levypa/snapid.git
cd snapid

# Instale as dependências
npm install

# Configure as variáveis de ambiente
cp .env.example .env
# Edite o .env com suas configurações

# Crie o banco de dados
mysql -u root -p < schema.sql

# Inicie o servidor
npm start
```

## 🐳 Deploy com Docker (Recomendado)

```bash
# Clone o repositório
git clone https://github.com/levypa/snapid.git
cd snapid

# Inicie tudo (app + MySQL)
docker compose up -d

# Se já estiver rodando, use: 
docker-compose down; docker-compose up -d

# Para subir com volume
docker compose up -d --build
```

O schema MySQL é criado automaticamente via `docker-entrypoint-initdb.d`.

### Comandos Docker

```bash
docker compose up -d          # Iniciar
docker compose logs -f        # Logs em tempo real
docker compose down           # Parar
docker compose down -v        # Parar e remover dados
docker compose up -d --build  # Rebuild
```

### Estrutura Docker

| Container | Porta | Descrição |
|---|---|---|
| `snapid-app` | 3000 | Aplicação Node.js |
| `snapid-mysql` | 3306 | Banco de dados MySQL 8.0 |

## 💰 Planos de Assinatura

| Plano | Armazenamento | Mensal | Anual |
|---|---|---|---|
| **Básico** | 5 GB | R$ 20,00 | R$ 200,00 |
| **Intermediário** ⭐ | 10 GB | R$ 30,00 | R$ 300,00 |
| **Avançado** | 15 GB | R$ 35,00 | R$ 350,00 |
| **Customizado** | Sob demanda | Sob consulta | Sob consulta |

## 📝 API Endpoints

### Autenticação e Planos

| Método | Endpoint | Descrição |
|---|---|---|
| `POST` | `/api/register` | Registrar cliente (email → API Key) |
| `GET` | `/api/plans` | Listar planos disponíveis |
| `POST` | `/api/subscribe` | Assinar um plano |
| `PUT` | `/api/subscription/change` | Trocar de plano |
| `GET` | `/api/subscription/history` | Histórico de assinaturas |
| `GET` | `/api/usage` | Uso de armazenamento |

### Arquivos

| Método | Endpoint | Descrição |
|---|---|---|
| `POST` | `/upload?key=` | Upload de arquivo |
| `GET` | `/api/files?key=` | Listar meus arquivos |
| `GET` | `/api/files/:uuid` | Detalhes do arquivo |
| `DELETE` | `/api/files/:uuid?key=` | Deletar arquivo |
| `GET` | `/file/:uuid.ext` | Acessar arquivo (público) |
| `POST` | `/api/files/:uuid/signed-url` | Gerar URL assinada |

### Administração

| Método | Endpoint | Descrição |
|---|---|---|
| `GET` | `/api/admin/stats` | Estatísticas globais (clientes, receita, storage) |
| `GET` | `/api/admin/clients` | Listar clientes (paginação, busca, filtro por status) |
| `GET` | `/api/admin/clients/:id` | Detalhes completos de um cliente |
| `PUT` | `/api/admin/clients/:id/status` | Suspender/ativar/cancelar um cliente |

> **Nota:** Todas as rotas `/api/admin/*` exigem uma API Key de um cliente com `is_admin = true`.

### Tornando-se Administrador

```bash
# Via script CLI
node scripts/make-admin.js admin@seuemail.com

# Ou via SQL direto
UPDATE clients SET is_admin = TRUE WHERE email = 'admin@seuemail.com';
```

Acesse o painel administrativo em `/admin.html`.

### Exemplos de Uso

```bash
# 1. Registrar e obter API Key
curl -X POST http://localhost:3000/api/register \
  -H "Content-Type: application/json" \
  -d '{"email": "user@example.com", "name": "John"}'

# 2. Assinar plano Intermediário (id=2)
curl -X POST http://localhost:3000/api/subscribe?key=sk_YOUR_KEY \
  -H "Content-Type: application/json" \
  -d '{"plan_id": 2, "billing_cycle": "monthly"}'

# 3. Upload de arquivo
curl -X POST http://localhost:3000/upload?key=sk_YOUR_KEY \
  -F "file=@photo.jpg"

# 4. Listar arquivos
curl http://localhost:3000/api/files?key=sk_YOUR_KEY

# 5. Verificar uso
curl http://localhost:3000/api/usage?key=sk_YOUR_KEY
```

## 🔧 Administração MySQL (mysqladmin)

```bash
# Status do MySQL
mysqladmin -u snapid_user -p status

# Monitorar conexões
mysqladmin -u snapid_user -p processlist

# Backup completo
mysqldump -u snapid_user -p --single-transaction snapid_db > backup.sql

# Verificar tabelas
mysqlcheck -u snapid_user -p --check snapid_db
```

## 🔄 Migração do MongoDB

Se você possui dados no MongoDB antigo:

```bash
# Adicione MONGO_URI ao .env temporariamente
# Instale mongoose: npm install mongoose
node scripts/migrate_mongo_to_mysql.js
# Após migração: npm uninstall mongoose
```
## Subir para o Dockerhub

```bash
# 1. Faça login no Docker Hub
docker login

# 2. Crie e taggeie a imagem diretamente para o seu repositório
docker build -t levypa/snapid:latest .

# 3. Envie para o Docker Hub
docker push levypa/snapid:latest
```

## 🔒 Segurança

1. **Nunca commite** `snapid.json` ou `.env` no repositório
2. Use **Secret Manager** do GCP para credenciais em produção
3. Configure **firewall** (UFW) permitindo apenas SSH, HTTP e HTTPS
4. Use **SSL/TLS** com Let's Encrypt via Nginx reverse proxy

## 📄 Licença

MIT License — © 2026 LevyPA®

**Site:** [snapid.com.br](https://snapid.com.br)
