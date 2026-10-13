-- Groups are the shared key: several client rows can belong to one group,
-- while either source can contain a group absent from the other source.
CREATE TABLE IF NOT EXISTS climer.client_groups (
  cdgrppessoa BIGINT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS climer.client_groups_staging
  (LIKE climer.client_groups INCLUDING ALL);

ALTER TABLE climer.clients
  ADD COLUMN IF NOT EXISTS cdgrppessoa BIGINT;
ALTER TABLE climer.clients_staging
  ADD COLUMN IF NOT EXISTS cdgrppessoa BIGINT;
CREATE INDEX IF NOT EXISTS clients_cdgrppessoa_idx
  ON climer.clients (cdgrppessoa);
CREATE INDEX IF NOT EXISTS clients_staging_cdgrppessoa_idx
  ON climer.clients_staging (cdgrppessoa);

CREATE TABLE IF NOT EXISTS climer.client_credit (
  cdgrppessoa BIGINT PRIMARY KEY REFERENCES climer.client_groups(cdgrppessoa),
  cdsitcredito NUMERIC,
  dtsitcredito TIMESTAMPTZ,
  flgativo CHAR(1) NOT NULL,
  flgassessoria CHAR(1) NOT NULL,
  flgcompraavista CHAR(1) NOT NULL,
  dtcadcliente TIMESTAMPTZ,
  dtultcompra TIMESTAMPTZ,
  vlrultcompra NUMERIC NOT NULL,
  dtmaiorfatura TIMESTAMPTZ,
  vlrmaiorfatura NUMERIC NOT NULL,
  dtmaioracumulo TIMESTAMPTZ,
  vlrmaioracumulo NUMERIC NOT NULL,
  dtlimitecredito TIMESTAMPTZ,
  vlrlimitecredito NUMERIC NOT NULL,
  sldlimitecredito NUMERIC NOT NULL,
  dtmaioratraso TIMESTAMPTZ,
  vlrmaioratraso NUMERIC NOT NULL,
  vlrndemitida NUMERIC NOT NULL,
  qtdndemitida NUMERIC NOT NULL,
  vlrndpaga NUMERIC NOT NULL,
  qtdndpaga NUMERIC NOT NULL,
  dtultchequedev TIMESTAMPTZ,
  vlrchequedev NUMERIC NOT NULL,
  qtdchequedev NUMERIC NOT NULL,
  vlrchequepago NUMERIC NOT NULL,
  qtdchequepago NUMERIC NOT NULL,
  dtultpagtocart TIMESTAMPTZ,
  vlrpagtocart NUMERIC NOT NULL,
  qtdpagtocart NUMERIC NOT NULL,
  vlrpago NUMERIC NOT NULL,
  qtdpago NUMERIC NOT NULL,
  vlravencer NUMERIC NOT NULL,
  qtdavencer NUMERIC NOT NULL,
  vlrvencido NUMERIC NOT NULL,
  qtdvencido NUMERIC NOT NULL,
  vlrafaturar NUMERIC NOT NULL,
  qtdafaturar NUMERIC NOT NULL,
  vlradiant NUMERIC NOT NULL,
  qtdchequespre NUMERIC NOT NULL,
  vlrchequespre NUMERIC NOT NULL,
  nrdiasmaioratraso NUMERIC NOT NULL,
  nrdiasatraso NUMERIC NOT NULL,
  nrdiasmedioatraso NUMERIC NOT NULL,
  dtmaioratraso_dias TIMESTAMPTZ,
  vlrmaioratraso_dias NUMERIC NOT NULL,
  nrdiasmaioratraso_dias NUMERIC NOT NULL,
  vlrticketmedio NUMERIC NOT NULL,
  cdestabultcompra NUMERIC,
  qtdnfvenda NUMERIC,
  vlrnfvenda NUMERIC
);
CREATE TABLE IF NOT EXISTS climer.client_credit_staging
  (LIKE climer.client_credit INCLUDING ALL);

-- Existing rows get their group on the next successful full refresh.
-- Nullable until then so deployment does not disrupt current readers.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_cdgrppessoa_fkey'
    AND conrelid = 'climer.clients'::regclass) THEN
    ALTER TABLE climer.clients ADD CONSTRAINT clients_cdgrppessoa_fkey
      FOREIGN KEY (cdgrppessoa) REFERENCES climer.client_groups(cdgrppessoa);
  END IF;
END $$;
