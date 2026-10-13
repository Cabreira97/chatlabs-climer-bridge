require('dotenv').config();

const oracledb = require('oracledb');

oracledb.initOracleClient();

const TARGETS = [
  'FNC_VEN_PEDIDOSCLIENTE',
  'FNC_VEN_PARCELASPED',

  'FIN_HISTCLIENTE',
  'FIN_SLDCLIENTE',
  'VW_FIN_SLDCLIENTE',

  'VW_MOVCLIENTE',

  'VW_ITEMNFVENDA',

  'VEN_CLIENTE',
  'VEN_CONTATOCLIENTE',
  'VEN_COMISREP',
  'VEN_COMISTAB',
  'VEN_COMISTABCOND',

  'VEN_CLASSIFICACAOABC',
  'VEN_CANALVENDA'
];

async function query(conn, sql, binds = {}) {
  const r = await conn.execute(
    sql,
    binds,
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );

  return r.rows;
}

async function main() {
  let conn;

  try {
    conn = await oracledb.getConnection({
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,
      connectString:
        `${process.env.ORACLE_HOST}:${process.env.ORACLE_PORT}/${process.env.ORACLE_SERVICE}`
    });

    console.log('');
    console.log('==========================================');
    console.log(' BUSINESS TARGET INSPECTOR');
    console.log('==========================================');

    for (const name of TARGETS) {
      console.log('');
      console.log('------------------------------------------');
      console.log(name);
      console.log('------------------------------------------');

      const synonyms = await query(
        conn,
        `
        SELECT
          OWNER,
          SYNONYM_NAME,
          TABLE_OWNER,
          TABLE_NAME,
          DB_LINK
        FROM ALL_SYNONYMS
        WHERE SYNONYM_NAME = :name
        `,
        { name }
      );

      console.log('');
      console.log('SINÔNIMO:');
      console.table(synonyms);

      const namesToInspect = [];

      if (synonyms.length) {
        for (const s of synonyms) {
          namesToInspect.push({
            owner: s.TABLE_OWNER,
            name: s.TABLE_NAME
          });
        }
      } else {
        namesToInspect.push({
          owner: null,
          name
        });
      }

      for (const target of namesToInspect) {
        console.log('');
        console.log(
          `ALVO: ${target.owner || '?'} . ${target.name}`
        );

        const objects = await query(
          conn,
          `
          SELECT
            OWNER,
            OBJECT_NAME,
            OBJECT_TYPE,
            STATUS
          FROM ALL_OBJECTS
          WHERE OBJECT_NAME = :name
          ${target.owner ? 'AND OWNER = :owner' : ''}
          ORDER BY OWNER, OBJECT_TYPE
          `,
          target.owner
            ? { name: target.name, owner: target.owner }
            : { name: target.name }
        );

        console.log('');
        console.log('TIPO DO OBJETO:');
        console.table(objects);

        const args = await query(
          conn,
          `
          SELECT
            OWNER,
            PACKAGE_NAME,
            OBJECT_NAME,
            OVERLOAD,
            ARGUMENT_NAME,
            POSITION,
            SEQUENCE,
            DATA_TYPE,
            IN_OUT
          FROM ALL_ARGUMENTS
          WHERE OBJECT_NAME = :name
          ${target.owner ? 'AND OWNER = :owner' : ''}
          ORDER BY
            OWNER,
            PACKAGE_NAME,
            OBJECT_NAME,
            OVERLOAD,
            SEQUENCE
          `,
          target.owner
            ? { name: target.name, owner: target.owner }
            : { name: target.name }
        );

        if (args.length) {
          console.log('');
          console.log('PARÂMETROS / RETORNO:');
          console.table(args);
        }

        const columns = await query(
          conn,
          `
          SELECT
            OWNER,
            TABLE_NAME,
            COLUMN_ID,
            COLUMN_NAME,
            DATA_TYPE
          FROM ALL_TAB_COLUMNS
          WHERE TABLE_NAME = :name
          ${target.owner ? 'AND OWNER = :owner' : ''}
          ORDER BY OWNER, COLUMN_ID
          `,
          target.owner
            ? { name: target.name, owner: target.owner }
            : { name: target.name }
        );

        if (columns.length) {
          console.log('');
          console.log('COLUNAS:');
          console.table(columns);
        }

        const grants = await query(
          conn,
          `
          SELECT
            GRANTEE,
            TABLE_SCHEMA,
            TABLE_NAME,
            PRIVILEGE,
            GRANTABLE
          FROM ALL_TAB_PRIVS
          WHERE TABLE_NAME = :name
          ORDER BY GRANTEE
          `,
          { name: target.name }
        );

        if (grants.length) {
          console.log('');
          console.log('GRANTS:');
          console.table(grants);
        }
      }
    }

    console.log('');
    console.log('==========================================');
    console.log(' ROLES DA SESSÃO');
    console.log('==========================================');

    const roles = await query(
      conn,
      `
      SELECT ROLE
      FROM SESSION_ROLES
      ORDER BY ROLE
      `
    );

    console.table(roles);

    console.log('');
    console.log('==========================================');
    console.log(' GRANTS VIA ROLES');
    console.log('==========================================');

    try {
      const rolePrivs = await query(
        conn,
        `
        SELECT
          ROLE,
          OWNER,
          TABLE_NAME,
          PRIVILEGE
        FROM ROLE_TAB_PRIVS
        WHERE
             TABLE_NAME LIKE '%CLIENT%'
          OR TABLE_NAME LIKE '%PED%'
          OR TABLE_NAME LIKE '%VEN%'
          OR TABLE_NAME LIKE '%FIN%'
          OR TABLE_NAME LIKE '%MOV%'
          OR TABLE_NAME LIKE '%ITEM%'
          OR TABLE_NAME LIKE '%COMIS%'
          OR TABLE_NAME LIKE '%META%'
        ORDER BY ROLE, OWNER, TABLE_NAME
        `
      );

      console.table(rolePrivs);

    } catch (err) {
      console.log('ROLE_TAB_PRIVS:', err.message);
    }

  } catch (err) {
    console.error(err);
  } finally {
    if (conn) {
      await conn.close();
    }
  }
}

main();
