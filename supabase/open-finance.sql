-- Open Finance (Meu Pluggy) + caixa de revisão. Cópia de referência do que foi aplicado no banco.
-- As chaves da Pluggy ficam no schema private (o app e a API não enxergam); só a função pluggy-sync lê.

create table private.pluggy_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade, -- login do app que recebe os dados
  person_id uuid references public.people(id) on delete set null,   -- de quem são as contas
  label text not null,
  client_id text not null,
  client_secret text not null,
  secret_created_on date not null default current_date,            -- a Pluggy expira o segredo em 180 dias
  item_ids text[] not null default '{}',                            -- bancos conectados (não são segredo)
  sync_from date not null default date_trunc('month', current_date)::date,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
revoke all on private.pluggy_accounts from public, anon, authenticated;

create table public.bank_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid not null references private.pluggy_accounts(id) on delete cascade,
  pluggy_account_id text not null unique,
  kind text not null check (kind in ('BANK','CREDIT')),
  name text not null,
  number text,
  owner text,
  bank_id uuid references public.banks(id) on delete set null,
  credit_card_id uuid references public.credit_cards(id) on delete set null,
  person_id uuid references public.people(id) on delete set null,
  ignored boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  link_id uuid not null references public.bank_links(id) on delete cascade,
  pluggy_id text not null unique,
  date date not null,
  description text not null,
  raw_description text,
  amount numeric(12,2) not null check (amount >= 0),
  direction text not null check (direction in ('out','in')),
  method text,
  counterpart text,
  installment_number int,
  installments_total int,
  purchase_date date,
  group_key text,
  state text not null default 'new' check (state in ('new','auto','done','ignored')),
  reason text,
  category_id uuid references public.categories(id) on delete set null,
  person_id uuid references public.people(id) on delete set null,
  expense_id uuid references public.expenses(id) on delete set null,
  income_id uuid references public.incomes(id) on delete set null,
  recurring_bill_id uuid references public.recurring_bills(id) on delete set null,
  recurring_income_id uuid references public.recurring_incomes(id) on delete set null,
  pending boolean not null default false,
  notified boolean not null default false,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index bank_transactions_user_state on public.bank_transactions (user_id, state, date desc);
create index bank_transactions_link on public.bank_transactions (link_id);
create index bank_links_user on public.bank_links (user_id);
create index bank_links_source on public.bank_links (source_id);

alter table public.bank_links enable row level security;
alter table public.bank_transactions enable row level security;
create policy "dono_gerencia_os_proprios_dados" on public.bank_links for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "dono_gerencia_os_proprios_dados" on public.bank_transactions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.bank_links, public.bank_transactions from anon;
grant select, insert, update, delete on public.bank_links, public.bank_transactions to authenticated;

-- RPCs: pluggy_sources() / pluggy_save_source(...) / pluggy_delete_source(id) para o app (nunca devolvem o segredo);
-- get_pluggy_accounts(user) e pluggy_mark_synced(id, erro) só para a função do servidor (service_role).
-- (definições completas nas migrações "caixa_de_revisao" e "pluggy_rpc" do projeto)

-- Busca diária às 7h30 de Brasília
select cron.schedule('pluggy-sync-diario', '30 10 * * *', $$
  select net.http_post(
    url := 'https://ipzrdfgxgzylfzjjocxm.supabase.co/functions/v1/pluggy-sync',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select cron_secret from private.push_config where id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$$);

-- ---------- Investimentos pelo Open Finance ----------
-- Cada título do banco (ex.: cada depósito na caixinha do Nubank vira um CDB) soma num investimento do app (asset_name).
-- A função pluggy-sync lança compras como aporte, resgates como resgate e a diferença como rendimento (um por mês).
create table if not exists public.investment_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid,
  item_id text not null,
  pluggy_investment_id text not null unique,
  name text, subtype text, issuer text, rate numeric, rate_type text,
  balance numeric not null default 0,   -- líquido
  gross numeric not null default 0,     -- bruto
  status text,
  asset_name text,
  use_gross boolean not null default false,
  since date,
  ignored boolean not null default false,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists investment_links_user_idx on public.investment_links(user_id);
alter table public.investment_links enable row level security;
create policy "dono_gerencia_os_proprios_dados" on public.investment_links
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter table public.investments add column if not exists pluggy_ref text;
create unique index if not exists investments_pluggy_ref_uq on public.investments(user_id, pluggy_ref) where pluggy_ref is not null;

-- Lançamento automático (o que você já confirmou antes entra sozinho e pode ser desfeito na tela Revisar)
alter table public.bank_transactions
  add column if not exists auto_launched boolean not null default false,
  add column if not exists created_ids uuid[];
create index if not exists bank_transactions_auto_idx on public.bank_transactions (user_id, created_at desc) where auto_launched;

-- Saldo de cada conta como o banco informa (a busca diária atualiza; o Início mostra)
alter table public.bank_links add column if not exists balance numeric, add column if not exists balance_at timestamptz;
