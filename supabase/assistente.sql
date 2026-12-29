-- Assistente financeiro (Claude) manda push no celular:
--   select public.enviar_push('título', 'texto', '/revisar');
-- Chama a função enviar-push com o cron_secret de private.push_config (só service_role).
create or replace function public.enviar_push(p_title text, p_body text, p_url text default '/dashboard', p_tag text default 'assistente')
returns bigint
language sql security definer set search_path = ''
as $$
  select net.http_post(
    url := 'https://ipzrdfgxgzylfzjjocxm.supabase.co/functions/v1/enviar-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select cron_secret from private.push_config where id = 1)),
    body := jsonb_build_object('title', p_title, 'body', p_body, 'url', p_url, 'tag', p_tag),
    timeout_milliseconds := 30000
  );
$$;
revoke execute on function public.enviar_push(text, text, text, text) from public, anon, authenticated;
grant execute on function public.enviar_push(text, text, text, text) to service_role;

-- Anotações do assistente: o que já perguntou/avisou, para não repetir
create table if not exists public.assistant_notes (
  id uuid primary key default gen_random_uuid(),
  kind text not null,            -- pergunta, aviso, resumo
  ref text,                      -- id do lançamento/conta ligado ao aviso
  text text not null,
  status text not null default 'open' check (status in ('open','done')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table public.assistant_notes enable row level security;
revoke all on public.assistant_notes from anon, authenticated;
