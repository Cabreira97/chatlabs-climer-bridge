FROM node:24-slim

ENV NODE_ENV=production \
    LD_LIBRARY_PATH=/opt/oracle/instantclient

# libaio: exigida pelo Oracle Instant Client. No bookworm (node:24-slim) o pacote é libaio1.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libaio1 unzip curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Oracle Instant Client Basic Lite (modo Thick, exigido por initOracleClient()).
RUN mkdir -p /opt/oracle \
 && curl -fsSL -o /tmp/ic.zip https://download.oracle.com/otn_software/linux/instantclient/instantclient-basiclite-linuxx64.zip \
 && unzip -q /tmp/ic.zip -d /opt/oracle \
 && mv /opt/oracle/instantclient_* /opt/oracle/instantclient \
 && rm /tmp/ic.zip

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

USER node

# Serviço web: node server.js. Para o sync (cron), sobrescreva o start command
# com: npm run sync
CMD ["node", "server.js"]
