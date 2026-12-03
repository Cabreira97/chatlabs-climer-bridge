# CLIMER Bridge

API que expõe dados de clientes do Oracle da CLIMER (`BIS.VW_CLIENTE`) e job que
espelha esses dados num Postgres (Neon, schema `climer`).

Há dois processos:

| Processo | Comando | O que faz |
|---|---|---|
| API HTTP | `npm start` (`node server.js`) | Rotas descritas abaixo |
| Sync | `npm run sync` | Roda as migrations e copia Oracle → Postgres |

## Configuração

Copie `.env.example` para `.env` e preencha. O `.env` não é commitado.

| Variável | Obrigatória | Descrição |
|---|---|---|
| `ORACLE_HOST` | sim | Host do Oracle |
| `ORACLE_PORT` | não | Padrão `1521` |
| `ORACLE_SERVICE` | sim | Service name |
| `ORACLE_USER` | sim | Usuário |
| `ORACLE_PASSWORD` | sim | Senha |
| `DATABASE_URL` | sim | Connection string do Postgres (Neon) |
| `API_KEY` | sim | Segredo exigido no header `x-api-key` |
| `PORT` | não | Padrão `3000` |

Toda leitura do `.env` passa por `config.js`. A API não sobe se `API_KEY`,
`DATABASE_URL` ou `ORACLE_*` estiverem ausentes.

O driver `oracledb` roda em modo Thick e exige o Oracle Instant Client no
`LD_LIBRARY_PATH`. A imagem do `Dockerfile` já o inclui.

## Autenticação

Todas as rotas, exceto `/health`, exigem o header:

```
x-api-key: <API_KEY>
```

Sem o header, ou com valor errado, a resposta é `401`:

```json
{ "ok": false, "error": "UNAUTHORIZED" }
```

## Rotas

Todas as respostas são JSON com o campo `ok`. Em erro, `ok` é `false` e `error`
traz um código.

### `GET /health`

Sem autenticação. Testa o Oracle e informa o último sync bem-sucedido
(`climer.sync_runs`).

`200`:

```json
{
  "ok": true,
  "service": "climer-bridge",
  "lastSuccessfulSync": "2026-10-13T22:56:10.973Z",
  "oracle": { "connected": true }
}
```

`503` quando o Oracle ou o Postgres falham:
`{ "ok": false, "lastSuccessfulSync": null, "oracle": { "connected": false } }`.

### `GET /v1/capabilities`

Lista o que a API oferece. Hoje `clientes`, `telefones`, `documentos`,
`comercial` e `vendedorId` são `true`. `compras`, `itensComprados`,
`financeiro`, `notasFiscais` e `metasVendedores` são `false`.

### `GET /v1/clientes?q=<texto>&limit=<n>`

Busca livre por nome, razão social, nome fantasia, e-mail, telefone ou
documento (`LIKE` sem diferenciar maiúsculas).

| Parâmetro | Descrição |
|---|---|
| `q` | Obrigatório, mínimo 2 caracteres |
| `limit` | Padrão 20, máximo 100 |

Resposta: `{ "ok": true, "total": 3, "clientes": [ ... ] }`.
Erros: `400 QUERY_TOO_SHORT`, `500 CLIENT_SEARCH_FAILED`.

### `GET /v1/clientes/:id`

Busca por `CDPESSOACLI`. Resposta: `{ "ok": true, "cliente": { ... } }`.
Erros: `400 INVALID_CLIENT_ID`, `404 CLIENT_NOT_FOUND`, `500 CLIENT_FETCH_FAILED`.

### `GET /v1/clientes/telefone/:telefone`

Aceita qualquer formatação, com ou sem `55`. O número é normalizado para até 11
dígitos. Com 10 ou mais dígitos busca o número inteiro; com menos, usa os 8
últimos. Até 10 resultados, ativos primeiro e depois pelos mais recentemente
alterados.

```json
{
  "ok": true,
  "busca": { "recebido": "+55 (11) 98765-4321", "normalizado": "11987654321" },
  "total": 1,
  "principal": { "...": "..." },
  "clientes": [ { "...": "..." } ]
}
```

Erros: `400 INVALID_PHONE` (menos de 8 dígitos), `500 PHONE_SEARCH_FAILED`.

### `GET /v1/clientes/documento/:documento`

Busca por CPF/CNPJ (`CGCCIC`). Só os dígitos importam. Até 10 resultados.
Resposta: `{ "ok": true, "total": 1, "principal": { ... }, "clientes": [ ... ] }`.
Erro: `500 DOCUMENT_SEARCH_FAILED`.

### `GET /v1/vendedores/:id/clientes?limit=<n>`

Clientes de um vendedor (`CDPESSOAREPRES`), ordenados por nome. `limit` padrão
50, máximo 100.
Resposta: `{ "ok": true, "vendedorId": 12, "total": 50, "clientes": [ ... ] }`.
Erro: `500 SELLER_CLIENTS_FAILED`.

## Formato do cliente

```json
{
  "id": 123,
  "identificacao": {
    "nome": "", "razaoSocial": "", "nomeFantasia": "", "estabelecimento": "",
    "documento": "só dígitos", "inscricaoEstadual": "", "inscricaoMunicipal": ""
  },
  "contato": {
    "emails": ["a@b.com"],
    "telefones": [{ "digits": "11987654321", "whatsapp": "5511987654321" }],
    "telefoneOriginal": ""
  },
  "situacao": { "ativo": true, "pessoaAtiva": true },
  "datas": { "cadastro": "ISO", "alteracao": "ISO", "nascimento": "ISO" },
  "comercial": {
    "vendedorId": 0, "regiaoId": 0, "canalId": 0, "rotaId": 0,
    "tabelaPreco": 0, "descontoPercentual": 0, "classificacaoABC": ""
  },
  "pagamento": {
    "tipoCobrancaId": 0, "tipoPagamentoId": 0,
    "condicaoPagamentoId": 0, "diaVencimento": 0
  },
  "fidelidade": { "saldo": 0 }
}
```

Datas anteriores ou iguais a 1800 (sentinela do Oracle) viram `null`.

## De onde vêm os dados

As rotas `/v1/*` consultam o **Oracle direto** (`BIS.VW_CLIENTE`), sem passar
pelo espelho. O Postgres é usado pelo sync e pelo `/health`. Por isso a API
precisa alcançar o Oracle em tempo de execução.

## Sync e espelho

`sync-clients.js` copia clientes, telefones, e-mails, crédito
(`BIS.FIN_CREDITO`) e grupos para o schema `climer` no Postgres, usando tabelas
de staging e troca atômica. Cada execução é registrada em `climer.sync_runs`.
O ChatLabs Cloud consulta esse espelho diretamente.

Agendamento local: `systemd/` (timer às 02h30). No Railway, use um serviço
separado com Cron Schedule e start command `npm run sync`.

## Deploy

O `Dockerfile` inclui o Instant Client. Para o Railway, crie um serviço web com
o Dockerfile como está e, se quiser o sync, um segundo serviço com o mesmo repo
e o start command `npm run sync`. Configure as variáveis do `.env` nos dois.
