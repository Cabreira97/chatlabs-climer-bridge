# Agendamento do sync

Estas unidades são instaladas no gerenciador systemd do usuário `arthurlongchamp`
na máquina `fedora`. O timer executa o sync todos os dias às 02h30 no fuso
local da máquina (`America/Sao_Paulo`).

Instalação nesta máquina:

```sh
mkdir -p ~/.config/systemd/user
ln -sfn "$PWD/systemd/climer-sync.service" ~/.config/systemd/user/climer-sync.service
ln -sfn "$PWD/systemd/climer-sync.timer" ~/.config/systemd/user/climer-sync.timer
systemctl --user daemon-reload
systemctl --user enable --now climer-sync.timer
```

O arquivo `.env` permanece fora do repositório e é lido pela unidade de serviço.
`loginctl show-user arthurlongchamp -p Linger` deve retornar `Linger=yes`.
Com a máquina desligada no horário agendado, aquela execução não ocorre.

Verificação:

```sh
systemctl --user list-timers climer-sync.timer
systemctl --user status climer-sync.timer
journalctl --user -u climer-sync.service -n 30 --no-pager
```
