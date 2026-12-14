# ARES GYM no Supabase — passo a passo

Guia para colocar o ARES GYM no Supabase (migração do Firebase, começando do
zero, sem migrar dados). Faça na ordem: **1 → 7**. No fim tem uma lista de
testes por papel e uma parte de “deu errado, e agora?”.

Arquivos envolvidos:

| Arquivo | Para que serve |
|---|---|
| `supabase/schema.sql` | Cria as tabelas e as regras de segurança (RLS) no banco |
| `supabase/functions/create-user/index.ts` | Função no servidor que cria professor, aluno e aluno solo |
| `supabase-config.js` | Onde você cola a URL do projeto e a chave pública |

> ⚠️ **Regra de ouro:** a chave **`service_role`** (ou “secret key”) é a chave
> mestra do banco. Ela **nunca** vai para o chat, para o GitHub nem para
> nenhum arquivo do app. Você nem precisa copiar essa chave em nenhum passo
> deste guia — a Edge Function recebe ela automaticamente dentro do Supabase.
> A única chave que vai para o app é a pública (**anon / publishable**), e
> isso é seguro porque quem protege os dados são as regras do banco (RLS).

---

## 1. Criar o projeto no Supabase

1. Entre em [supabase.com](https://supabase.com) e crie sua conta (pode ser
   com o GitHub).
2. Clique em **New project**.
3. Preencha:
   - **Name:** `ares-gym` (ou o nome que preferir)
   - **Database password:** crie uma senha forte e **guarde num gerenciador
     de senhas**. Ela é a senha do banco de dados, não é a sua senha de login
     do app. Não cole essa senha em chat nem em arquivo do projeto.
   - **Region:** **South America (São Paulo)** — o código dela é `sa-east-1`.
     É a mais perto do Brasil, então o app responde mais rápido.
   - **Plan:** Free serve para começar.
4. Clique em **Create new project** e espere alguns minutos até o projeto
   ficar pronto (a tela de “setting up” some sozinha).

## 2. Criar as tabelas (rodar o `schema.sql`)

1. No menu lateral do projeto, abra **SQL Editor**.
2. Clique em **New query**.
3. Abra o arquivo `supabase/schema.sql` deste repositório, copie **o arquivo
   inteiro** e cole na tela do SQL Editor.
4. Clique em **Run** (ou Ctrl+Enter).
5. Deve aparecer **Success. No rows returned** — isso é o normal, não é erro.

Pode rodar o mesmo arquivo de novo se precisar (por exemplo, depois de uma
atualização do schema): ele foi feito para não apagar dados nem duplicar
tabelas. Só não rode pedaços soltos dele sem saber o que são.

O que ele cria, em resumo: perfis (`profiles`) com os papéis **admin,
professor, aluno e solo**, treinos, dietas, sessões, atividades, mensagens,
convites de 30 dias e a configuração `solo_signup` (cadastro solo aberto,
que fica **desligado**: o app é pago e o acesso é liberado pelo administrador
após contato). Todas as tabelas têm RLS ligada: aluno só vê o dele,
professor só vê os alunos dele, e assim por diante.

## 3. Ajustar o login (Authentication)

### 3.1 Desligar a confirmação de e-mail

No ARES GYM, aluno entra com **usuário + senha**; por baixo dos panos o app
transforma isso num e-mail falso tipo `usuario@aresgym.app`. Esse e-mail não
existe de verdade, então **não pode** ter confirmação por e-mail:

1. Menu lateral: **Authentication**.
2. Abra **Providers** (em algumas versões: **Sign In / Providers**) e clique
   em **Email**.
3. Deixe o provedor de e-mail **ligado** (Enable Email provider), mas
   **desligue** a opção **Confirm email**.
4. Salve (**Save**).

Se esquecer esse passo, o cadastro até “funciona”, mas ninguém consegue
entrar (erro de e-mail não confirmado).

### 3.2 Endereços do app (Site URL e Redirect URLs)

Isso é o que permite o link de “esqueci minha senha” (para quem tem e-mail
real) voltar para o app:

1. **Authentication → URL Configuration**.
2. **Site URL:** cole o endereço do app publicado:

   ```text
   https://felix0027.github.io/ares-gym/
   ```

3. Em **Redirect URLs**, clique em **Add URL** e adicione:

   ```text
   https://felix0027.github.io/ares-gym/**
   ```

4. Se você testar o app no seu computador, adicione também o endereço local
   que você usa. Exemplo (ajuste a porta para a do seu servidor local, tipo
   Live Server):

   ```text
   http://localhost:5500/**
   ```

5. Salve.

## 4. Pegar a URL e a chave pública e preencher o `supabase-config.js`

1. No projeto, abra **Project Settings** (engrenagem) → **API**
   (em versões mais novas do painel: **API Keys**).
2. Você vai ver:
   - **Project URL** — algo como `https://abcdefgh.supabase.co`
   - **anon / publishable key** — a chave **pública**
   - **service_role / secret key** — a chave mestra. **Não copie essa.**
3. Abra o arquivo `supabase-config.js` na raiz do projeto e troque os
   placeholders:

   ```js
   export const supabaseConfig = {
     url: 'COLE_AQUI_A_URL_DO_PROJETO',        // <- Project URL
     anonKey: 'COLE_AQUI_A_CHAVE_PUBLICA'      // <- chave anon / publishable
   };
   ```

   Ou seja: onde está `COLE_AQUI_A_URL_DO_PROJETO`, cole a Project URL; onde
   está `COLE_AQUI_A_CHAVE_PUBLICA`, cole a chave anon/publishable. Mantenha
   as aspas.
4. Salve o arquivo. Essa chave pública pode ir para o GitHub sem problema —
   de novo: quem protege os dados é a RLS do passo 2. A que **não** pode
   vazar é a `service_role`.

## 5. Publicar a Edge Function `create-user`

Quando o admin cria um professor ou um aluno solo, ou o professor cria um
aluno com senha provisória, quem cria a conta de verdade é essa função
rodando no servidor do Supabase. Sem ela, essas telas dão erro.

> **Atualização (aluno solo pelo admin):** se a função já estava publicada
> antes desta mudança, é preciso **republicar** o `index.ts` atualizado
> (mesmo passo abaixo: colar o conteúdo novo na função `create-user` e
> Deploy). Sem republicar, criar aluno solo pelo painel admin dá erro de
> papel inválido. Professor criando aluno e admin criando professor
> continuam funcionando com a versão antiga.

### Jeito fácil: pelo painel (Dashboard)

1. Menu lateral: **Edge Functions**.
2. Clique em **Deploy a new function** (em algumas versões: **Create a new
   function** / **Via Editor**).
3. Nome da função: **`create-user`** — exatamente assim, com hífen.
4. Apague o código de exemplo e cole o conteúdo inteiro de
   `supabase/functions/create-user/index.ts`.
5. Clique em **Deploy function** e espere confirmar.

Não precisa cadastrar nenhuma variável/chave para a função: o Supabase já
entrega `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY`
para ela automaticamente, só lá dentro. Não desligue a verificação de JWT da
função se o painel mostrar essa opção — ela deve ficar ligada.

### Jeito alternativo: pela linha de comando (CLI)

Se um dia você usar a CLI do Supabase, o deploy é:

```bash
supabase login
supabase link --project-ref COLE_AQUI_O_REF_DO_PROJETO
supabase functions deploy create-user
```

O “ref” do projeto é aquela parte da Project URL antes de `.supabase.co`
(ex.: em `https://abcdefgh.supabase.co`, o ref é `abcdefgh`). A CLI procura
a função em `supabase/functions/create-user/index.ts`, que já está no lugar
certo neste repositório.

## 6. Criar o primeiro admin

Com o app já apontando para o Supabase (passo 4 feito) e publicado:

1. Abra o app: <https://felix0027.github.io/ares-gym/>
2. Como ainda não existe nenhum admin, o app mostra a tela de **Primeiro
   acesso**. Crie sua conta de admin ali (nome, usuário/e-mail e uma senha
   forte — guarde essa senha).
3. Entre com essa conta e confira que você caiu na área do admin.

Depois que o primeiro admin existe, essa tela some e o banco **bloqueia** a
criação de outro admin pelo cadastro — é proposital, para ninguém virar
admin sozinho depois.

### Alternativa pelo SQL (só se a tela de primeiro acesso não funcionar)

1. **Authentication → Users → Add user**: crie o usuário com e-mail e senha
   e marque a opção de confirmar automaticamente (Auto Confirm User).
2. Copie o **UUID** desse usuário na lista.
3. **SQL Editor → New query**, ajuste os valores abaixo e rode:

   ```sql
   insert into public.profiles (id, name, email, username, role, professor_id, active)
   values (
     'COLE_AQUI_O_UUID_DO_USUARIO',
     'COLE_AQUI_O_NOME',
     'COLE_AQUI_O_EMAIL',
     'COLE_AQUI_O_USUARIO',
     'admin',
     null,
     true
   );
   ```

   Se o login for só por usuário (sem e-mail real), o e-mail aqui é o falso:
   `COLE_AQUI_O_USUARIO@aresgym.app` — o mesmo que você usou ao criar o
   usuário no passo 1 desta alternativa.

### Aluno solo: sem cadastro aberto

O ARES GYM é um app pago: interessados entram em contato (WhatsApp/Instagram
na página de apresentação) para verificar valores, e o **administrador cria
a conta** — de professor ou de aluno solo (quem treina por conta própria,
sem personal) — depois de liberar o acesso. Não há cadastro aberto e não
há interruptor de “cadastro livre” no app.

A configuração `solo_signup` no banco fica **desligada** (`false`). Não
ligue: ela só existe por compatibilidade com o schema. Para garantir que
está desligada, no SQL Editor:

```sql
update public.app_config set solo_signup = false where id = 1;
```

Quem já tem conta solo continua entrando normalmente; o que não existe é
cadastro novo por conta própria.

## 7. Testar por papel

Faça esses testes antes de chamar aluno de verdade. Use uma janela anônima
do navegador para testar “outra pessoa” sem sair da sua conta.

- [ ] **Admin:** entra, cria um professor (nome, usuário/e-mail, senha
      provisória).
- [ ] **Professor:** entra com a senha provisória, cria um aluno com senha
      provisória, monta o treino e a dieta dele.
- [ ] **Aluno (criado pelo professor):** entra só com **usuário + senha**,
      vê o treino/dieta, registra um treino e manda uma mensagem.
- [ ] **Professor de novo:** vê o registro e a mensagem do aluno; responde.
      Com os dois abertos ao mesmo tempo, a mensagem/treino atualiza sem
      precisar recarregar a página (Realtime).
- [ ] **Convite:** professor gera o link de convite (`?convite=CODE`), abre
      numa janela anônima **antes de logar**, se cadastra como aluno novo e
      já cai ligado àquele professor. O convite vale **30 dias**; convite
      vencido ou desativado tem que ser recusado.
- [ ] **Desativar aluno:** professor desativa um aluno de teste
      (`active = false`); esse aluno não consegue mais usar o app. Reative e
      confira que volta.
- [ ] **Solo:** como admin, em **Alunos → + Novo aluno solo**, crie um solo
      de teste (exige a Edge Function republicada, passo 5). Entre como ele
      numa janela anônima e monte o próprio treino/dieta. Confira também
      que não existe opção de cadastro aberto na landing/login e que o
      painel admin separa **Com personal** e **Solo**.
- [ ] **Um não vê o outro:** com dois alunos de teste, confira que nenhum
      dos dois vê treino, dieta ou mensagens do outro.
- [ ] **Esqueci minha senha:** funciona para quem cadastrou **e-mail real**
      (admin/professor/solo com e-mail de verdade) e o link volta para o
      app. Aluno que só tem usuário (`@aresgym.app`) **não recebe** e-mail de
      recuperação — esse e-mail é falso. Se um aluno esquecer a senha, hoje
      não há recuperação automática para ele; anote isso como limitação
      conhecida ao apresentar o app.

## 8. Mensalidade (Fase 2 — rodar o `billing.sql`)

A mensalidade é controlada dentro do app, com pagamento manual fora dele
(Pix/combinado): **professor paga ao admin, aluno com personal paga ao
professor e aluno solo paga ao admin**. Para ativar, falta criar a tabela:

1. No Dashboard do Supabase, abra **SQL Editor** e crie uma **New query**
   na área **PRIVATE** (não a de Logs — aquela é só para registros do
   sistema e não cria tabelas).
2. Baixe o arquivo `supabase/billing.sql` do repositório, abra no bloco de
   notas (sem tradução automática do navegador), copie tudo, cole na
   query e clique em **Run**. O resultado esperado é
   **Success. No rows returned**.
3. Volte ao app e abra **Financeiro** (admin e professor têm essa aba).
   Para cada pessoa, toque em **Configurar mensalidade**, informe valor,
   dia do vencimento e tolerância (padrão: 5 dias) e salve.
4. Quando receber o pagamento, toque em **Marcar como pago** — o próximo
   vencimento avança um mês e o acesso de quem estava pausado volta.

Regras que valem saber:

- Conta **sem mensalidade configurada** não é cobrada nem bloqueada.
- Vencendo em até 5 dias ou atrasado dentro da tolerância, a pessoa vê um
  aviso no app. Passou da tolerância, o acesso pausa até marcar como pago
  (os dados são mantidos).
- O admin nunca é bloqueado. Professor bloqueado também não entra — então
  confira o Financeiro antes de vencer.
- O arquivo é idempotente: rodar de novo não apaga mensalidades já
  configuradas.


## 9. Dieta completa e fotos de progresso (Fase 3 — rodar o `photos.sql`)

A Fase 3 adiciona macros por refeição e metas diárias na dieta, fotos de
progresso privadas e imagem de evolução para compartilhar. Para ativar as
fotos (e guardar as metas de macros), falta um SQL:

1. No Dashboard do Supabase, abra **SQL Editor** e crie uma **New query**
   na área **PRIVATE** (não a de Logs).
2. Baixe o arquivo `supabase/photos.sql` do repositório, abra no bloco de
   notas (sem tradução automática do navegador), copie tudo, cole na
   query e clique em **Run**. O resultado esperado é
   **Success. No rows returned**.
3. Volte ao app, abra **Evolução** e confira o cartão **Fotos de
   progresso**: o aluno/solo envia a foto (reduzida no aparelho antes do
   envio), com data e peso opcional, e pode comparar duas lado a lado.
   O professor do aluno e o administrador veem as fotos na Evolução dele.

Privacidade das fotos:

- O bucket `progress-photos` é **privado**: foto não abre por link
  público. O app mostra as imagens com **URL assinada temporária**
  (expira em 1 hora).
- Só o dono envia e exclui as próprias fotos. Professor do aluno e
  admin só leem. Ninguém mais tem acesso.
- Sem rodar este SQL, o cartão de fotos mostra o aviso de ativação e o
  resto do app funciona normalmente. As metas de macros da dieta só são
  guardadas depois deste SQL (os macros de cada refeição já funcionam).
- O arquivo é idempotente: rodar de novo não apaga fotos nem dietas.


## 10. Reforços de segurança (rodar o `security.sql` + republicar a função)

A auditoria de segurança de 14 dez 2026 gerou correções no código
(escape de IDs/XSS, cabeçalhos na Cloudflare, versões fixadas, senha
mínima de 8, convite de uso único). Para ativar a parte do banco:

1. No Dashboard do Supabase, abra **SQL Editor** e crie uma **New query**
   na área **PRIVATE** (não a de Logs).
2. Baixe o arquivo `supabase/security.sql` do repositório, abra no bloco
   de notas (sem tradução automática), copie tudo, cole e clique em
   **Run**. Esperado: **Success. No rows returned**. O arquivo é
   idempotente e não apaga dados.
3. Republique a Edge Function `create-user` (passo 5), porque a senha
   provisória mínima subiu para 8 caracteres nela também. Contas já
   existentes não são afetadas.
4. No Dashboard, confira em **Authentication → Rate Limits** os limites
   de cadastro/login/recuperação e, se o plano permitir, a política de
   senha (mínimo 8) e proteção contra senhas vazadas.

O que muda com isso:

- Link de convite vira **uso único** e os novos valem **7 dias**. Depois
  que um aluno se cadastra, o mesmo link não serve para outra pessoa.
  Sem rodar o SQL, o convite continua reutilizável até expirar.
- A tabela de mensalidade ganha grants explícitos (anon/public sem
  acesso; a RLS continua mandando).
- O site passa a enviar cabeçalhos de segurança pela Cloudflare
  (arquivo `_headers`). A CSP entra em modo **Report-Only** primeiro:
  depois de conferir no console do navegador que não há violações
  legítimas, troque `Content-Security-Policy-Report-Only` por
  `Content-Security-Policy` no `_headers` para ativar.

Próximo passo documentado (não implementado nesta rodada): o bloqueio
por mensalidade hoje é só na tela do app. Fechar isso no banco
(enforcement nas policies) exige testar papel por papel para não
bloquear admin/professor/pagante indevidamente.


---

## Deu errado, e agora? (troubleshooting)

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| App não conecta / erro de rede logo ao abrir | `supabase-config.js` ainda com `COLE_AQUI...` ou URL/chave trocadas | Refaça o passo 4 conferindo Project URL e chave **anon/publishable** |
| `Invalid API key` | Chave errada ou de outro projeto | Copie de novo em Project Settings → API, do projeto certo |
| Cadastro “funciona”, mas login diz e-mail não confirmado | **Confirm email** ficou ligado, ou usuário criado antes de desligar | Desligue (passo 3.1). Usuário já criado assim: apague em Authentication → Users e cadastre de novo, ou confirme manualmente na lista de usuários |
| Tela de primeiro acesso não aparece | Já existe um admin no banco | Entre com o admin existente. Se perdeu a senha dele e ele tem e-mail real, use “esqueci minha senha”; senão, veja a alternativa por SQL do passo 6 com outro usuário |
| Criar professor/aluno/solo dá erro 404 ou “function not found” | Edge Function não publicada ou com nome diferente | Publique com o nome exato `create-user` (passo 5) |
| Criar professor/aluno/solo dá 401/403 | Sessão expirada, ou quem está logado não é admin/professor ativo | Saia e entre de novo com admin/professor; confira se a conta não está desativada |
| Criar usuário dá 409 / “já cadastrado” | E-mail ou usuário já existe | Use outro usuário/e-mail; confira em Authentication → Users se não sobrou um usuário de teste |
| Convite recusado | Código errado, convite desativado, vencido (7 dias) ou já utilizado (uso único), ou professor desativado | Gere um convite novo pelo professor e use o link completo, sem cortar o `?convite=...` |
| Criar aluno solo dá erro de papel inválido | Edge Function `create-user` ainda na versão antiga | Republique o `index.ts` atualizado (passo 5) e tente de novo |
| `new row violates row-level security policy` | A regra do banco barrou a gravação: papel errado, convite inválido, solo desligado ou tentando gravar no nome de outro | Confira o papel de quem está logado e o caso (convite/solo). Não “resolva” desligando a RLS — ela é a proteção dos dados |
| Link de redefinir senha abre página errada / erro de redirect | Site URL / Redirect URLs não configuradas | Refaça o passo 3.2, incluindo o `/**` no fim da Redirect URL |
| Mensagem/treino não atualiza sozinho na outra tela | Realtime não pegou a tabela | Rode o `schema.sql` de novo (passo 2) — ele adiciona `plans`, `diets` e `messages` à publicação do Realtime sem apagar nada |
| App parou de funcionar depois de dias sem uso | Projeto gratuito do Supabase **pausa** após um tempo sem atividade | Entre no Dashboard do Supabase e clique para restaurar/reativar o projeto (Restore/Unpause). Os dados continuam lá |
| Vazou a chave `service_role` em algum lugar | — | Troque/reset as chaves em Project Settings → API **na hora** e atualize o `supabase-config.js` se a chave pública mudar. Quem tem a `service_role` tem o banco inteiro |

## Resumo de segurança (para não esquecer)

- **Senha do banco** (passo 1) e **senha do admin** (passo 6): só no seu
  gerenciador de senhas.
- **`service_role` / secret key:** nunca em chat, GitHub, print ou arquivo do
  app. Você não precisa dela para nada neste guia.
- **Chave anon/publishable:** pode ficar no `supabase-config.js` e no GitHub;
  a RLS é quem protege os dados.
- **RLS sempre ligada.** Se algo der erro de permissão, o problema é o papel
  ou o fluxo — não desligue a proteção para “fazer funcionar”.
