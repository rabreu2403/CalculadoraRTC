# Simulador de Nota Fiscal — CBS/IBS (Reforma Tributária)

Simula notas fiscais de **material (NF-e)** e de **serviço (NFS-e)** com quantos itens você quiser,
calculando CBS, IBS (estadual e municipal) e Imposto Seletivo com as **calculadoras oficiais da
Receita Federal**. Tudo fica gravado em banco de dados e é usado pela **interface web**, com login.
Não há acesso externo por API nem chaves de API.

> É um simulador. Nenhum documento gerado aqui tem validade fiscal.

## O que vem da Receita Federal

| Repositório oficial | Para que serve aqui |
|---|---|
| [calculadora-rtc-regime-regular](https://github.com/ReceitaFederal/calculadora-rtc-regime-regular) | Cálculo de CBS/IBS/IS no regime regular, tabelas oficiais (NCM, NBS, CST, cClassTrib, alíquotas, municípios) e XML dos grupos IBSCBS da NF-e |
| [calculadora-rtc-simples-nacional](https://github.com/ReceitaFederal/calculadora-rtc-simples-nacional) | Cálculo de CBS/IBS para empresas do Simples Nacional |
| [calculadora-rtc-gerador-danfse](https://github.com/ReceitaFederal/calculadora-rtc-gerador-danfse) | PDF do DANFSe (documento auxiliar da NFS-e) |

Os três são compilados **a partir do código-fonte público**, na versão (commit) indicada no `.env`.
Nenhum código deles foi alterado.

### DANFE de NF-e (produto): NFePHP sped-da

A Receita Federal **não publica gerador oficial** do DANFE de NF-e. Para as notas de material, o PDF é gerado
com a biblioteca [NFePHP sped-da](https://github.com/nfephp-org/sped-da) (PHP), considerada o **padrão ouro da
comunidade**: mais de uma década em produção, comunidade gigantesca e rápida atualização com as regras da SEFAZ.
A tela avisa isso ao lado do botão **DANFE**.

Como a calculadora oficial gera só os grupos IBSCBS (e não a NF-e inteira), a API monta uma **NF-e modelo 55
completa** (`api/src/nfe-xml.js`): dados da nota (emitente, destinatário, itens, totais) + os grupos `<IBSCBS>`
e `<IBSCBSTot>` exatamente como o gerador oficial (`/calculadora/xml/generate`) os devolve. ICMS, IPI, PIS e COFINS
não são simulados e saem zerados. A nota sai em **homologação** (`tpAmb=2`, "sem valor fiscal"), com chave de
acesso válida no formato, e os valores de CBS/IBS aparecem nas informações do item e nas informações complementares
(o leiaute atual do DANFE ainda não tem quadro próprio para CBS/IBS).

O Node chama `php api/danfe/gerar.php` (XML pela entrada, PDF pela saída). As dependências PHP ficam fixadas em
`api/danfe/composer.lock`; para atualizar a sped-da, rode `composer update` em `api/danfe` e mande por pull request.

## Como funciona

```
 Navegador ──┐
             ├──►  api (Node.js) ──► Postgres  (notas e itens simulados)
 Sistemas ───┘          │
   (REST)               ├──► calc-regime-regular   (Java, oficial, SQLite oficial embutido)
                        ├──► calc-simples-nacional (Java, oficial, SQLite oficial embutido)
                        ├──► danfse                (Go, oficial)
                        └──► php api/danfe/gerar.php (DANFE de NF-e, NFePHP sped-da)

 atualizador ──► GitHub da Receita: versão nova? compila → testa isolada → implanta → confere → (ou reverte)
```

* **Postgres** guarda as notas, os itens, os valores calculados e, para auditoria, exatamente o que
  foi enviado à calculadora oficial e o que ela respondeu (com a versão da calculadora e da base).
* As **tabelas oficiais** continuam no SQLite que cada calculadora gera com os scripts da própria
  Receita, então ficam sempre iguais às da versão oficial em uso.

## Como rodar (na sua máquina)

Pré-requisito: [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows, macOS ou Linux), com pelo menos **4 GB de memória** liberados para o Docker.

```bash
cp .env.exemplo .env        # no Windows: copy .env.exemplo .env
docker compose up -d --build
```

A primeira vez demora alguns minutos (compila as calculadoras e gera o banco oficial). Depois:

* Interface web: **http://localhost:3000**
* Situação dos serviços: http://localhost:3000/api/saude

Para parar: `docker compose down` (as notas continuam salvas no volume `pgdados`).

## Usando a interface web

1. Escolha **Material** ou **Serviço**, o regime (regular ou Simples), a data, a UF e o município.
2. Adicione os itens (ou clique em **Carregar exemplo**). Para material informe o **NCM**; para serviço, o **NBS**.
   O campo **cClassTrib** sugere as classificações vigentes; o CST é preenchido a partir dele.
3. **Simular sem salvar** mostra o cálculo; **Calcular e salvar nota** grava no banco.
4. Em **Notas salvas** você reabre, recalcula, exclui, imprime o espelho e baixa o **DANFSe oficial (PDF)** das notas de serviço
   ou o **DANFE (PDF)** das notas de material (gerado com NFePHP sped-da; não é oficial da Receita, veja acima).
   Se a nota de material tiver um XML de NF-e importado, aparece também **DANFE do XML importado**.
5. Em **Sistema** você vê as versões em uso e o histórico do agente de atualização.

### Importar XML e DANFE de outro sistema e comparar

* **Utilizar dados de XML** (tela Nova nota): carrega um XML de **NF-e** (com os grupos `IBSCBS` da Reforma)
  ou de **NFS-e nacional** gerado em outro ambiente e preenche a tela (operação, emitente, destinatário, itens,
  CST/cClassTrib, alíquotas). Ao simular ou salvar, o resultado mostra no final as **divergências entre as tags
  do XML** (`vBC`, `pCBS`, `vCBS`, `vIBSUF`, `vIBSMun`, `vIBS`, `vIS`, CST, cClassTrib, totais `IBSCBSTot`)
  e o que a calculadora oficial calculou (diferença de até R$ 0,01 conta como igual).
* **Importar DANFE (PDF)**: lê o DANFE/DANFSe criado fora do simulador. A leitura é de **melhor esforço**:
  usa o texto do PDF (sem OCR) e procura cada valor pelo rótulo impresso acima dele. No DANFSe oficial da
  Receita todos os campos de CBS/IBS são lidos; em DANFE de NF-e o layout varia por emissor, então confira
  e corrija os valores em "conferir / corrigir". PDF escaneado (imagem) não tem texto: digite os valores.
* **Mostrar divergências** e **Comparar lado a lado**: aparecem quando há XML e/ou DANFE importado e põem
  nota (XML) × espelho (cálculo) × DANFE lado a lado, destacando os campos que não batem. Em uma nota
  salva, a página `/notas/{id}/comparar` (link "comparar" em Notas salvas) permite importar ou trocar o
  XML e o DANFE depois, salvar correções dos valores do DANFE e baixar os arquivos importados.
* O XML e o PDF importados ficam gravados **na própria nota**, visíveis só para quem é dono dela.
* **Criação em Massa** (tela Nova nota): envie um **ZIP** com vários XMLs (NF-e e/ou NFS-e) e, se quiser,
  os PDFs dos DANFEs/DANFSes. Cada XML vira uma nota calculada e salva na sua conta, com o XML e o DANFE
  guardados. O DANFE é ligado ao XML pela **chave de acesso** lida no PDF; se não houver chave, pelo **nome
  do arquivo** (`nfe-123.xml` + `danfe-123.pdf`). A tela mostra o andamento e um resumo por arquivo (ok,
  divergências, erro), com links para comparar e para o espelho. Limites: ZIP de até 50 MB, até 300
  XMLs/PDFs, 10 MB por arquivo; pastas dentro do ZIP são aceitas e outros arquivos são ignorados.
  Rota: `POST /api/importar/massa` (corpo `application/zip`, resposta NDJSON com uma linha por arquivo).

### Sobre as alíquotas

* **2026**: a calculadora aplica as alíquotas oficiais de teste (CBS 0,9% e IBS 0,1%) e não aceita outras.
* **A partir de 2027**: a calculadora exige que você informe as alíquotas. Enquanto a Receita não publicar
  as de referência, a tela sugere CBS 8,8% / IBS 0,05% + 0,05% (editáveis), e o resultado sai marcado como
  *cálculo simulado*.
* **Simples Nacional**: informe as alíquotas efetivas de CBS e IBS do contribuinte (ex.: 2,75% e 1,25%).

## Rotas internas

A tela conversa com o servidor pelas rotas abaixo. Elas exigem a sessão (cookie) aberta no login da
tela; não aceitam `Authorization: Bearer` nem `X-API-Key`, e não há especificação OpenAPI publicada.

| Método | Caminho | O que faz |
|---|---|---|
| POST | `/api/simular` | Calcula sem gravar |
| POST | `/api/notas` | Calcula e grava |
| GET | `/api/notas` | Lista (`?pagina=&limite=&tipo=`) |
| GET | `/api/notas/{id}` | Consulta (`?detalhe=completo` traz requisição e resposta oficiais) |
| PUT | `/api/notas/{id}` | Altera e recalcula |
| POST | `/api/notas/{id}/recalcular` | Recalcula com os mesmos dados |
| DELETE | `/api/notas/{id}` | Exclui |
| GET | `/api/notas/{id}/xml` | XML (NFS-e completa, ou grupos IBSCBS da NF-e) |
| GET | `/api/notas/{id}/danfse` | PDF do DANFSe oficial (serviço) |
| GET | `/api/notas/{id}/danfe` | PDF do DANFE (material), com NFePHP sped-da. `?origem=importado` usa o XML de NF-e importado; `?download` baixa |
| GET | `/api/notas/{id}/xml-nfe` | NF-e completa (modelo 55, homologação) usada no DANFE |
| POST | `/api/danfe` | PDF do DANFE de qualquer XML de NF-e enviado no corpo (`Content-Type: application/xml`), sem gravar |
| GET | `/api/catalogos/...` | UFs, municípios, CST/cClassTrib, NCM, NBS, alíquotas, atividades do Simples |
| GET | `/api/saude`, `/api/versoes`, `/api/atualizacoes` | Operação |

Cada item volta com `estado` (o `estadoItem` oficial: `CALCULADO`, `CALCULO_SIMULADO`,
`INCONSISTENCIA_ENTRADA`...), os valores de CBS/IBS/IS, a memória de cálculo oficial e, se houver,
os erros com o código da Receita (ex.: `REG-011 NCM não vinculada`). Um item com erro não impede o
cálculo dos demais; a nota fica como `CALCULADA_COM_ERROS`.

## Atualização automática

O serviço `atualizador` verifica os três repositórios da Receita a cada `INTERVALO_HORAS` (padrão: 6 h).
Quando encontra um commit novo no ramo `main`:

1. **Compila** a imagem nova sem tocar na que está no ar.
2. **Testa isolada**: sobe a versão nova num container à parte e confere um cálculo de referência
   (ex.: CBS de R$ 1.000,00 em 2026 = R$ 9,00) ou a geração do PDF.
3. **Implanta** (atualiza o `.env` e recria só o serviço afetado).
4. **Confere de ponta a ponta** pelo simulador (nota de serviço, de material e do Simples).
5. Se o passo 1 ou 2 falhar, nada muda. Se o passo 4 falhar, **volta para a versão anterior**.

Tudo fica registrado e aparece na aba **Sistema**. Comandos úteis:

```bash
docker compose exec atualizador node /app/atualizador.mjs              # verificar e implantar agora
docker compose exec atualizador node /app/atualizador.mjs --verificar  # só verificar
docker compose logs -f atualizador
```

Para só ser avisado, sem implantar sozinho, use `AUTO_IMPLANTAR=false` no `.env`.

> Se a Receita mudar o formato da API de forma incompatível, os testes do passo 2 ou 4 falham e a versão
> antiga continua no ar. Nesse caso o simulador precisa de um ajuste antes de aceitar a versão nova.

O agente usa o Docker da própria máquina (monta `/var/run/docker.sock`). Isso é normal para esse tipo de
ferramenta, mas significa que ele tem controle sobre o Docker: não exponha essa máquina sem proteção.

## Limitações conhecidas

* A NFS-e nacional descreve **um** serviço por documento. Com vários itens, o XML/DANFSe usa o NBS e a
  classificação do primeiro item e lista todos os itens nas informações complementares; os totais somam todos.
* A Receita não publicou gerador de DANFE (NF-e). Para notas de material há um **espelho** imprimível
  (`/notas/{id}/espelho`) com os mesmos dados.
* Imposto Seletivo: no Simples, informe o valor já calculado (`valorImpostoSeletivo`). No regime regular o
  simulador ainda não envia o grupo do IS.
* O XML da NF-e vem só para o regime regular (a calculadora do Simples não gera XML).

## Testes

```bash
cd api && npm install && npm test
```

## Colocar numa VPS (endereço fixo, HTTPS e login)

Numa VPS com Ubuntu 24.04 (recomendado: 4 vCPU e 8 GB, ex.: Hetzner CX32), com o projeto em `/root/simulador-nf`:

```bash
bash simulador-nf/producao/instalar.sh                  # endereço gratuito https://<ip>.sslip.io
bash simulador-nf/producao/instalar.sh meu.dominio.com  # ou o seu domínio, já apontando para o IP
```

O instalador instala o Docker, libera no firewall só SSH, 80 e 443, cria swap, gera a senha do banco e a
senha de acesso, liga o HTTPS automático (Let's Encrypt, via Caddy) com login na frente de tudo, agenda
backup diário do banco em `/root/backups` (14 dias) e mostra endereço, usuário e senha no final
(guardados em `/root/simulador-acesso.txt`). Pode ser rodado de novo sem perder dados.

* Trocar a senha de acesso: `bash simulador-nf/producao/trocar-senha.sh [nova-senha]`
* As rotas `/api` ficam atrás do mesmo login (HTTP Basic).

## Cadastro e privacidade dos dados

Quem abre o simulador cria uma conta (nome, email, telefone e senha) e confirma o email com um
código de 6 dígitos. Depois entra com **email e senha**; a sessão dura 30 dias no navegador.

* **Esqueci minha senha** (igual ao licitaOK): na tela de login a pessoa pede um link por email, que
  vale 30 minutos e uma única vez. A resposta é sempre a mesma, exista ou não a conta; só o hash do
  link fica no banco; pedir de novo invalida os links anteriores; ao criar a nova senha todas as
  sessões abertas daquele usuário são encerradas. Limites: 3 pedidos por hora por email e 20 por
  hora por IP. O link usa `APP_URL` (ex.: `https://simulador.blendit-usa.com`); sem ele, usa o
  domínio do Replit (`REPLIT_DOMAINS`).
* Senha: pelo menos 10 caracteres, com 3 destes: minúscula, maiúscula, número e símbolo. Guardada
  com scrypt. Tentativas de login: 10 por email e 30 por IP a cada 15 minutos.
* Contas criadas antes de existir senha entram por **Esqueci minha senha** para criar a primeira.
* Cada usuário vê **somente as notas que ele mesmo criou**; as notas de outras pessoas ou empresas
  não aparecem na lista nem podem ser abertas, recalculadas ou apagadas (o servidor responde 404).
* O acesso é só pela tela: a sessão vai no cookie do navegador. Não existem chaves de API, e
  tokens em `Authorization: Bearer` ou `X-API-Key` não são aceitos.
* Envio dos emails: por SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, por exemplo o Gmail
  com senha de app) ou pelo Resend (`RESEND_API_KEY`). Se os dois estiverem preenchidos, vale o SMTP.
  O "De:" segue o domínio acessado: `EMAIL_REMETENTE` na versão Blend IT e `EMAIL_REMETENTE_TAXBRAERP` na
  taxbraERP (padrão `taxbraERP <nao-responda@taxbraerp.com.br>`). Sem nenhum provedor, fora de produção o código e o link aparecem no
  console (útil para testar na própria máquina).
* Notas gravadas antes do cadastro por usuário não têm dono e não aparecem.
* **Usuário de teste** (para demonstrações): com o Secret `USUARIO_TESTE_ATIVO=true`, a conta
  `123@abc.com` / senha `123abc` (nome "Roberto Teste", telefone 21980355333) entra pelo login
  normal, sem código por email. Fica desligado por padrão. Quem souber a senha vê as notas dessa
  conta, então não grave dados reais nela. Ao apagar o Secret (ou trocar para `false`) e reiniciar,
  ela deixa de entrar e as sessões abertas por ela deixam de valer.

## Apagar os meus dados

Em **Notas salvas → Apagar meus dados** cada usuário define as regras para apagar **as próprias**
notas e itens (a conta e a senha continuam):

* **Diariamente às 23h59** (horário de Brasília): pode ser ligado ou desligado. A tarefa roda
  dentro do próprio app, conferindo a cada minuto (no Replit não há cron); se o app estava parado
  às 23h59, ela roda assim que ele volta. Com mais de uma instância, só uma executa.
* **Ao sair da aplicação**: as notas são apagadas quando a pessoa clica em **Sair**. Uma sessão
  que só expira, sem clicar em Sair, não apaga nada; para garantir, combine com a regra diária.
* **Sob demanda**: botão "Apagar todos os meus dados agora", que pede a senha para confirmar.

Rotas usadas pela tela: `GET`/`PUT /api/conta/limpeza` com `{"diaria": true|false, "aoSair": true|false}` e
`POST /api/conta/apagar-dados` com `{"senha": "..."}`.

## Acesso e administrador

## Administrador

O administrador é definido no Secret **`ADMIN_EMAIL`** do Replit: um email, ou vários separados por vírgula
(ex.: `roberto.abreu@blendit.com, outra.pessoa@blendit.com`). Sem o Secret, vale `roberto.abreu@blendit.com`.
A mudança vale depois de reiniciar o app (Stop/Run ou `npm run atualizar`); a pessoa precisa ter conta com o
email confirmado. O administrador vê as notas de **todos** os usuários: em **Notas salvas**, marque "Todos os usuários"; o
painel de contas fica na aba **Usuários** (só aparece para os administradores).
Ele pode abrir, ver o espelho, o XML e o DANFSe de qualquer nota, mas recalcular, alterar e
excluir continuam só com o dono.

O painel **Usuários** mostra a empresa (tirada do domínio do email; Gmail, Hotmail e outros provedores pessoais aparecem como "Pessoa Física", e os corporativos vêm primeiro), nome, email, telefone, data de criação, aceite do termo de uso (data/hora, versão e IP),
último login, número de logins, última atividade e a utilização de cada conta: notas salvas hoje, notas criadas,
simulações, recálculos, importações (XML, DANFE e criação em massa) e documentos gerados (XML, DANFE, DANFSe).
Os contadores ficam na própria conta (`db/006_painel_admin.sql`), então continuam valendo depois que o usuário
apaga as notas; começam a contar a partir desta versão. Tem busca, filtros (ativos, sem aceite do termo, email
não confirmado) e exportação em CSV. A conta fixa de teste (123@abc.com) não aparece no painel. Rota: `GET /api/admin/usuarios`.

## Central de ajuda (dúvidas, sugestões e erros)

Em todas as telas logadas há um botão **Ajuda** flutuante no canto inferior direito. Ele abre uma janela para:

* **Tirar dúvida** com os especialistas SAP;
* **Sugerir melhoria** ou nova funcionalidade;
* **Reportar erro**.

A pessoa escreve o assunto e a mensagem e pode colar prints com **Ctrl+V** (⌘+V no Mac), arrastar ou anexar imagens:
até 3 por mensagem, PNG, JPEG, GIF ou WebP, até 2 MB cada (a tela reduz prints muito grandes antes de enviar; o
servidor confere o tipo pelo conteúdo do arquivo). Cada pedido vira um **chamado** numerado, com status
**Aberto**, **Em andamento** ou **Resolvido**, e a conversa continua na aba **Ajuda**.

* O **usuário** vê só os próprios chamados, responde, marca como resolvido ou reabre (escrever num chamado resolvido também reabre).
* A **equipe de suporte** vê os chamados de todos, com nome, email, a tela em que a pessoa estava e o navegador; responde
  e muda o status (a primeira resposta coloca o chamado em andamento). Para o usuário, a resposta aparece como "Suporte Blend IT".
* **Mensagem nova**: um número vermelho aparece no botão Ajuda, na aba Ajuda e no título da janela, atualizado a cada
  45 segundos. Na lista, os chamados com mensagem nova têm um ponto vermelho e o filtro "Só com mensagem nova".

**Quem é suporte:** os administradores (`ADMIN_EMAIL`) e quem estiver no Secret opcional **`SUPORTE_EMAILS`** (um ou
vários emails separados por vírgula, com conta e email confirmado). Vale depois de reiniciar o app.

**Aviso por email** (só se o envio de email estiver configurado, SMTP ou Resend): chamado novo ou mensagem nova de usuário
vai para os emails de `SUPORTE_EMAILS` (ou, sem ele, para os administradores); resposta do suporte vai para o usuário. O
email traz o link direto para a conversa (`/#ajuda/{id}`). Falha no email nunca impede o registro do chamado.

Os chamados ficam em `chamado`, `chamado_mensagem` e `chamado_anexo` (`db/007_ajuda.sql`). "Apagar meus dados" apaga
só as notas; os chamados continuam. Rotas: `GET /api/ajuda/resumo` (aviso), `GET|POST /api/ajuda/chamados`,
`GET|PATCH /api/ajuda/chamados/{id}`, `POST /api/ajuda/chamados/{id}/mensagens` e `GET /api/ajuda/anexos/{id}`.

## Termo de uso

O Termo de Uso e Política de Privacidade fica em `api/public/termo-de-uso.html` (também acessível pelo link no
rodapé). No cadastro, ele abre num pop-up com rolagem, e o botão "Li e aceito o termo" só é liberado depois que a pessoa
rola até o fim. Sem o aceite, o cadastro não é feito. Ficam gravados na conta a data/hora do aceite, a versão do termo e o IP.

Para mudar o texto: aumente a versão no `<meta name="termo-versao">` e no subtítulo da página, e em `TERMO_VERSAO`
(`api/src/auth.js`); um teste confere que as duas estão iguais. O cadastro só aceita a versão atual. Os dados da
empresa (razão social, CNPJ, endereço, contato, DPO e foro) já estão no texto; ele deve ser revisado por um advogado antes de publicar. Contas criadas antes continuam entrando
normalmente, sem aceite registrado.

## Página de divulgação (/inicio)

Quem chega sem login cai em `/inicio`, uma página pública que explica o simulador, leva ao cadastro e tem botões
para compartilhar (WhatsApp, LinkedIn, email, copiar link). É esse o endereço para divulgar: ele traz as
metatags de prévia de link (Open Graph) com a imagem `api/public/og-imagem.jpg`. Secrets opcionais:

* `URL_PUBLICA`: endereço público do site (ex.: `https://simulador.blendit.com`), usado nas prévias de link.
  Sem ele, vale o endereço pelo qual a pessoa acessou.
* `CONTATO_WHATSAPP` (número com DDI, ex.: `5521999999999`) ou `CONTATO_EMAIL`: destino do botão
  "Falar com um especialista". Sem nenhum dos dois, o botão abre blendit.com.

Os logos da SAP e da Receita Federal em `api/public/marcas/` são marcadores provisórios: troque pelos arquivos
oficiais (mesmo nome) respeitando as regras de uso de cada marca.

## Duas versões de exibição pelo endereço: Blend IT e taxbraERP

Um deploy e um banco só atendem os dois domínios. A versão sai do **endereço acessado**:

* endereço com `taxbra` no nome (ex.: `taxbraerp.com.br`, `www.taxbraerp.com.br`): versão **taxbraERP**: logo taxbraERP
  no topo, no login e nas telas internas, sem menção à Blend IT; "Especialistas em SAP e Oracle" com os logos SAP e
  Oracle; rodapé sem a parceria SAP; texto dos especialistas em SAP e Oracle; carrossel das empresas parceiras ativas no
  fim da página inicial; termo de uso próprio; emails assinados por taxbraERP;
* endereço com `blendit` no nome (ex.: `calculadorartc.blendit.com`): versão **Blend IT**, como sempre foi;
* qualquer outro endereço (ex.: o `*.replit.app`): o Secret opcional `URL_OWNER` decide (`taxbraERP` ou `Blend`; sem ele, Blend IT).

**Atalho por caminho:** `/blendit` em qualquer domínio (ex.: `taxbraerp.com.br/blendit`) abre a versão Blend IT
como se a pessoa tivesse entrado por `calculadorartc.blendit.com`; `/taxbraerp` faz o mesmo com a taxbraERP. A escolha fica
gravada no navegador (cookie `marca`, 1 ano) e vale em todas as telas, no termo aceito e nos emails, até usar o outro
atalho. Os links dos emails pedidos assim passam pelo atalho (ex.: `taxbraerp.com.br/blendit/nova-senha.html?...`).

Secrets opcionais: `DOMINIOS_TAXBRAERP` e `DOMINIOS_BLEND` (domínios separados por vírgula) para endereços sem a marca
no nome; `URL_PUBLICA` com um endereço de cada marca (ex.: `https://calculadorartc.blendit.com,https://taxbraerp.com.br`)
fixa o endereço usado nos links dos emails, no canonical e no sitemap de cada versão. Sem ele, vale o endereço acessado.
Os avisos da central de ajuda para o usuário saem com a marca do termo que ele assinou no cadastro.
O login é separado por domínio (o cookie de sessão é de cada endereço); a conta é a mesma.

Os dados (contas, notas, chamados, parceiros) são os mesmos nas duas versões. Nas páginas, o trecho entre
`<!--se:taxbraerp-->` e `<!--/se-->` só aparece na versão taxbraERP, e o entre `<!--se:blend-->` e `<!--/se-->`, só na
Blend (ver `api/src/marca.js`).

**Termo de uso:** cada versão tem o seu, e o cadastro grava o termo do domínio usado. Na taxbraERP, `/termo-de-uso.html` entrega `api/public/termo-de-uso-taxbraerp.html`
(cita a taxbraERP e os parceiros, versão `taxbraERP 1.0`); na Blend, esse arquivo não abre. A versão aceita fica gravada
na conta, e o painel de usuários mostra qual termo cada pessoa assinou: `blendit` ou `taxbraerp` (também no CSV e no
filtro). Os trechos entre colchetes `[ ]` do termo taxbraERP (razão social, CNPJ, endereço, DPO, contato, foro) precisam
ser preenchidos antes de publicar; ao mudar o texto, aumente a versão no arquivo e em `TERMO_VERSOES` (`api/src/auth.js`).
O logo Oracle em `api/public/marcas/oracle.svg` é um marcador em texto: troque pelo arquivo oficial (mesmo nome).

**Empresas parceiras:** o administrador cadastra nome, logo (PNG, JPG, WEBP, GIF ou SVG, até 1 MB) e ativo/inativo
na aba **Parceiros**, nas duas versões. Não há exclusão: para tirar uma do ar, deixe-a inativa.

## Atualizações não apagam dados (backup e restauração)

Atualizar a aplicação nunca apaga contas, notas, chamados, anexos nem o aceite do termo de uso:

* **Scripts do banco só acrescentam.** Os arquivos de `api/db` rodam a cada atualização e a cada início, e só podem
  criar tabelas, colunas e índices. Se algum tiver `DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, `DELETE`, `UPDATE` que
  reescreva dados, troca de tipo ou `RENAME`, a aplicação recusa rodá-lo (nada é tocado) e os testes falham
  (`api/test/protecao-dados.test.js`). As regras para quem mexer no projeto estão no `CLAUDE.md`.
* **Backup antes de cada atualização.** O `npm run atualizar` copia o banco inteiro para `.backups/banco-<data>.jsonl.gz`
  antes de preparar as tabelas, e guarda os 10 backups mais novos (`BACKUP_MANTER` muda a quantidade e `BACKUP_DIR`, a
  pasta). Se o backup falhar, o banco não é atualizado. A pasta `.backups/` fica fora do Git (tem dados pessoais).
* **Backup a qualquer hora:** `npm run backup`. Para ver os existentes: `npm run backup -- listar`.
* **Restaurar:** `npm run restaurar -- .backups/banco-AAAAMMDD-HHMMSS.jsonl.gz`. A restauração só acrescenta: o que
  sumiu volta, e o que ainda existe fica como está (nada é apagado nem sobrescrito). Observação: ela também traz de volta
  notas que o usuário tenha apagado depois daquele backup.

A exclusão de dados que o próprio usuário escolhe ("Apagar meus dados") continua funcionando normalmente.

## Publicar no Replit

O repositório já vem configurado para o Replit (`.replit` e a pasta `replit/`). No Replit não há
Docker, então os scripts baixam o Java 25, o Maven e o Go, compilam as três ferramentas oficiais e
rodam tudo numa única máquina, com a API/web na porta 5000 (a que o Preview do Replit usa).
O PHP do DANFE de NF-e vem dos pacotes nix `php83` e `php83Packages.composer` declarados no `.replit`, e o
`replit/construir.sh` instala a sped-da com o Composer (pasta `api/danfe/vendor`, fora do Git).

1. No Replit: **Create App → Import from GitHub** → escolha `CalculadoraRTC`.
2. Abra a ferramenta **Database** e crie o banco **PostgreSQL** (o Replit cria a variável `DATABASE_URL`).
   Para preparar as tabelas à parte, rode `npm run db:migrar` no Shell. Se quiser que a aplicação
   não mexa no banco ao iniciar, crie o Secret `MIGRAR_AO_INICIAR=false` (por padrão ela confere as tabelas, sem apagar nada).
3. Em **Secrets**, configure o envio de email (código de confirmação do cadastro e link de nova senha).
   * **Gmail, sem domínio próprio:** ative a verificação em duas etapas na conta Google, crie uma senha
     de app em <https://myaccount.google.com/apppasswords> e crie os Secrets `SMTP_HOST=smtp.gmail.com`,
     `SMTP_PORT=465`, `SMTP_USER=seu-email@gmail.com`, `SMTP_PASS=` (a senha de app de 16 letras; os
     espaços podem ficar) e `EMAIL_REMETENTE=Blend IT <seu-email@gmail.com>`. Limite do Gmail: cerca de
     500 emails por dia.
   * **Resend, com domínio próprio verificado** (o recomendado; os dois domínios no mesmo Resend):
     `RESEND_API_KEY` (chave do [Resend](https://resend.com)), `EMAIL_REMETENTE` (ex.: `Blend IT <nao-responda@blendit.com>`)
     e `EMAIL_REMETENTE_TAXBRAERP` (ex.: `taxbraERP <nao-responda@taxbraerp.com.br>`). Apague os Secrets `SMTP_*`:
     se existirem, o SMTP tem prioridade.
   * Os links dos emails usam o endereço acessado (ou `URL_PUBLICA`, ver "Duas versões de exibição").
4. Clique em **Run** para testar. A primeira vez demora (compila as calculadoras).
   Depois, no **Shell**, rode `bash replit/testar.sh` para simular as notas de exemplo e gerar um DANFSe.
5. **Deploy → Reserved VM** (mínimo 2 GB de RAM; as duas calculadoras Java ficam sempre ligadas).
   O build e o comando de execução já estão no `.replit`.

**Atualizar o Replit depois de um merge no GitHub:** no Shell, rode `npm run atualizar` (mesmo formato do LicitaOK).
Em ordem, ele:

1. faz um backup do banco em `.backups/` (se o backup falhar, para aqui e nada muda; `PULAR_BACKUP=1 npm run atualizar` força seguir);
2. baixa as novidades do GitHub (`git fetch`);
3. deixa o código igual à `main` do GitHub (`git reset --hard`). O que existia só aqui (commits "Published your App",
   o `.replit` reescrito pelo Replit, arquivos alterados à mão) não se perde: fica no branch `antes-atualizar-<data>`
   e um arquivo pode ser recuperado com `git checkout antes-atualizar-<data> -- <arquivo>`;
4. reinstala as dependências da API e recompila só o que mudou (`replit/construir.sh`);
5. prepara o banco (`npm run db:migrar`, que só acrescenta tabelas e colunas).

Se um passo falhar, os seguintes não rodam. Depois, pare e clique em **Run** de novo; se a app estiver publicada, clique em **Redeploy**.

**Primeira atualização com o DANFE (PHP):** o `.replit` passa a pedir o PHP, mas o Shell que já estava aberto
ainda não o enxerga. Por isso o `npm run atualizar` avisa que o PHP será instalado no próximo Run. Basta parar e
clicar em **Run**: o Replit instala o PHP, o `replit/iniciar.sh` percebe que falta a sped-da e a instala antes de
subir a aplicação. No painel de status, **DANFE (NFePHP)** fica verde quando está tudo pronto
(ou confira em `/api/saude`, campo `danfe`). No deploy, o **Redeploy** já faz tudo isso no build.

Versões oficiais usadas: `replit/versoes.env`. Para atualizar, troque o commit ali (por pull request), faça o merge e rode `npm run atualizar`.
O agente `atualizador/` depende de Docker e não roda no Replit.

## Licença

Este simulador usa os projetos da Receita Federal sob as licenças publicadas nos respectivos repositórios.
