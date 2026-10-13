require('dotenv').config();

const express = require('express');
const crypto = require('crypto');
const oracledb = require('oracledb');
const { Pool } = require('pg');

oracledb.initOracleClient();

const app = express();
const PORT = Number(process.env.PORT || 3000);

const connectString =
  `${process.env.ORACLE_HOST}:${process.env.ORACLE_PORT}/${process.env.ORACLE_SERVICE}`;

let pool;
const neonPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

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

function onlyDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function normalizeDate(value) {
  if (!value) return null;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  if (date.getUTCFullYear() <= 1800) {
    return null;
  }

  return date.toISOString();
}

function parseEmails(value) {
  if (!value) return [];

  return String(value)
    .split(/[;,]/)
    .map(v => v.trim().toLowerCase())
    .filter(Boolean);
}

function parsePhones(value) {
  if (!value) return [];

  const raw = String(value);

  const regex =
    /\(?(\d{2})\)?\s*(\d{4,5})[-\s]?(\d{4})/g;

  const phones = [];
  const seen = new Set();

  let match;

  while ((match = regex.exec(raw)) !== null) {
    const digits =
      `${match[1]}${match[2]}${match[3]}`;

    if (seen.has(digits)) continue;

    seen.add(digits);

    phones.push({
      digits,
      whatsapp: `55${digits}`
    });
  }

  return phones;
}

function normalizePhone(value) {
  let digits = onlyDigits(value);

  if (
    digits.startsWith('55') &&
    digits.length >= 12
  ) {
    digits = digits.slice(2);
  }

  if (digits.length > 11) {
    digits = digits.slice(-11);
  }

  return digits;
}

function mapCliente(row) {
  return {
    id: row.CDPESSOACLI,

    identificacao: {
      nome: row.NOPESSOACLI || null,
      razaoSocial: row.NOPESSOA || null,
      nomeFantasia: row.NOFANTASIA || null,
      estabelecimento: row.NOESTABELECIMENTO || null,
      documento: row.CGCCIC
        ? onlyDigits(row.CGCCIC)
        : null,
      inscricaoEstadual: row.NRINSEST || null,
      inscricaoMunicipal: row.NRINSMUNICIP || null
    },

    contato: {
      emails: parseEmails(row.TXTEMAIL),
      telefones: parsePhones(row.NRFONE),
      telefoneOriginal: row.NRFONE || null
    },

    situacao: {
      ativo: row.FLGATIVO === 'S',
      pessoaAtiva: row.FLGATIVOPESSOA === 'S'
    },

    datas: {
      cadastro: normalizeDate(row.DTCADASTRO),
      alteracao: normalizeDate(row.DTALTERACAO),
      nascimento: normalizeDate(row.DTNASC)
    },

    comercial: {
      vendedorId: row.CDPESSOAREPRES || null,
      regiaoId: row.CDREGIAOVENDA || null,
      canalId: row.CDCANALVENDA || null,
      rotaId: row.CDROTAVENDA || null,
      tabelaPreco: row.NRTABPRECO || null,
      descontoPercentual:
        row.PERCDESCTABPRECO ?? null,
      classificacaoABC:
        row.CDCLASSIFICACAOABC || null
    },

    pagamento: {
      tipoCobrancaId:
        row.CDTIPOCOBRANCA || null,
      tipoPagamentoId:
        row.CDTIPOPAGTO || null,
      condicaoPagamentoId:
        row.CDCONDPAGTO || null,
      diaVencimento:
        row.DIAVENCTO || null
    },

    fidelidade: {
      saldo:
        Number(row.VLRSALDOFIDELIDADE || 0)
    }
  };
}

async function initOracle() {
  pool = await oracledb.createPool({
    user: process.env.ORACLE_USER,
    password: process.env.ORACLE_PASSWORD,
    connectString,
    poolMin: 1,
    poolMax: 5,
    poolIncrement: 1,
    poolTimeout: 60
  });

  console.log('✅ Pool Oracle criado');
}

async function withConnection(callback) {
  let connection;

  try {
    connection = await pool.getConnection();
    return await callback(connection);
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}

function safeCompare(a, b) {
  if (!a || !b) return false;

  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));

  if (x.length !== y.length) {
    return false;
  }

  return crypto.timingSafeEqual(x, y);
}

app.use(express.json());

// Record route templates only; URL parameters, query strings and API keys stay out of logs.
app.use((req, res, next) => {
  res.on('finish', () => {
    console.log(JSON.stringify({
      event: 'bridge.http.access',
      at: new Date().toISOString(),
      method: req.method,
      route: req.route?.path || '(unmatched)',
      status: res.statusCode,
      origin: req.socket.remoteAddress || null
    }));
  });
  next();
});

app.use((req, res, next) => {
  if (req.path === '/health') {
    return next();
  }

  const apiKey =
    req.headers['x-api-key'];

  if (
    !safeCompare(
      apiKey,
      process.env.API_KEY
    )
  ) {
    return res.status(401).json({
      ok: false,
      error: 'UNAUTHORIZED'
    });
  }

  next();
});

app.get('/health', async (req, res) => {
  let lastSuccessfulSync = null;
  try {
    const latest = await neonPool.query(`SELECT finished_at FROM climer.sync_runs
      WHERE status='SUCCESS' ORDER BY finished_at DESC LIMIT 1`);
    lastSuccessfulSync = latest.rows[0]?.finished_at || null;
    await withConnection(async connection => {
      await connection.execute(
        `SELECT 1 FROM DUAL`
      );
    });

    res.json({
      ok: true,
      service: 'climer-bridge',
      lastSuccessfulSync,
      oracle: {
        connected: true
      }
    });

  } catch (err) {
    console.error('Health check failed:', err.code || err.name || 'ERROR');

    res.status(503).json({
      ok: false,
      lastSuccessfulSync,
      oracle: {
        connected: false
      }
    });
  }
});

app.get('/v1/capabilities', (req, res) => {
  res.json({
    clientes: true,
    telefones: true,
    documentos: true,
    comercial: true,
    vendedorId: true,

    compras: false,
    itensComprados: false,
    financeiro: false,
    notasFiscais: false,
    metasVendedores: false
  });
});

app.get(
  '/v1/clientes/telefone/:telefone',
  async (req, res) => {
    try {
      const phone =
        normalizePhone(
          req.params.telefone
        );

      if (phone.length < 8) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_PHONE'
        });
      }

      const search =
        phone.length >= 10
          ? phone
          : phone.slice(-8);

      const rows =
        await withConnection(
          async connection => {
            const result =
              await connection.execute(
                `
                SELECT *
                FROM (
                  SELECT ${CLIENT_FIELDS}

                  FROM BIS.VW_CLIENTE

                  WHERE REGEXP_REPLACE(
                    NRFONE,
                    '[^0-9]',
                    ''
                  ) LIKE '%' || :phone || '%'

                  ORDER BY
                    CASE
                      WHEN FLGATIVO = 'S'
                      THEN 0
                      ELSE 1
                    END,
                    DTALTERACAO DESC
                )

                WHERE ROWNUM <= 10
                `,
                {
                  phone: search
                },
                {
                  outFormat:
                    oracledb.OUT_FORMAT_OBJECT
                }
              );

            return result.rows;
          }
        );

      const clientes =
        rows.map(mapCliente);

      res.json({
        ok: true,

        busca: {
          recebido:
            req.params.telefone,
          normalizado:
            phone
        },

        total:
          clientes.length,

        principal:
          clientes[0] || null,

        clientes
      });

    } catch (err) {
      console.error(err);

      res.status(500).json({
        ok: false,
        error: 'PHONE_SEARCH_FAILED'
      });
    }
  }
);

app.get(
  '/v1/clientes/documento/:documento',
  async (req, res) => {
    try {
      const documento =
        onlyDigits(req.params.documento);

      const rows =
        await withConnection(
          async connection => {
            const result =
              await connection.execute(
                `
                SELECT ${CLIENT_FIELDS}

                FROM BIS.VW_CLIENTE

                WHERE REGEXP_REPLACE(
                  CGCCIC,
                  '[^0-9]',
                  ''
                ) = :documento

                AND ROWNUM <= 10
                `,
                {
                  documento
                },
                {
                  outFormat:
                    oracledb.OUT_FORMAT_OBJECT
                }
              );

            return result.rows;
          }
        );

      const clientes =
        rows.map(mapCliente);

      res.json({
        ok: true,
        total: clientes.length,
        principal:
          clientes[0] || null,
        clientes
      });

    } catch (err) {
      console.error(err);

      res.status(500).json({
        ok: false,
        error: 'DOCUMENT_SEARCH_FAILED'
      });
    }
  }
);

app.get(
  '/v1/vendedores/:id/clientes',
  async (req, res) => {
    try {
      const vendedorId =
        Number(req.params.id);

      const limit = Math.min(
        Number(req.query.limit || 50),
        100
      );

      const rows =
        await withConnection(
          async connection => {
            const result =
              await connection.execute(
                `
                SELECT *
                FROM (
                  SELECT ${CLIENT_FIELDS}

                  FROM BIS.VW_CLIENTE

                  WHERE
                    CDPESSOAREPRES =
                    :vendedorId

                  ORDER BY
                    NOPESSOACLI
                )

                WHERE ROWNUM <= :limit
                `,
                {
                  vendedorId,
                  limit
                },
                {
                  outFormat:
                    oracledb.OUT_FORMAT_OBJECT
                }
              );

            return result.rows;
          }
        );

      res.json({
        ok: true,
        vendedorId,
        total:
          rows.length,
        clientes:
          rows.map(mapCliente)
      });

    } catch (err) {
      console.error(err);

      res.status(500).json({
        ok: false,
        error:
          'SELLER_CLIENTS_FAILED'
      });
    }
  }
);

app.get('/v1/clientes', async (req, res) => {
  try {
    const q =
      String(req.query.q || '')
        .trim();

    const limit = Math.min(
      Number(req.query.limit || 20),
      100
    );

    if (q.length < 2) {
      return res.status(400).json({
        ok: false,
        error: 'QUERY_TOO_SHORT'
      });
    }

    const text =
      `%${q.toUpperCase()}%`;

    const rows =
      await withConnection(
        async connection => {
          const result =
            await connection.execute(
              `
              SELECT *
              FROM (
                SELECT ${CLIENT_FIELDS}

                FROM BIS.VW_CLIENTE

                WHERE
                     UPPER(NOPESSOACLI) LIKE :text
                  OR UPPER(NOPESSOA) LIKE :text
                  OR UPPER(NOFANTASIA) LIKE :text
                  OR UPPER(TXTEMAIL) LIKE :text
                  OR UPPER(NRFONE) LIKE :text
                  OR UPPER(CGCCIC) LIKE :text

                ORDER BY
                  NOPESSOACLI
              )

              WHERE ROWNUM <= :limit
              `,
              {
                text,
                limit
              },
              {
                outFormat:
                  oracledb.OUT_FORMAT_OBJECT
              }
            );

          return result.rows;
        }
      );

    res.json({
      ok: true,
      total: rows.length,
      clientes:
        rows.map(mapCliente)
    });

  } catch (err) {
    console.error(err);

    res.status(500).json({
      ok: false,
      error: 'CLIENT_SEARCH_FAILED'
    });
  }
});

app.get(
  '/v1/clientes/:id',
  async (req, res) => {
    try {
      const id =
        Number(req.params.id);

      if (!Number.isInteger(id)) {
        return res.status(400).json({
          ok: false,
          error:
            'INVALID_CLIENT_ID'
        });
      }

      const row =
        await withConnection(
          async connection => {
            const result =
              await connection.execute(
                `
                SELECT ${CLIENT_FIELDS}

                FROM BIS.VW_CLIENTE

                WHERE CDPESSOACLI = :id
                  AND ROWNUM <= 1
                `,
                {
                  id
                },
                {
                  outFormat:
                    oracledb.OUT_FORMAT_OBJECT
                }
              );

            return result.rows[0] || null;
          }
        );

      if (!row) {
        return res.status(404).json({
          ok: false,
          error:
            'CLIENT_NOT_FOUND'
        });
      }

      res.json({
        ok: true,
        cliente:
          mapCliente(row)
      });

    } catch (err) {
      console.error(err);

      res.status(500).json({
        ok: false,
        error:
          'CLIENT_FETCH_FAILED'
      });
    }
  }
);

async function start() {
  if (!process.env.API_KEY) {
    console.error(
      '❌ API_KEY não configurada'
    );

    process.exit(1);
  }

  try {
    await initOracle();

    app.listen(PORT, () => {
      console.log('');
      console.log(
        '=============================='
      );
      console.log(
        ' CLIMER BRIDGE API'
      );
      console.log(
        '=============================='
      );
      console.log('');
      console.log(
        `http://localhost:${PORT}`
      );
      console.log('');
    });

  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

start();
