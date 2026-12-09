-- Estrutura completa do banco do SaaS Financeiro (recriada a partir do banco antigo em dez/2026).
-- Mesmas tabelas e colunas do original, com estes ajustes:
--   * cada tabela tem uma regra só: cada usuário lê e grava apenas os próprios dados (com checagem também na gravação)
--   * as regras valem só para usuários logados (o original também deixava o papel anônimo, sem efeito prático)
--   * índices por usuário e data, para o app continuar rápido com o tempo
--   * a função que cria o perfil tem search_path fixo (recomendação de segurança do Supabase)

-- ============ TABELAS ============

create table public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default timezone('utc'::text, now()),
  color text
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('income', 'expense', 'investment')),
  created_at timestamptz not null default timezone('utc'::text, now()),
  color text
);

create table public.banks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  name text not null,
  created_at timestamptz default now(),
  color text,
  person_id uuid references public.people(id) on delete set null
);

create table public.credit_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  bank text not null,
  holder_id uuid references public.people(id) on delete set null,
  closing_day int not null,
  due_day int not null,
  limit_amount numeric not null,
  active boolean not null default true,
  created_at timestamptz not null default timezone('utc'::text, now()),
  bank_id uuid references public.banks(id) on delete set null,
  color text
);

create table public.recurring_bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  category_id uuid references public.categories(id) on delete set null,
  amount numeric not null,
  due_day int not null,
  responsible_id uuid references public.people(id),
  payment_method text not null,
  active boolean not null default true,
  created_at timestamptz not null default timezone('utc'::text, now()),
  credit_card_id uuid references public.credit_cards(id)
);

create table public.recurring_incomes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  name text not null,
  amount numeric not null,
  due_day int not null,
  category_id uuid references public.categories(id) on delete set null,
  person_id uuid references public.people(id),
  bank_id uuid references public.banks(id) on delete set null,
  active boolean default true,
  created_at timestamptz not null default timezone('utc'::text, now())
);

create table public.card_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  description text not null,
  total_amount numeric not null,
  date date not null,
  card_id uuid not null references public.credit_cards(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  installments_count int not null default 1,
  notes text,
  created_at timestamptz not null default timezone('utc'::text, now()),
  bank_id uuid references public.banks(id) on delete set null
);

create table public.installments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  purchase_id uuid not null references public.card_purchases(id) on delete cascade,
  amount numeric not null,
  due_date date not null,
  installment_number int not null,
  status text not null default 'pending' check (status in ('pending', 'paid')),
  created_at timestamptz not null default timezone('utc'::text, now())
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  description text not null,
  amount numeric not null,
  date date not null,
  person_id uuid references public.people(id) on delete set null,
  category_id uuid references public.categories(id) on delete set null,
  payment_method text not null,
  is_fixed boolean not null default false,
  recurring_bill_id uuid references public.recurring_bills(id) on delete set null,
  notes text,
  created_at timestamptz not null default timezone('utc'::text, now()),
  bank_id uuid references public.banks(id) on delete set null,
  credit_card_id uuid references public.credit_cards(id),
  status text default 'paid' constraint check_status check (status in ('paid', 'pending'))
);

create table public.incomes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  description text not null,
  amount numeric not null,
  date date not null,
  person_id uuid references public.people(id) on delete set null,
  category_id uuid references public.categories(id) on delete set null,
  notes text,
  created_at timestamptz not null default timezone('utc'::text, now()),
  bank_id uuid references public.banks(id) on delete set null,
  received boolean default false,
  recurring_income_id uuid references public.recurring_incomes(id) on delete set null,
  status varchar default 'paid' check (status in ('pending', 'paid'))
);

create table public.investments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  category_id uuid references public.categories(id) on delete set null,
  asset_name text not null,
  amount numeric not null,
  person_id uuid references public.people(id) on delete set null,
  broker text,
  notes text,
  created_at timestamptz not null default timezone('utc'::text, now()),
  bank_id uuid references public.banks(id) on delete set null,
  type text not null default 'aporte' constraint check_investment_type check (type in ('aporte', 'rendimento', 'resgate'))
);

create table public.category_budgets (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete cascade,
  limit_amount numeric not null check (limit_amount >= 0),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc'::text, now()),
  constraint unique_user_category_budget unique (user_id, category_id)
);

create table public.bill_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  recurring_bill_id uuid not null references public.recurring_bills(id) on delete cascade,
  month int not null,
  year int not null,
  status text not null default 'pending' check (status in ('paid', 'pending')),
  paid_at timestamptz,
  created_at timestamptz not null default timezone('utc'::text, now()),
  unique (recurring_bill_id, month, year)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text,
  created_at timestamptz not null default timezone('utc'::text, now())
);

create table public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  target_amount numeric(14,2) not null check (target_amount > 0),
  target_date date,
  asset_names text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- ============ ÍNDICES ============

create index on public.people (user_id);
create index on public.categories (user_id);
create index on public.banks (user_id);
create index on public.credit_cards (user_id);
create index on public.recurring_bills (user_id);
create index on public.recurring_incomes (user_id);
create index on public.card_purchases (user_id);
create index on public.card_purchases (card_id);
create index on public.installments (user_id, status);
create index on public.installments (purchase_id);
create index on public.expenses (user_id, date);
create index on public.expenses (user_id, status);
create index on public.incomes (user_id, date);
create index on public.investments (user_id, date);
create index on public.bill_payments (user_id);
create index on public.savings_goals (user_id);

-- ============ SEGURANÇA: cada um só vê e grava o que é seu ============

do $$
declare t text;
begin
  foreach t in array array[
    'people','categories','banks','credit_cards','recurring_bills','recurring_incomes',
    'card_purchases','installments','expenses','incomes','investments','category_budgets',
    'bill_payments','savings_goals'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "dono_gerencia_os_proprios_dados" on public.%I for all to authenticated
         using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

alter table public.profiles enable row level security;
create policy "dono_ve_o_proprio_perfil" on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
create policy "dono_edita_o_proprio_perfil" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- Só usuários logados acessam as tabelas pela API (o papel anônimo não recebe nada)
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on all tables in schema public from anon;

-- ============ PERFIL AUTOMÁTICO AO CRIAR CONTA ============

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data->>'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

-- Só o gatilho usa essa função; ninguém chama pela API
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
