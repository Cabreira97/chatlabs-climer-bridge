require('dotenv').config();

const express = require('express');
const oracledb = require('oracledb');

oracledb.initOracleClient();

const app = express();

app.use(express.json());

const PORT = process.env.PORT || 3000;

const connectString =
  `${process.env.ORACLE_HOST}:${process.env.ORACLE_PORT}/${process.env.ORACLE_SERVICE}`;

async function getConnection() {
  return oracledb.getConnection({
    user: process.env.ORACLE_USER,
    password: process.env.ORACLE_PASSWORD,
    connectString
  });
}

function normalizeDate(value) {
  if (!value) return null;

  const date = new Date(value);

  if (
    date.getUTCFullYear() <= 1800
  ) {
    return null;
  }

  return date;
}

function digits(value) {
  return String(value || '').replace(/\D/g, '');
}

function splitPhones(value) {
  if (!value) return [];

  const parts = String(value)
    .split(/\s*\/\s*/)
    .map(v => v.trim())
    .filter(Boolean);

  return parts.map(phone => ({
    formatted: phone,
    digits: digits(phone)
  }));
}

function mapCliente(row) {
  return {
    id: row.CDPESSOACLI,

    nome: row.NOPESSOACLI || null,
    razaoSocial: row.NOPESSOA || null,
    nomeFantasia: row.NOFANTASIA || null,
    estabelecimento: row.NOESTABELECIMENTO || null,

    documento: row.CGCCIC
      ? digits(row.CGCCIC)
      : null,

    inscricaoEstadual: row.NRINSEST || null,
    inscricaoMunicipal: row.NRINSMUNICIP || null,

    email: row.TXTEMAIL || null,

    telefoneRaw: row.NRFONE || null,
    telefones: splitPhones(row.NRFONE),

    ativo: row.FLGATIVO === 'S',
    pessoaAtiva: row.FLGATIVOPESSOA === 'S',

    dataCadastro: normalizeDate(row.DTCADASTRO),
    dataAlteracao: normalizeDate(row.DTALTERACAO),

    nascimento: normalizeDate(row.DTNASC),
    sexo: row.SEXO || null,

    comercial: {
      representanteId: row.CDPESSOAREPRES || null,
      regiaoVendaId: row.CDREGIAOVENDA || null,
      canalVendaId: row.CDCANALVENDA || null,
      rotaVendaId: row.CDROTAVENDA || null,

      tabelaPreco: row.NRTABPRECO || null,
      descontoTabelaPreco: row.PERCDESCTABPRECO || null,

      classificacaoABC: row.CDCLASSIFICACAOABC || null
    },

    financeiro: {
      tipoCobrancaId: row.CDTIPOCOBRANCA || null,
      tipoPagamentoId: row.CDTIPOPAGTO || null,
      condicaoPagamentoId: row.CDCONDPAGTO || null,
      diaVencimento: row.DIAVENCTO || null
    },

    fidelidade: {
      saldo: row.VLRSALDOFIDELIDADE || 0
    }
  };
}

const CLIENT_FIELDS = `
  CDPESSOACLI,
  NOPESSOACLI,
  NOPESSOA,
  NOFANTASIA,
  NOESTABELECIMENTO,
  CGCCIC,
  NRINSEST,
  NRINSMUNICIP,
  TXTEMAIL,
  NRFONE,
  FLGATIVO,
  FLGATIVOPESSOA,
  DTCADASTRO,
  DTALTERACAO,
  DTNASC,
  SEXO,
  CDPESSOAREPRES,
  CDREGIAOVENDA,
  CDCANALVENDA,
  CDROTAVENDA,
  NRTABPRECO,
  PERCDESCTABPRECO,
  CDCLASSIFICACAOABC,
  CDTIPOCOBRANCA,
  CDTIPOPAGTO,
  CDCONDPAGTO,
  DIAVENCTO,
  VLRSALDOFIDELIDADE
`;

app.get('/health', async (req, res) => {
  let connection;

  try {
    connection = await getConnection();

    await connection.execute(
      `SELECT 1 FROM DUAL`
    );

    res.json({
      ok: true,
      database: 'oracle',
      service: process.env.ORACLE_SERVICE
    });

  } catch (err) {
    res.status(503).json({
      ok: false,
      error: err.message
    });

  } finally {
    if (connection) {
      await connection.close();
    }
  }
});

app.get('/clientes/:id', async (req, res) => {
  let connection;

  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id)) {
      return res.status(400).json({
        error: 'ID inválido'
      });
    }

    connection = await getConnection();

    const result = await connection.execute(
      `
      SELECT ${CLIENT_FIELDS}
      FROM BIS.VW_CLIENTE
      WHERE CDPESSOACLI = :id
        AND ROWNUM <= 1
      `,
      { id },
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT
      }
    );

    if (!result.rows.length) {
      return res.status(404).json({
        error: 'Cliente não encontrado'
      });
    }

    res.json(mapCliente(result.rows[0]));

  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: 'Erro consultando cliente'
    });

  } finally {
    if (connection) {
      await connection.close();
    }
  }
});

app.get('/clientes/documento/:documento', async (req, res) => {
  let connection;

  try {
    const documento = digits(req.params.documento);

    if (!documento) {
      return res.status(400).json({
        error: 'Documento inválido'
      });
    }

    connection = await getConnection();

    const result = await connection.execute(
      `
      SELECT ${CLIENT_FIELDS}
      FROM BIS.VW_CLIENTE
      WHERE REGEXP_REPLACE(CGCCIC, '[^0-9]', '') = :documento
        AND ROWNUM <= 1
      `,
      { documento },
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT
      }
    );

    if (!result.rows.length) {
      return res.status(404).json({
        error: 'Cliente não encontrado'
      });
    }

    res.json(mapCliente(result.rows[0]));

  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: 'Erro consultando documento'
    });

  } finally {
    if (connection) {
      await connection.close();
    }
  }
});

app.get('/clientes', async (req, res) => {
  let connection;

  try {
    const q = String(req.query.q || '').trim();

    if (q.length < 2) {
      return res.status(400).json({
        error: 'Informe pelo menos 2 caracteres'
      });
    }

    const busca = `%${q.toUpperCase()}%`;

    connection = await getConnection();

    const result = await connection.execute(
      `
      SELECT *
      FROM (
        SELECT ${CLIENT_FIELDS}
        FROM BIS.VW_CLIENTE
        WHERE
             UPPER(NOPESSOACLI) LIKE :busca
          OR UPPER(NOPESSOA) LIKE :busca
          OR UPPER(NOFANTASIA) LIKE :busca
          OR CGCCIC LIKE :busca
          OR UPPER(TXTEMAIL) LIKE :busca
          OR NRFONE LIKE :busca
        ORDER BY
          CASE
            WHEN UPPER(NOPESSOACLI) = UPPER(:exact) THEN 0
            ELSE 1
          END,
          NOPESSOACLI
      )
      WHERE ROWNUM <= 20
      `,
      {
        busca,
        exact: q
      },
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT
      }
    );

    res.json({
      total: result.rows.length,
      clientes: result.rows.map(mapCliente)
    });

  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: 'Erro pesquisando clientes'
    });

  } finally {
    if (connection) {
      await connection.close();
    }
  }
});

app.listen(PORT, () => {
  console.log('');
  console.log('===================================');
  console.log(' CHATLABS ORACLE API');
  console.log('===================================');
  console.log('');
  console.log(`API: http://localhost:${PORT}`);
  console.log('');
});
