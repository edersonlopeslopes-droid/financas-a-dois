# Finanças a Dois

Controle financeiro mensal compartilhado para duas pessoas: salário, vale, contas avulsas, recorrentes e parceladas, saldo dia a dia e projeção dos próximos meses. Tudo em português, com valores em R$ e datas em DD/MM/AAAA, pensado primeiro para o celular.

- **Interface:** site estático publicado no **GitHub Pages**.
- **Banco de dados e login:** **Supabase** (plano gratuito), com acesso restrito aos membros do espaço e sincronização em tempo real.
- **Sem servidor próprio** e sem nenhuma chave secreta no código.

> **Use contas pessoais.** Crie o projeto Supabase e o repositório GitHub com **suas contas pessoais** (e-mail pessoal). O sistema não depende de nenhuma outra conta ou serviço.

---

## O que o sistema faz

**Salário e vale**
- Salário do mês informado vira a previsão dos meses seguintes até vocês informarem um novo. Dá para ajustar só um mês.
- Vale com valor e data, repetindo todo mês ou só uma vez, com ajuste de valor ou data em um mês específico.
- Vale como **adiantamento** (entra o vale na data dele e o restante do salário no pagamento; a receita do mês continua sendo o salário integral) ou como **receita adicional** (soma ao salário).
- Data do pagamento calculada no **5º dia útil**, com ajuste manual por mês. Em *Ajustes* aparecem os dias considerados úteis, a lista de feriados e o 5º dia útil dos próximos meses.
- Cada entrada começa como **prevista**; ao confirmar, vocês informam o valor e a data em que o dinheiro entrou.
- Várias **fontes de renda** (por exemplo, o salário de cada pessoa), cada uma com seu salário, vale e dia de pagamento.

**Contas**
- Nome, valor, vencimento (**dia 20**, **5º dia útil** ou **outra data**) e situação (**a pagar**, **paga** ou **atrasada** — esta última é automática quando a data passa sem pagamento).
- Contas **avulsas**, **recorrentes** e **parceladas**. No parcelamento vocês informam o valor da parcela, o total, a parcela atual e o vencimento dela; o sistema gera as restantes (ex.: "3 de 10") e mostra quando termina.
- Ao editar uma conta recorrente ou parcelada: **só no mês selecionado** ou **deste mês em diante**. Meses anteriores e pagamentos registrados não mudam.

**Painel e projeções**
- Abre no mês atual, com navegação para meses anteriores e futuros.
- Quanto **sobra ou falta** no fim do mês, receitas previstas e recebidas, despesas previstas e pagas, saldo atualizado, saldo projetado e saldo inicial (opcional; se não for informado, vem do fim do mês anterior).
- **Agenda do mês**: para cada data, o que entra, o que vence e o saldo previsto depois desses movimentos, com destaque para o 5º dia útil e o dia 20 e aviso quando o saldo fica negativo antes de uma entrada.
- **Projeção de 12 meses** com receitas, despesas, saldo previsto e parcelamentos que terminam. Tudo é recalculado na hora quando um valor ou data muda.

---

## Estrutura do projeto

```
index.html               página única do sistema
css/styles.css           visual (responsivo, tema claro/escuro automático)
js/app.js                telas e formulários
js/finance.js            cálculos (receitas, contas, saldos, projeções)
js/dates.js              datas, feriados e dias úteis
js/store.js              acesso ao Supabase (e modo demonstração)
js/config.example.js     modelo de configuração para testar localmente
supabase/schema.sql      tabelas, regras de acesso, convites e tempo real
tests/finance.test.mjs   testes dos cálculos
.github/workflows/deploy.yml   publicação automática no GitHub Pages
```

---

## Passo a passo

### 1. Criar o banco no Supabase

1. Acesse [supabase.com](https://supabase.com), crie uma conta pessoal e clique em **New project**. Escolha um nome, uma senha para o banco (guarde-a, mas ela **não** vai no sistema) e a região **South America (São Paulo)**.
2. Quando o projeto estiver pronto, abra **SQL Editor → New query**, cole todo o conteúdo de `supabase/schema.sql` e clique em **Run**. Deve aparecer "Success". O arquivo pode ser executado de novo sem apagar dados.
3. Em **Authentication → Sign In / Providers → Email**, confirme que o login por e-mail está ativo e que **Confirm email** está **ligado**. Isso impede que alguém aceite um convite usando um e-mail que não é seu.
4. Pegue os dados de conexão em **Project Settings → API Keys** (ou **Project Settings → API**, dependendo da versão do painel):
   - **Project URL** — algo como `https://abcdefgh.supabase.co`
   - **Publishable key** (`sb_publishable_...`) ou, no painel antigo, a chave **anon public**.

   ⚠️ **Nunca** use a chave **secret** / **service_role**. Ela dá acesso total ao banco e não pode ir para o site. A publicação automática bloqueia essa chave se ela for usada por engano.

> A chave pública fica visível no site publicado, e isso é esperado: ela só permite o que as regras de acesso (Row Level Security) do `schema.sql` deixam. Sem login, ninguém lê nada; logado, cada pessoa só vê os espaços dos quais é membro.

### 2. Publicar no GitHub Pages

1. Crie um repositório na sua conta pessoal do GitHub (pode ser **privado** se seu plano permitir Pages em repositórios privados; em contas gratuitas, use **público** — o código não contém dados nem chaves).
2. Envie os arquivos deste projeto para a branch `main` (pelo site, em **Add file → Upload files**, ou pelo Git).
3. Em **Settings → Secrets and variables → Actions → New repository secret**, crie dois segredos:
   - `SUPABASE_URL` = a Project URL
   - `SUPABASE_ANON_KEY` = a Publishable key (ou anon public)
4. Em **Settings → Pages**, em **Build and deployment → Source**, escolha **GitHub Actions**.
5. Abra a aba **Actions**, selecione **Publicar no GitHub Pages** e clique em **Run workflow** (ele também roda sozinho a cada envio para `main`). Ao terminar, o endereço aparece no resumo, no formato `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/`.

O arquivo `js/config.js` com as chaves é criado só durante a publicação, a partir dos segredos. Ele está no `.gitignore` e nunca fica no repositório.

### 3. Ligar o endereço do site ao login

No Supabase, em **Authentication → URL Configuration**:
- **Site URL:** `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/`
- **Redirect URLs:** adicione o mesmo endereço (e `http://localhost:8080/` se for testar no computador).

Sem isso, os links de confirmação de e-mail e de nova senha abrem no endereço errado.

### 4. Criar sua conta e o espaço

1. Abra o link do site, toque em **Criar conta**, informe e-mail e senha.
2. Confirme pelo link que chega no e-mail e entre.
3. Toque em **Criar espaço financeiro**.
4. Registre o **salário**, o **vale** e as **contas**.

### 5. Convidar a segunda pessoa

1. Em **Ajustes → Pessoas com acesso**, informe o e-mail da outra pessoa e toque em **Convidar**.
2. Copie a mensagem pronta e envie por WhatsApp ou e-mail.
3. A pessoa abre o mesmo link, toca em **Criar conta** com **exatamente esse e-mail**, confirma o e-mail e entra. Ela cai direto no espaço compartilhado.
   - Se ela já tinha criado a conta antes do convite, basta sair e entrar de novo (ou tocar em **Verificar convites**).

Cada pessoa tem seu próprio login; as duas veem e editam os mesmos dados, em qualquer aparelho.

### 6. Testar o acesso e a sincronização

1. **Sincronização:** abra o sistema no celular de uma pessoa e no computador da outra. Marque uma conta como paga em um deles: em 1 ou 2 segundos ela aparece paga no outro, e o indicador no topo mostra **Sincronizado**.
2. **Restrição de acesso:** crie uma terceira conta com outro e-mail (não convidado). Ela verá só a tela para criar um espaço novo, sem nenhum dado de vocês.
3. **Sem login:** abra o site em uma janela anônima. Só aparece a tela de entrar.
4. **Cálculo do vale:** com salário de R$ 3.000 e vale de R$ 1.000 como adiantamento, a agenda deve mostrar +R$ 1.000,00 na data do vale e +R$ 2.000,00 no 5º dia útil, com receitas do mês de R$ 3.000,00.

---

## Testar no computador (opcional)

```bash
cp js/config.example.js js/config.js   # preencha com a URL e a chave pública
python3 -m http.server 8080            # abra http://localhost:8080
npm test                               # roda os testes dos cálculos (Node 18+)
```

Sem o `js/config.js`, o sistema abre em **modo demonstração**: funciona igual, mas os dados ficam só naquele navegador e não há login nem convites.

## Instalar no celular

No celular, abra o link e use **Adicionar à tela de início** (Safari: botão Compartilhar; Chrome: menu ⋮). O sistema abre como um aplicativo.

---

## Regras de cálculo

- **Dias úteis:** segunda a sábado, exceto domingos e feriados. Para o pagamento do salário, a orientação trabalhista conta o sábado como dia útil; se no seu caso o pagamento considera só segunda a sexta, desmarque **Contar sábado como dia útil** em *Ajustes*.
- **Feriados considerados:** os nacionais (1/1, Sexta-feira Santa, 21/4, 1/5, 7/9, 12/10, 2/11, 15/11, 20/11 e 25/12), Carnaval e Corpus Christi se vocês marcarem, e os feriados estaduais ou municipais que cadastrarem (uma vez ou todo ano).
- **Dia do mês inexistente** (ex.: vencimento dia 31 em fevereiro) cai no último dia do mês.
- **Saldo do dia:** no mesmo dia, as entradas contam antes dos vencimentos.
- **Conta paga** usa o valor e a data efetivos do pagamento; **entrada confirmada** usa o valor e a data em que o dinheiro entrou.
- **Saldo inicial:** se informado, vale para o mês; se não, usa o saldo projetado no fim do mês anterior (pode ser desligado em *Ajustes*).

## Bom saber

- **Plano gratuito do Supabase:** projetos sem uso por um tempo podem ser pausados; basta reativar no painel. O envio de e-mails do serviço padrão tem limite baixo por hora — se um e-mail de confirmação não chegar, aguarde alguns minutos ou configure um SMTP próprio em **Authentication → Emails**.
- **Backup:** em **Database → Backups** (planos pagos) ou exportando as tabelas pelo **Table Editor** (CSV).
- **Segurança:** todas as tabelas usam Row Level Security; convites só são aceitos por quem tem o e-mail confirmado; a chave pública não permite acesso sem login. edersonlopeslopes-droid's Project. Senha Duduteamo100315.

