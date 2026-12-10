-- Notificações push de contas a vencer (já aplicado no banco em dez/2026).
-- Peças: tabela de aparelhos, cofre das chaves (schema private), função "avisos-vencimento"
-- (supabase/functions/avisos-vencimento) e agendamento diário às 8h de Brasília via pg_cron.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "dono_gerencia_os_proprios_dados" on public.push_subscriptions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.push_subscriptions to authenticated;
revoke all on public.push_subscriptions from anon;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table private.push_config (
  id int primary key default 1 check (id = 1),
  public_key text,   -- gerada pela função na primeira execução
  private_key text,  -- idem; nunca sai do banco
  subject text not null default 'mailto:avisos@saas-financeiro.app',
  cron_secret text not null default encode(extensions.gen_random_bytes(24), 'hex')
);
insert into private.push_config (id) values (1);

create function public.get_push_config()
returns table (public_key text, private_key text, subject text, cron_secret text)
language sql security definer set search_path = '' stable
as $$ select public_key, private_key, subject, cron_secret from private.push_config where id = 1 $$;
revoke execute on function public.get_push_config() from public, anon, authenticated;
grant execute on function public.get_push_config() to service_role;

create function public.set_push_keys(p_public text, p_private text)
returns void
language sql security definer set search_path = ''
as $$ update private.push_config set public_key = p_public, private_key = p_private where id = 1 and public_key is null $$;
revoke execute on function public.set_push_keys(text, text) from public, anon, authenticated;
grant execute on function public.set_push_keys(text, text) to service_role;

create function public.get_vapid_public_key()
returns text
language sql security definer set search_path = '' stable
as $$ select public_key from private.push_config where id = 1 $$;
revoke execute on function public.get_vapid_public_key() from public, anon;
grant execute on function public.get_vapid_public_key() to authenticated;

create extension if not exists pg_cron;
create extension if not exists pg_net schema extensions;

select cron.schedule(
  'avisos-vencimento-diario',
  '0 11 * * *', -- 11h UTC = 8h em Brasília
  $$
  select net.http_post(
    url := 'https://ipzrdfgxgzylfzjjocxm.supabase.co/functions/v1/avisos-vencimento',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select cron_secret from private.push_config where id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
