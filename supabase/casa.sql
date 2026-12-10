-- Casa compartilhada (aplicado no banco como migração "casa_compartilhada")
-- Quem está em private.household_members (ex.: Ale) entra com login próprio e vê/grava os dados do dono da casa.
-- Sem membro ligado, tudo continua igual: o dono é o próprio login.
-- Para ligar um login à casa (depois que a pessoa criar a conta em "Cadastre-se"):
--   insert into private.household_members (member_id, owner_id)
--   select u.id, '<id do dono>' from auth.users u where u.email = '<e-mail da pessoa>';

create table if not exists private.household_members (
  member_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (member_id <> owner_id)
);

create or replace function public.owner_of(p_user uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce((select m.owner_id from private.household_members m where m.member_id = p_user), p_user);
$$;
revoke execute on function public.owner_of(uuid) from public, anon, authenticated;
grant execute on function public.owner_of(uuid) to service_role;

create or replace function public.data_owner() returns uuid
language sql stable security definer set search_path = '' as $$
  select public.owner_of((select auth.uid()));
$$;
revoke execute on function public.data_owner() from public;
grant execute on function public.data_owner() to anon, authenticated, service_role;

do $$
declare t text;
begin
  foreach t in array array['bank_links','bank_transactions','banks','bill_payments','card_purchases','categories','category_budgets',
    'credit_cards','expenses','incomes','installments','investment_links','investments','people','push_subscriptions',
    'recurring_bills','recurring_incomes','savings_goals'] loop
    execute format('drop policy if exists dono_gerencia_os_proprios_dados on public.%I', t);
    execute format('create policy dono_gerencia_os_proprios_dados on public.%I for all to authenticated using ((select public.data_owner()) = user_id) with check ((select public.data_owner()) = user_id)', t);
  end loop;
end $$;

alter table public.push_subscriptions alter column user_id set default public.data_owner();
alter table public.savings_goals alter column user_id set default public.data_owner();

-- pluggy_sources / pluggy_save_source / pluggy_delete_source passaram a usar public.data_owner() no lugar de auth.uid()
-- (mesmo corpo de open-finance.sql, só trocando o dono).
