require('dotenv').config();

const oracledb = require('oracledb');

oracledb.initOracleClient();

async function main() {
  let connection;

  const host = process.env.ORACLE_HOST;
  const port = process.env.ORACLE_PORT || '1521';
  const service = process.env.ORACLE_SERVICE;

  const serviceConnection =
    `${host}:${port}/${service}`;

  const sidConnection =
    `(DESCRIPTION=` +
    `(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))` +
    `(CONNECT_DATA=(SID=${service})))`;

  console.log('');
  console.log('==========================================');
  console.log('   CHATLABS - ORACLE CONNECTION TEST');
  console.log('==========================================');
  console.log('');
  console.log('Host:', host);
  console.log('Porta:', port);
  console.log('Banco:', service);
  console.log('Usuário:', process.env.ORACLE_USER);
  console.log('Oracle Client:', oracledb.oracleClientVersionString);
  console.log('');

  const attempts = [
    {
      name: 'SERVICE_NAME',
      connectString: serviceConnection
    },
    {
      name: 'SID',
      connectString: sidConnection
    }
  ];

  for (const attempt of attempts) {
    try {
      console.log(`Tentando conexão usando ${attempt.name}...`);

      connection = await oracledb.getConnection({
        user: process.env.ORACLE_USER,
        password: process.env.ORACLE_PASSWORD,
        connectString: attempt.connectString
      });

      console.log('');
      console.log('🔥 CONEXÃO REALIZADA COM SUCESSO!');
      console.log('Modo:', attempt.name);
      console.log('');

      const info = await connection.execute(
        `
        SELECT
          USER AS USUARIO,
          SYS_CONTEXT('USERENV', 'DB_NAME') AS BANCO,
          SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS SCHEMA_ATUAL
        FROM DUAL
        `,
        [],
        {
          outFormat: oracledb.OUT_FORMAT_OBJECT
        }
      );

      console.table(info.rows);

      console.log('Oracle Server:', connection.oracleServerVersionString);
      console.log('Oracle Client:', oracledb.oracleClientVersionString);
      console.log('');

      console.log('🔎 Testando VW_CLIENTE...');

      try {
        const result = await connection.execute(
          `
          SELECT *
          FROM VW_CLIENTE
          WHERE ROWNUM <= 5
          `,
          [],
          {
            outFormat: oracledb.OUT_FORMAT_OBJECT
          }
        );

        console.log('');
        console.log('✅ VW_CLIENTE ACESSÍVEL');
        console.log('');

        console.log('Colunas:');
        console.log(
          result.metaData
            .map(column => column.name)
            .join(', ')
        );

        console.log('');
        console.log('Amostra:');
        console.dir(result.rows, {
          depth: null,
          maxArrayLength: 5
        });

      } catch (err) {
        console.log('');
        console.log('⚠️ Conectou ao Oracle, mas não conseguiu consultar VW_CLIENTE.');
        console.log(err.message);
      }

      await connection.close();
      return;

    } catch (err) {
      console.log(`❌ ${attempt.name}: ${err.message}`);
      console.log('');

      if (connection) {
        try {
          await connection.close();
        } catch (_) {}

        connection = null;
      }
    }
  }

  console.log('❌ Nenhuma das formas de conexão funcionou.');
}

main();
