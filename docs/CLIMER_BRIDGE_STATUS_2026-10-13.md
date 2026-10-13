# CLIMER Bridge — trabalho realizado e pendências

**Atualizado em:** 13/10/2026 (America/Sao_Paulo)
**Repositório:** `arthuroliveira-debug/chatlabs-climer-bridge`, branch `main`
**Máquina de execução:** `fedora`, usuário `arthurlongchamp`

Este documento registra o que foi verificado no código, no Oracle, no Neon e
nos serviços durante o trabalho. Contagens e estado dos serviços são uma
fotografia do momento indicado; podem mudar com os próximos syncs.

## Arquitetura encontrada

- Oracle 10g (`10.2.0.4`), com `node-oracledb` `6.7.2` em modo Thick e
  Instant Client `11.2.0.4.0` em
  `/home/arthurlongchamp/oracle/instantclient_11_2`. A versão e o modo do
  driver não foram alterados.
- Origem de clientes: `BIS.VW_CLIENTE`. Origem de crédito: tabela
  `BIS.FIN_CREDITO`.
- Destino: PostgreSQL no Neon, schema `climer`.
- O caminho de consulta do produto é extensão → ChatLabs Cloud → Neon. O Cloud
  consulta `climer.clients`, `climer.client_phones` e `climer.client_emails`
  diretamente. O Oracle deve participar apenas da sincronização.
- Ainda existe uma API Express em `server.js` que consulta o Oracle por
  requisição. Seu destino depende da investigação de consumidores descrita
  abaixo.

## Etapa 1 — sync atômico

**Commit:** `fc10e58` — `feat(sync): refresh CLIMER mirror atomically with staging`

- Substituído o upsert em lotes por carga completa em tabelas persistentes de
  staging, seguida de promoção em uma transação PostgreSQL.
- A promoção apaga as linhas antigas e insere o conteúdo de staging na mesma
  transação. Uma falha ou interrupção antes do commit mantém as tabelas de
  produção anteriores consultáveis. Clientes removidos da origem desaparecem
  do espelho após um sync bem-sucedido.
- A carga é rejeitada se uma tabela vier vazia ou perder mais de 10% das linhas
  em relação à produção. Também são verificadas contagens e referências órfãs.
- `climer.sync_runs` passou a registrar duração e contagens por tabela em
  `duration_ms` e `table_counts`, além de início, fim, status e erro.
- Adicionados os comandos `npm start`, `npm run migrate`, `npm run sync` e
  `npm test`.
- Verificações: processo morto com `SIGKILL` durante staging sem mudança nas
  tabelas de produção; duas cargas completas consecutivas com o mesmo
  conteúdo lógico; `npm ci` e sync funcionando em clone limpo.

Arquivos principais: `sync-clients.js`, `migrations/001_atomic_refresh.sql`,
`scripts/migrate.js`, `tests/sync-clients.test.js`, `package.json`.

## Etapa 2 — agendamento noturno

**Commit:** `c597d8e` — `feat(sync): schedule nightly refresh with user systemd timer`

- Criados `systemd/climer-sync.service` e `systemd/climer-sync.timer`.
- Timer de usuário instalado, habilitado e ativo para **02h30**, no fuso
  `America/Sao_Paulo`. `loginctl` confirmou `Linger=yes` para
  `arthurlongchamp`, permitindo disparo sem sessão aberta.
- O serviço `climer-sync.service` foi executado manualmente pelo systemd e
  registrou `SUCCESS` no Neon.
- **Limite operacional:** a execução roda na estação de trabalho `fedora`.
  Com a máquina desligada às 02h30, a execução daquele dia não ocorre. O
  timer usa `Persistent=false` para não iniciar uma carga fora do horário de
  baixo movimento quando a estação voltar a ligar.

Instruções de instalação e inspeção: `systemd/README.md`.

## Etapa 3 — descoberta da FIN_CREDITO, somente leitura

Não houve alteração de código ou banco nesta etapa e, portanto, não houve
commit. Antes das consultas, foram lidos os levantamentos em `discovery/` e
`business-discovery/`.

- A metadata Oracle confirmou **53 colunas** em `BIS.FIN_CREDITO` e a coluna
  `CDGRPPESSOA` tanto nessa tabela quanto em `BIS.VW_CLIENTE`. Foram lidas
  cinco linhas de amostra.
- Na medição da etapa, `FIN_CREDITO` tinha 52.322 linhas e 52.322 grupos
  distintos: um registro de crédito por grupo. `VW_CLIENTE` tinha 53.371
  clientes em 52.317 grupos; 707 grupos tinham mais de um cliente, até 18.
  Havia dez registros de crédito sem cliente correspondente e cinco grupos
  de cliente sem crédito. Essas contagens são mutáveis.
- `climer.clients.id` corresponde a `CDPESSOACLI`, que é diferente de
  `CDGRPPESSOA`. A coluna de grupo não existia no Neon antes da Etapa 4.
- O usuário definiu `SLDLIMITECREDITO` como **saldo disponível do limite** e
  pediu para representar as datas sentinela de 1800 como `NULL`.

## Etapa 4 — crédito no espelho

**Commit:** `b098eb0` — `feat(sync): mirror CLIMER credit by person group atomically`

- A migração `002_client_credit.sql` acrescenta `cdgrppessoa` a
  `climer.clients` e à staging, cria `climer.client_credit` e sua staging,
  e cria `climer.client_groups` e sua staging. Clientes e crédito referenciam
  a tabela de grupos por FKs. Essa estrutura permite vários clientes por
  grupo e também grupos presentes em apenas uma das fontes.
- As 53 colunas reais de `FIN_CREDITO` são selecionadas explicitamente e
  espelhadas com seus nomes de origem em minúsculas no PostgreSQL. O sync
  confere a metadata antes da carga; a ausência de qualquer coluna esperada
  produz erro visível e impede a promoção.
- Clientes, grupos, crédito, telefones e emails são promovidos na **mesma
  transação**. Datas sentinela de 1800 viram `NULL`. Nenhum valor de crédito
  é escrito no log do sync; o log informa somente contagens, duração e erro.
- Duas cargas completas passaram com as mesmas contagens. Após a segunda,
  produção e staging de `client_credit` não tinham linhas divergentes nem
  referências órfãs. Os quatro testes automatizados passaram.

**Última execução confirmada no Neon:** `sync_runs.id=8`, `SUCCESS`, início
`2026-10-13T22:55:28.476Z`, fim `2026-10-13T22:56:10.973Z`, duração
`47.496 ms`; 53.403 clientes, 36.269 telefones, 16.888 emails, 52.360
grupos e 52.355 registros de crédito.

Arquivos principais: `credit-columns.js`, `migrations/002_client_credit.sql`,
`sync-clients.js`, `scripts/migrate.js`.

## Etapa 5 — investigação dos endpoints HTTP

**Commit:** `a8a7b73` — `feat(bridge): log HTTP route use and expose last successful sync`

- O `server.js` ainda oferece sete rotas GET: `/health`, `/v1/capabilities`,
  `/v1/clientes/telefone/:telefone`, `/v1/clientes/documento/:documento`,
  `/v1/vendedores/:id/clientes`, `/v1/clientes` e `/v1/clientes/:id`.
  As seis rotas além de `/health` permanecem disponíveis. A rota
  `/v1/capabilities` responde dados estáticos; as outras cinco consultam
  o Oracle.
- A extensão chama o endpoint CLIMER do **ChatLabs Cloud**, e o código do Cloud
  consulta o Neon. O JSON local do workflow n8n também contém uma consulta
  Postgres ao Neon; esse arquivo estava na lixeira local, portanto não prova
  que o workflow esteja ativo. Não foram encontradas referências às rotas da
  Bridge nos repositórios locais pesquisados.
- Antes desta etapa, a Bridge não registrava requisições. Assim, a busca no
  código não prova que clientes externos não a utilizam. Não houve remoção de
  rotas.
- Foi instalado log de acesso com horário UTC, método, **modelo da rota**,
  status e endereço remoto do socket. Parâmetros, query string, corpo e chave
  de API não entram no log. Chamadas barradas na autenticação aparecem como
  `(unmatched)`.
- `/health` agora acrescenta `lastSuccessfulSync` obtido do Neon e mantém o
  campo `oracle.connected`. O serviço foi reiniciado; `/health` respondeu
  200 com o timestamp acima, `/v1/capabilities` respondeu 200 com chave
  válida e uma chamada sem chave respondeu 401 sem expor o telefone no log.
- A observação começou em 13/10/2026. **Reavaliar a partir de 27/10/2026**,
  verificando acessos e confirmando integrações externas antes de remover
  rotas. Instruções: `docs/endpoint-observation.md`.

## O que falta

1. **Concluir a decisão sobre os endpoints.** Revisar os logs após o período
   de observação e confirmar com os responsáveis por integrações externas.
   Se não houver consumidores, remover as seis rotas além de `/health` e
   converter a Bridge em job de sync com `/health`. A decisão deve se basear
   em evidência de uso, não apenas na ausência de referências locais.
2. **Retirar a dependência Oracle do `/health` ao concluir a mudança de
   arquitetura.** Hoje ele já informa o último sync pelo Neon, mas ainda
   testa a conexão Oracle e o servidor HTTP ainda cria um pool Oracle ao
   iniciar. Com o Oracle indisponível, a API pode ficar fora do ar apesar de
   os dados sincronizados estarem no Neon.
3. **Confirmar a próxima execução agendada** em 14/10/2026 às 02h30 e
   verificar seu registro em `climer.sync_runs`. A confiabilidade do timer
   depende de a estação `fedora` permanecer ligada.
4. **Decidir a exposição de crédito no produto.** Este repositório só
   sincroniza o crédito. Ele não ganhou endpoint de crédito; qualquer leitura
   para a extensão deve ser desenhada no ChatLabs Cloud com acesso mínimo e
   auditoria de quem consultou qual cliente e quando. Isso ainda não foi
   implementado aqui nem no Cloud neste trabalho.

## Segurança e estado do repositório

- Credenciais permanecem em variáveis de ambiente. `.env` e `node_modules/`
  são ignorados pelo Git e foram conferidos antes de cada commit.
- A versão e o modo do driver Oracle não foram modificados.
- Em 13/10/2026, os commits de implementação e este relatório foram enviados
  para `origin/main`. O deploy nesta máquina reiniciou a API HTTP e manteve o
  timer de sync ativo; a Bridge não foi movida para outra hospedagem.
