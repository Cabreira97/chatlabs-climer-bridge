// Ponto único de leitura do .env. Variáveis obrigatórias são validadas
// quando acessadas, então cada script exige apenas o que realmente usa.
// Use config.validate() no início de um processo para falhar cedo com
// mensagem clara.
require('dotenv').config();

const DEFAULT_PORT = 3000;
const DEFAULT_ORACLE_PORT = '1521';

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Variável de ambiente ${name} não configurada (veja .env.example)`);
  }
  return value;
}

module.exports = {
  get port() {
    return Number(process.env.PORT || DEFAULT_PORT);
  },
  get apiKey() {
    return required('API_KEY');
  },
  get databaseUrl() {
    return required('DATABASE_URL');
  },
  // Pronto para oracledb.getConnection(config.oracle) / createPool.
  get oracle() {
    const { host, port, service } = this.oracleParts;
    return {
      user: required('ORACLE_USER'),
      password: required('ORACLE_PASSWORD'),
      connectString: `${host}:${port}/${service}`,
    };
  },
  // Partes do endereço Oracle, para diagnóstico (test-connection.js).
  get oracleParts() {
    return {
      host: required('ORACLE_HOST'),
      port: process.env.ORACLE_PORT || DEFAULT_ORACLE_PORT,
      service: required('ORACLE_SERVICE'),
    };
  },
  // Valida de uma vez o que a API precisa. Lança no primeiro faltante.
  // DATABASE_URL não entra: só o sync (opcional) usa o Postgres.
  validate() {
    void this.apiKey;
    void this.oracle;
  },
};
