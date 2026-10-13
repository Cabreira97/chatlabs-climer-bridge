# Observação dos endpoints HTTP da Bridge

Início: 2026-10-13, após reiniciar `climer-bridge.service` com log de acesso.
Reavaliar a partir de 2026-10-27. Não havia log de requisições antes disso;
ausência de referências no código não comprova ausência de clientes externos.

O log `bridge.http.access` registra horário UTC, método, modelo da rota,
status HTTP e endereço remoto do socket. Não registra parâmetros de rota,
query string, corpo, chave de API nem valores de crédito. Requisições barradas
pela autenticação aparecem como `(unmatched)`.

Consultar:

```sh
journalctl --user -u climer-bridge.service --since '2026-10-13' --no-pager -o cat \
  | rg '"event":"bridge.http.access"'
```

Antes de remover as seis rotas de leitura, revisar os acessos por rota e
origem e confirmar com os responsáveis por integrações externas. `/health`
é usado para monitoramento e deve continuar disponível.
