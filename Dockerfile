FROM node:24-slim

ENV NODE_ENV=production \
    PORT=3000 \
    LD_LIBRARY_PATH=/opt/oracle/instantclient

# libaio: exigida pelo Oracle Instant Client. No bookworm (node:24-slim) o pacote é libaio1.
# Oracle Instant Client Basic Lite (modo Thick, exigido por initOracleClient()).
# curl e unzip entram só para baixar o cliente e saem na mesma camada.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libaio1 unzip curl ca-certificates \
 && mkdir -p /opt/oracle \
 && curl -fsSL -o /tmp/ic.zip https://download.oracle.com/otn_software/linux/instantclient/instantclient-basiclite-linuxx64.zip \
 && unzip -q /tmp/ic.zip -d /opt/oracle \
 && mv /opt/oracle/instantclient_* /opt/oracle/instantclient \
 && rm /tmp/ic.zip \
 && apt-get purge -y --auto-remove unzip curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

USER node

EXPOSE 3000

# /health consulta Oracle e Postgres: start-period largo para a conexão inicial.
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Serviço web: node server.js. Para o sync (cron), sobrescreva o start command
# com: npm run sync
CMD ["node", "server.js"]
