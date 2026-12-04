-- =====================================================================
-- Controle Financeiro a Dois — estrutura do banco (Supabase / PostgreSQL)
-- Cole este arquivo inteiro no SQL Editor do Supabase e clique em "Run".
-- Pode ser executado de novo sem perder dados (usa IF NOT EXISTS / OR REPLACE).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Espaços financeiros, membros e convites
-- ---------------------------------------------------------------------
create table if not exists public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default 'Nossas finanças',
  settings    jsonb not null default '{"saturday_business": true, "carnaval": false, "corpus_christi": false, "carry_balance": true}'::jsonb,
  revision    bigint not null default 0,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  email        text,
  role         text not null default 'member' check (role in ('owner', 'member')),
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.invites (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email        text not null check (email = lower(email)),
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  accepted_at  timestamptz,
  accepted_by  uuid references auth.users(id) on delete set null,
  unique (workspace_id, email)
);

-- ---------------------------------------------------------------------
-- Receitas: fontes (ex.: salário de cada pessoa), previsões e meses
-- ---------------------------------------------------------------------
create table if not exists public.income_sources (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name         text not null default 'Salário',
  payday_rule  text not null default '5du' check (payday_rule in ('5du', 'dia')),
  payday_day   int check (payday_day between 1 and 31),
  active       boolean not null default true,
  position     int not null default 0,
  created_at   timestamptz not null default now(),
  unique (id, workspace_id)
);

-- Salário previsto a partir de um mês (vale até existir um novo).
create table if not exists public.salary_bases (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  source_id    uuid not null,
  start_month  text not null check (start_month ~ '^\d{4}-\d{2}$'),
  amount       numeric(12,2) not null check (amount >= 0),
  updated_at   timestamptz not null default now(),
  unique (source_id, start_month),
  foreign key (source_id, workspace_id) references public.income_sources(id, workspace_id) on delete cascade
);

-- Configuração do vale a partir de um mês.
create table if not exists public.vale_configs (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  source_id    uuid not null,
  start_month  text not null check (start_month ~ '^\d{4}-\d{2}$'),
  amount       numeric(12,2) not null default 0 check (amount >= 0),
  day          int not null default 20 check (day between 1 and 31),
  recurring    boolean not null default true,
  is_advance   boolean not null default true,
  updated_at   timestamptz not null default now(),
  unique (source_id, start_month),
  foreign key (source_id, workspace_id) references public.income_sources(id, workspace_id) on delete cascade
);

-- Ajustes e confirmações de um mês específico.
create table if not exists public.income_months (
  id                      uuid primary key default gen_random_uuid(),
  workspace_id            uuid not null,
  source_id               uuid not null,
  month                   text not null check (month ~ '^\d{4}-\d{2}$'),
  salary_amount           numeric(12,2),
  payday_date             date,
  salary_received_amount  numeric(12,2),
  salary_received_date    date,
  vale_amount             numeric(12,2),
  vale_date               date,
  vale_skip               boolean not null default false,
  vale_received_amount    numeric(12,2),
  vale_received_date      date,
  updated_at              timestamptz not null default now(),
  unique (source_id, month),
  foreign key (source_id, workspace_id) references public.income_sources(id, workspace_id) on delete cascade
);

create table if not exists public.month_balances (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces(id) on delete cascade,
  month           text not null check (month ~ '^\d{4}-\d{2}$'),
  opening_balance numeric(12,2),
  updated_at      timestamptz not null default now(),
  unique (workspace_id, month)
);

-- ---------------------------------------------------------------------
-- Contas
-- versions: [{ "from": "AAAA-MM", "name", "amount", "due_rule": "dia20|5du|outra", "due_day" }]
-- ---------------------------------------------------------------------
create table if not exists public.bill_series (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces(id) on delete cascade,
  kind               text not null check (kind in ('avulsa', 'recorrente', 'parcelada')),
  start_month        text not null check (start_month ~ '^\d{4}-\d{2}$'),
  end_month          text check (end_month ~ '^\d{4}-\d{2}$'),
  installments_total int check (installments_total between 1 and 600),
  start_installment  int not null default 1 check (start_installment >= 1),
  versions           jsonb not null default '[]'::jsonb,
  notes              text,
  created_by         uuid default auth.uid() references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (id, workspace_id)
);

create table if not exists public.bill_entries (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  series_id    uuid not null,
  month        text not null check (month ~ '^\d{4}-\d{2}$'),
  override     jsonb,
  skipped      boolean not null default false,
  paid         boolean not null default false,
  paid_amount  numeric(12,2),
  paid_date    date,
  paid_by      uuid references auth.users(id) on delete set null,
  updated_at   timestamptz not null default now(),
  unique (series_id, month),
  foreign key (series_id, workspace_id) references public.bill_series(id, workspace_id) on delete cascade
);

create table if not exists public.holidays (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  date         date not null,
  name         text not null default 'Feriado',
  yearly       boolean not null default false,
  created_at   timestamptz not null default now()
);

create index if not exists idx_members_user on public.workspace_members(user_id);
create index if not exists idx_invites_email on public.invites(email);
create index if not exists idx_sources_ws on public.income_sources(workspace_id);
create index if not exists idx_salary_ws on public.salary_bases(workspace_id);
create index if not exists idx_vale_ws on public.vale_configs(workspace_id);
create index if not exists idx_income_months_ws on public.income_months(workspace_id);
create index if not exists idx_bill_series_ws on public.bill_series(workspace_id);
create index if not exists idx_bill_entries_ws on public.bill_entries(workspace_id);
create index if not exists idx_holidays_ws on public.holidays(workspace_id);

-- ---------------------------------------------------------------------
-- Funções auxiliares
-- ---------------------------------------------------------------------
create or replace function public.is_member(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid());
$$;

create or replace function public.is_owner(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.workspace_members m
                 where m.workspace_id = ws and m.user_id = auth.uid() and m.role = 'owner');
$$;

-- Cria um espaço financeiro e torna quem criou o dono.
create or replace function public.create_workspace(p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  ws  uuid;
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Não autenticado'; end if;
  insert into public.workspaces (name, created_by)
    values (coalesce(nullif(trim(p_name), ''), 'Nossas finanças'), uid)
    returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, email, role)
    values (ws, uid, lower(auth.jwt() ->> 'email'), 'owner');
  insert into public.income_sources (workspace_id, name) values (ws, 'Salário');
  return ws;
end $$;

-- Aceita os convites pendentes enviados para o e-mail (confirmado) de quem está logado.
create or replace function public.accept_invites()
returns int language plpgsql security definer set search_path = public as $$
declare
  uid   uuid := auth.uid();
  mail  text;
  n     int := 0;
  inv   record;
begin
  if uid is null then return 0; end if;
  select lower(u.email) into mail from auth.users u
   where u.id = uid and u.email_confirmed_at is not null;
  if mail is null then return 0; end if;
  for inv in select * from public.invites where email = mail and accepted_at is null loop
    insert into public.workspace_members (workspace_id, user_id, email, role)
      values (inv.workspace_id, uid, mail, 'member')
      on conflict (workspace_id, user_id) do nothing;
    update public.invites set accepted_at = now(), accepted_by = uid where id = inv.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- A cada alteração nos dados, incrementa a revisão do espaço.
-- O app escuta só essa linha (Realtime) e recarrega quando ela muda,
-- o que inclui exclusões e respeita as regras de acesso.
create or replace function public.touch_workspace()
returns trigger language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  if tg_op = 'DELETE' then ws := old.workspace_id; else ws := new.workspace_id; end if;
  update public.workspaces set revision = revision + 1, updated_at = now() where id = ws;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['workspace_members','invites','income_sources','salary_bases','vale_configs',
                           'income_months','month_balances','bill_series','bill_entries','holidays'] loop
    execute format('drop trigger if exists trg_touch on public.%I', t);
    execute format('create trigger trg_touch after insert or update or delete on public.%I
                    for each row execute function public.touch_workspace()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Segurança: Row Level Security (somente membros do espaço acessam)
-- ---------------------------------------------------------------------
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.invites           enable row level security;
alter table public.income_sources    enable row level security;
alter table public.salary_bases      enable row level security;
alter table public.vale_configs      enable row level security;
alter table public.income_months     enable row level security;
alter table public.month_balances    enable row level security;
alter table public.bill_series       enable row level security;
alter table public.bill_entries      enable row level security;
alter table public.holidays          enable row level security;

drop policy if exists ws_select on public.workspaces;
drop policy if exists ws_update on public.workspaces;
create policy ws_select on public.workspaces for select to authenticated using (public.is_member(id));
create policy ws_update on public.workspaces for update to authenticated using (public.is_member(id)) with check (public.is_member(id));

drop policy if exists members_select on public.workspace_members;
drop policy if exists members_delete on public.workspace_members;
create policy members_select on public.workspace_members for select to authenticated using (public.is_member(workspace_id));
-- O dono pode remover membros; cada pessoa pode sair do espaço.
create policy members_delete on public.workspace_members for delete to authenticated
  using (public.is_owner(workspace_id) or user_id = auth.uid());

drop policy if exists invites_all on public.invites;
create policy invites_all on public.invites for all to authenticated
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

do $$
declare t text;
begin
  foreach t in array array['income_sources','salary_bases','vale_configs','income_months',
                           'month_balances','bill_series','bill_entries','holidays'] loop
    execute format('drop policy if exists member_all on public.%I', t);
    execute format('create policy member_all on public.%I for all to authenticated
                    using (public.is_member(workspace_id)) with check (public.is_member(workspace_id))', t);
  end loop;
end $$;

-- Permissões: nada para visitantes anônimos.
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke execute on function public.create_workspace(text) from public, anon;
revoke execute on function public.accept_invites() from public, anon;
grant execute on function public.create_workspace(text) to authenticated;
grant execute on function public.accept_invites() to authenticated;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.is_owner(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Sincronização em tempo real
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'workspaces') then
    alter publication supabase_realtime add table public.workspaces;
  end if;
end $$;
