# AJEITA no Windows

O AJEITA recebe links pelo WhatsApp e envia os vídeos na mesma conversa. É um serviço independente do App_OS, executado neste computador.

Envie um link público do TikTok, Instagram, Facebook, YouTube ou Pinterest e escreva **ajeita**. Também é possível responder ao link ou enviar `ajeita LINK`. O bot pode processar até cinco links por pedido. Vídeos longos são divididos em partes; use `ajeita completo` para solicitar o arquivo inteiro.

## Funcionamento

O computador precisa permanecer ligado, conectado à internet e sem entrar em suspensão. A tarefa agendada **AJEITA** inicia o script `scripts/start-local.ps1` em segundo plano após o login no Windows. O script reinicia o bot caso ele encerre e verifica atualizações do yt-dlp diariamente.

O painel fica em http://127.0.0.1:3000/pair. Para conectar, entre com o usuário `admin` e o `ADMIN_TOKEN` do arquivo `.env`; no celular, abra WhatsApp > Aparelhos conectados > Conectar aparelho e leia o QR. O estado também pode ser consultado em http://127.0.0.1:3000/healthz; `ready` indica que está pronto.

Para gerar avisos curtos e naturais com o Gemini, configure `GEMINI_API_KEY` no `.env` ou no ambiente do processo que inicia o AJEITA e reinicie a tarefa agendada. O modelo padrão é `gemini-3.5-flash-lite` e pode ser alterado por `GEMINI_MODEL`. O bot envia à API apenas o tipo de resposta necessário, sem número, link ou histórico da conversa. Sem a chave ou se a API falhar, ele usa mensagens locais.

Requisitos: Node.js 22, Google Chrome, Python com ambiente virtual `.venv` contendo `yt-dlp[default]` e `curl_cffi`, e FFmpeg/FFprobe no PATH. A configuração local fica no `.env`; a sessão do WhatsApp, cookies e histórico ficam em `data/` e não devem ser compartilhados.

Para autenticar TikTok, Instagram ou Facebook quando necessário, execute `npm run login:tiktok`, `npm run login:instagram` ou `npm run login:facebook` neste diretório. Entre na conta na janela aberta; os cookies são guardados em `data/`. Para vídeos com restrição de idade, a conta precisa ter permissão para assisti-los.

Para consultar a tarefa, execute `Get-ScheduledTask -TaskName AJEITA`. Os registros do inicializador e erros ficam em `logs/`. Para verificar o código, execute `npm test` e `npm run check`.

O WhatsApp Web usado pelo bot é uma integração não oficial e pode sofrer desconexões ou restrições. Vídeos privados, removidos ou protegidos podem não funcionar.
