// Ponto único de leitura do .env. Valores obrigatórios só são validados
// quando acessados, então cada script exige apenas o que realmente usa.
require('dotenv').config();

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Variável de ambiente ${name} não configurada (veja .env.example)`);
  }
  return value;
}

module.exports = {
  get port() {
    return Number(process.env.PORT || 3000);
  },
  get apiKey() {
    return required('API_KEY');
  },
  get databaseUrl() {
    return required('DATABASE_URL');
  },
  get oracle() {
    const host = required('ORACLE_HOST');
    const port = process.env.ORACLE_PORT || '1521';
    const service = required('ORACLE_SERVICE');
    return {
      host,
      port,
      service,
      user: required('ORACLE_USER'),
      password: required('ORACLE_PASSWORD'),
      connectString: `${host}:${port}/${service}`,
    };
  },
};
