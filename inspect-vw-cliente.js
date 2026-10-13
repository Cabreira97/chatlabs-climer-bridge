require('dotenv').config();

const oracledb = require('oracledb');

oracledb.initOracleClient();

async function run() {
  let connection;

  try {
    connection = await oracledb.getConnection({
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,
      connectString:
        `${process.env.ORACLE_HOST}:${process.env.ORACLE_PORT}/${process.env.ORACLE_SERVICE}`
    });

    console.log('');
    console.log('============================================');
    console.log(' INSPEÇÃO BIS.VW_CLIENTE');
    console.log('============================================');

    console.log('');
    console.log('1. DEPENDÊNCIAS DA VIEW');
    console.log('');

    try {
      const deps = await connection.execute(
        `
        SELECT
          OWNER,
          NAME,
          TYPE,
          REFERENCED_OWNER,
          REFERENCED_NAME,
          REFERENCED_TYPE
        FROM ALL_DEPENDENCIES
        WHERE OWNER = 'BIS'
          AND NAME = 'VW_CLIENTE'
        ORDER BY REFERENCED_OWNER, REFERENCED_NAME
        `,
        [],
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      console.table(deps.rows);
    } catch (err) {
      console.log('⚠️', err.message);
    }

    console.log('');
    console.log('2. DEFINIÇÃO DA VIEW');
    console.log('');

    try {
      const definition = await connection.execute(
        `
        SELECT
          OWNER,
          VIEW_NAME,
          TEXT_LENGTH,
          TEXT
        FROM ALL_VIEWS
        WHERE OWNER = 'BIS'
          AND VIEW_NAME = 'VW_CLIENTE'
        `,
        [],
        {
          outFormat: oracledb.OUT_FORMAT_OBJECT
        }
      );

      console.dir(definition.rows, {
        depth: null,
        maxStringLength: 20000
      });
    } catch (err) {
      console.log('⚠️', err.message);
    }

    console.log('');
    console.log('3. COLUNAS DA VIEW');
    console.log('');

    const columns = await connection.execute(
      `
      SELECT
        COLUMN_ID,
        COLUMN_NAME,
        DATA_TYPE,
        DATA_LENGTH,
        DATA_PRECISION,
        DATA_SCALE,
        NULLABLE
      FROM ALL_TAB_COLUMNS
      WHERE OWNER = 'BIS'
        AND TABLE_NAME = 'VW_CLIENTE'
      ORDER BY COLUMN_ID
      `,
      [],
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    console.table(columns.rows);

    console.log('');
    console.log('4. GRANTS EXPLÍCITOS');
    console.log('');

    try {
      const grants = await connection.execute(
        `
        SELECT
          GRANTEE,
          TABLE_SCHEMA,
          TABLE_NAME,
          PRIVILEGE,
          GRANTABLE
        FROM ALL_TAB_PRIVS
        WHERE GRANTEE = USER
        ORDER BY TABLE_SCHEMA, TABLE_NAME, PRIVILEGE
        `,
        [],
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      console.table(grants.rows);
    } catch (err) {
      console.log('⚠️', err.message);
    }

    console.log('');
    console.log('5. TESTE DOS CAMPOS PRINCIPAIS');
    console.log('');

    const sample = await connection.execute(
      `
      SELECT
        CDPESSOACLI,
        NOPESSOACLI,
        NOPESSOA,
        NOFANTASIA,
        CGCCIC,
        TXTEMAIL,
        NRFONE,
        DTCADASTRO,
        DTALTERACAO,
        FLGATIVO,
        FLGATIVOPESSOA,
        DTNASC,
        SEXO,
        CDPESSOAREPRES,
        CDREGIAOVENDA,
        CDTIPOCOBRANCA,
        CDTIPOPAGTO,
        CDCONDPAGTO,
        DIAVENCTO
      FROM BIS.VW_CLIENTE
      WHERE ROWNUM <= 10
      `,
      [],
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    console.dir(sample.rows, {
      depth: null,
      maxArrayLength: 10
    });

  } catch (err) {
    console.error('');
    console.error('❌', err.message);
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}

run();
