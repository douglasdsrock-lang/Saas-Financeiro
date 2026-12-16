-- Conferência diária das faturas (migration "conferencia_faturas").
-- Roda no fim de cada busca no banco (pluggy-sync) e o aviso das 8h manda o que achou.
--   estorno   : o banco devolveu uma compra no cartão e o app ainda contava. Estorno novo (chegou nos últimos 3 dias)
--               com a compra achada com certeza: as parcelas saem sozinhas (com cópia para "Desfazer").
--               Estorno antigo ou sem certeza: fica no quadro para a pessoa tocar em "Tirar".
--   duplicado : mesmo cartão, mesma data, mesmo valor e mesmo nome, sem duas compras de verdade no banco.
--   fatura    : o que foi pago numa fatura fechada não bate com o total do app naquele período.

create table if not exists public.card_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default public.data_owner(),
  credit_card_id uuid references public.credit_cards(id) on delete cascade,
  kind text not null check (kind in ('estorno', 'duplicado', 'fatura')),
  key text not null,
  status text not null default 'open' check (status in ('open', 'ok', 'fixed', 'undone')),
  title text not null,
  detail text,
  amount numeric,
  expense_ids uuid[] not null default '{}',
  removed jsonb,
  notified boolean not null default false,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (user_id, key)
);
alter table public.card_checks enable row level security;
drop policy if exists dono_gerencia_os_proprios_dados on public.card_checks;
create policy dono_gerencia_os_proprios_dados on public.card_checks for all to authenticated
  using ((select public.data_owner()) = user_id) with check ((select public.data_owner()) = user_id);

-- Dia de fechamento dentro do mês de d (31 vira o último dia do mês)
create or replace function public.closing_in_month(d date, day int) returns date
language sql immutable set search_path = public as $$
  select make_date(extract(year from d)::int, extract(month from d)::int,
    least(greatest(day, 1), extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int));
$$;

-- Valor no jeito brasileiro: R$ 1.234,56
create or replace function public.brl_txt(n numeric) returns text
language sql immutable set search_path = public as $$
  select 'R$ ' || translate(to_char(n, 'FM999,999,990.00'), ',.', '.,');
$$;

-- Parte fixa do nome, sem o "(3/10)"
create or replace function public.base_desc(t text) returns text
language sql immutable set search_path = public as $$
  select trim(regexp_replace(coalesce(t, ''), '\s*\(\d+/\d+\)\s*$', ''));
$$;

-- Tira lançamentos guardando uma cópia (e os vínculos com o banco) para poder desfazer
create or replace function public.card_checks_remove(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare backup jsonb;
begin
  select jsonb_build_object(
    'expenses', coalesce((select jsonb_agg(to_jsonb(e)) from expenses e where e.id = any(p_ids)), '[]'::jsonb),
    'links', coalesce((select jsonb_agg(jsonb_build_object('bt', bt.id, 'expense', bt.expense_id)) from bank_transactions bt where bt.expense_id = any(p_ids)), '[]'::jsonb)
  ) into backup;
  delete from expenses where id = any(p_ids);
  return backup;
end $$;

-- Faturas fechadas como o banco informa (a busca no banco grava aqui)
create table if not exists public.card_bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  link_id uuid not null references public.bank_links(id) on delete cascade,
  credit_card_id uuid references public.credit_cards(id) on delete set null,
  pluggy_id text not null unique,
  due_date date not null,
  total numeric not null,
  updated_at timestamptz not null default now()
);
alter table public.card_bills enable row level security;
drop policy if exists dono_le_os_proprios_dados on public.card_bills;
create policy dono_le_os_proprios_dados on public.card_bills for select to authenticated
  using ((select public.data_owner()) = user_id);

-- Fatura fechada: o total que o banco informa (ou, sem isso, o pagamento feito entre o fechamento e o vencimento)
create or replace function public.card_bill_compare(p_user uuid) returns table(credit_card_id uuid, card text, fecha date, inicio date, banco numeric, fonte text)
language sql stable security definer set search_path = public as $$
  with cards as (
    select cc.id, cc.name, cc.closing_day, cc.due_day from credit_cards cc where cc.user_id = p_user and cc.closing_day is not null
  ), bills as (
    select b.credit_card_id, max(b.total) total,
      case when c.closing_day < c.due_day then closing_in_month(b.due_date, c.closing_day)
           else closing_in_month((b.due_date - interval '1 month')::date, c.closing_day) end as fecha
    from card_bills b join cards c on c.id = b.credit_card_id
    where b.user_id = p_user and b.due_date >= current_date - 40
    group by b.credit_card_id, b.due_date, c.closing_day, c.due_day
  ), pays as (
    select c.id credit_card_id, sum(bt.amount) total,
      case when closing_in_month(bt.date, c.closing_day) < bt.date then closing_in_month(bt.date, c.closing_day)
           else closing_in_month((bt.date - interval '1 month')::date, c.closing_day) end as fecha
    from bank_transactions bt
    join bank_links bl on bl.id = bt.link_id and bl.kind = 'CREDIT'
    join cards c on c.id = bl.credit_card_id
    where bt.user_id = p_user and bt.direction = 'in' and bt.reason = 'Pagamento da fatura' and bt.date >= current_date - 45
      and not exists (select 1 from card_bills b where b.credit_card_id = c.id)
    group by c.id, 3
  ), pays_ok as (
    select p.* from pays p join cards c on c.id = p.credit_card_id
    where exists (
      select 1 from bank_transactions bt join bank_links bl on bl.id = bt.link_id
      where bl.credit_card_id = p.credit_card_id and bt.direction = 'in' and bt.reason = 'Pagamento da fatura'
        and bt.date > p.fecha
        and bt.date <= (case when c.closing_day < c.due_day then closing_in_month(p.fecha, c.due_day)
                             else closing_in_month((p.fecha + interval '1 month')::date, c.due_day) end) + 5)
  )
  select x.credit_card_id, c.name, x.fecha,
    closing_in_month((x.fecha - interval '1 month')::date, c.closing_day) + 1, x.total, x.fonte
  from (select credit_card_id, total, fecha, 'fatura' fonte from bills where fecha < current_date
        union all select credit_card_id, total, fecha, 'pagamento' from pays_ok) x
  join cards c on c.id = x.credit_card_id;
$$;
revoke all on function public.card_bill_compare(uuid) from public, anon, authenticated;

create or replace function public.run_card_checks(p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record; g record;
  n_new int := 0;
  matches int; pick uuid[]; pick_desc text; pick_n int; pick_amt numeric;
  backup jsonb; k text;
begin
  -- 1) Estornos no cartão
  for r in
    select bt.id, bt.date, bt.amount, bt.raw_description, bt.description, bt.link_id, bl.credit_card_id, cc.name card,
      bt.created_at >= now() - interval '3 days' as novo
    from bank_transactions bt
    join bank_links bl on bl.id = bt.link_id and bl.kind = 'CREDIT' and bl.credit_card_id is not null
    join credit_cards cc on cc.id = bl.credit_card_id
    where bt.user_id = p_user and bt.direction = 'in' and bt.reason = 'Crédito ou estorno no cartão'
      and bt.date >= current_date - 120
      and not exists (select 1 from card_checks c where c.user_id = p_user and c.key = 'estorno:' || bt.id)
  loop
    -- Compras do mesmo lugar lançadas no app; cada parcelamento vira um grupo (mesmo nome e criado junto)
    matches := 0; pick := null;
    for g in
      with anchors as (
        select distinct e.id, e.description, e.created_at
        from bank_transactions o join expenses e on e.id = o.expense_id
        where o.link_id = r.link_id and o.direction = 'out' and o.raw_description = r.raw_description
          and coalesce(o.purchase_date, o.date) between r.date - 60 and r.date
          and e.credit_card_id = r.credit_card_id
      )
      , keys as (select distinct base_desc(description) bd, date_trunc('second', created_at) ts from anchors)
      select array_agg(e.id) ids, min(e.description) descr, count(*) n, sum(e.amount) total
      from keys k
      join expenses e on e.credit_card_id = r.credit_card_id and e.user_id = p_user
        and date_trunc('second', e.created_at) = k.ts and base_desc(e.description) = k.bd
      group by k.bd, k.ts
    loop
      if abs(g.total - r.amount) <= 0.10 then
        matches := matches + 1; pick := g.ids; pick_desc := g.descr; pick_n := g.n; pick_amt := g.total;
      end if;
    end loop;

    if matches = 1 and r.novo then
      backup := card_checks_remove(pick);
      insert into card_checks (user_id, credit_card_id, kind, key, status, title, detail, amount, expense_ids, removed, resolved_at)
      values (p_user, r.credit_card_id, 'estorno', 'estorno:' || r.id, 'fixed',
        'Estorno no ' || r.card || ': ' || base_desc(pick_desc),
        case when pick_n > 1 then 'O banco devolveu a compra. Tirei as ' || pick_n || ' parcelas do app.'
             else 'O banco devolveu a compra. Tirei o lançamento do app.' end,
        r.amount, pick, backup, now());
    elsif matches = 1 then
      insert into card_checks (user_id, credit_card_id, kind, key, title, detail, amount, expense_ids)
      values (p_user, r.credit_card_id, 'estorno', 'estorno:' || r.id,
        'Estorno no ' || r.card || ': ' || base_desc(pick_desc),
        'O banco devolveu ' || public.brl_txt(r.amount) || ' em ' || to_char(r.date, 'DD/MM') || ', mas o app ainda conta ' ||
          case when pick_n > 1 then 'as ' || pick_n || ' parcelas.' else 'a compra.' end,
        r.amount, pick);
    else
      insert into card_checks (user_id, credit_card_id, kind, key, title, detail, amount)
      values (p_user, r.credit_card_id, 'estorno', 'estorno:' || r.id,
        'Estorno no ' || r.card || ': ' || coalesce(nullif(r.description, ''), r.raw_description),
        'O banco devolveu ' || public.brl_txt(r.amount) || ' em ' || to_char(r.date, 'DD/MM') ||
          '. Não achei com certeza qual compra foi; confira se ela ainda está no app.',
        r.amount);
    end if;
    n_new := n_new + 1;
  end loop;

  -- 2) Lançamentos repetidos no mesmo cartão
  for g in
    with e as (
      select e.id, e.credit_card_id, e.date, e.amount, base_desc(e.description) bd, e.description, e.created_at,
        (select count(*) from bank_transactions bt where bt.expense_id = e.id or e.id = any(coalesce(bt.created_ids, '{}'))) banco
      from expenses e
      where e.user_id = p_user and e.credit_card_id is not null and e.date >= current_date - 90
    )
    select e.credit_card_id, e.date, e.amount, e.bd, min(e.description) descr, cc.name card,
      array_agg(e.id order by e.banco desc, e.created_at) ids, count(*) n, sum(least(e.banco, 1)) com_banco
    from e join credit_cards cc on cc.id = e.credit_card_id
    group by e.credit_card_id, e.date, e.amount, e.bd, cc.name
    having count(*) > 1
  loop
    -- Duas compras iguais de verdade aparecem duas vezes no banco: aí não é repetido
    if g.com_banco >= g.n then continue; end if;
    k := 'duplicado:' || array_to_string((select array_agg(x order by x) from unnest(g.ids) x), ',');
    if exists (select 1 from card_checks c where c.user_id = p_user and c.key = k) then continue; end if;
    insert into card_checks (user_id, credit_card_id, kind, key, title, detail, amount, expense_ids)
    values (p_user, g.credit_card_id, 'duplicado', k,
      'Repetido no ' || g.card || ': ' || g.descr,
      g.n || ' lançamentos iguais em ' || to_char(g.date, 'DD/MM') || ', de ' || public.brl_txt(g.amount) || ' cada.',
      g.amount * (g.n - 1), g.ids);
    n_new := n_new + 1;
  end loop;
  -- Repetidos que já sumiram (apagados à mão) saem da lista
  update card_checks c set status = 'fixed', resolved_at = now()
  where c.user_id = p_user and c.kind = 'duplicado' and c.status = 'open'
    and (select count(*) from expenses e where e.id = any(c.expense_ids)) < 2;

  -- 3) Fatura fechada: total do banco (ou o pagamento) x total do app no mesmo período
  for g in select * from public.card_bill_compare(p_user) loop
    k := 'fatura:' || g.credit_card_id || ':' || g.fecha;
    declare total numeric; other int; cur int; begin
      select coalesce(sum(amount), 0) into total from expenses
      where user_id = p_user and credit_card_id = g.credit_card_id and date between g.inicio and g.fecha;
      if abs(total - g.banco) > 1 then
        -- Outro dia de fechamento faria bater? Então o problema é o cadastro do cartão, não os lançamentos
        select closing_day into cur from credit_cards where id = g.credit_card_id;
        select d into other from generate_series(1, 28) d
        where d <> cur and abs(coalesce((select sum(amount) from expenses
          where user_id = p_user and credit_card_id = g.credit_card_id
            and date between closing_in_month((g.fecha - interval '1 month')::date, d) + 1 and closing_in_month(g.fecha, d)), 0) - g.banco) <= 1
        order by abs(d - cur) limit 1;
        -- Se já tem um estorno aberto nesse cartão, ele explica a diferença: não avisa duas vezes
        if not exists (select 1 from card_checks c where c.user_id = p_user and c.key = k)
           and not exists (select 1 from card_checks c where c.user_id = p_user and c.credit_card_id = g.credit_card_id and c.kind = 'estorno' and c.status = 'open') then
          insert into card_checks (user_id, credit_card_id, kind, key, title, detail, amount)
          values (p_user, g.credit_card_id, 'fatura', k,
            'Fatura ' || g.card || ' de ' || to_char(g.fecha, 'DD/MM') || ': ' ||
              case when total > g.banco then public.brl_txt(total - g.banco) || ' a mais no app'
                   else public.brl_txt(g.banco - total) || ' a menos no app' end,
            'No app: ' || public.brl_txt(total) || ' · ' || case when g.fonte = 'fatura' then 'fatura do banco' else 'pago no banco' end ||
              ': ' || public.brl_txt(g.banco) || ' (compras de ' || to_char(g.inicio, 'DD/MM') || ' a ' || to_char(g.fecha, 'DD/MM') || ').' ||
              case when other is not null then ' Com fechamento no dia ' || other || ' (e não ' || cur || ') bate certinho: ajuste o cartão em Cadastros.' else '' end,
            total - g.banco);
          n_new := n_new + 1;
        end if;
      else
        -- Passou a bater (ex.: depois de tirar um estorno ou acertar o fechamento): resolve sozinha
        update card_checks set status = 'fixed', resolved_at = now()
        where user_id = p_user and credit_card_id = g.credit_card_id and kind = 'fatura' and status = 'open';
      end if;
    end;
  end loop;

  return n_new;
end $$;

-- Ações do quadro "Conferir faturas": ok (está certo), fix (tirar repetidos), undo (desfazer o que foi tirado)
create or replace function public.card_check_action(p_id uuid, p_action text) returns text
language plpgsql security definer set search_path = public as $$
declare c card_checks; owner uuid := public.data_owner(); x jsonb;
begin
  select * into c from card_checks where id = p_id and user_id = owner;
  if not found then raise exception 'Conferência não encontrada.'; end if;
  if p_action = 'ok' then
    update card_checks set status = 'ok', resolved_at = now() where id = p_id;
  elsif p_action = 'fix' and c.status = 'open' and c.kind in ('estorno', 'duplicado') and coalesce(array_length(c.expense_ids, 1), 0) > 0 then
    -- Estorno: saem todas as parcelas. Repetido: fica o primeiro (o que veio do banco). Sempre com cópia para desfazer.
    update card_checks set removed = card_checks_remove(case when c.kind = 'estorno' then c.expense_ids else c.expense_ids[2:] end),
      status = 'fixed', resolved_at = now(), notified = true where id = p_id;
  elsif p_action = 'undo' and c.status = 'fixed' and c.removed is not null then
    insert into expenses select * from jsonb_populate_recordset(null::expenses, c.removed -> 'expenses') on conflict (id) do nothing;
    for x in select * from jsonb_array_elements(c.removed -> 'links') loop
      update bank_transactions set expense_id = (x ->> 'expense')::uuid where id = (x ->> 'bt')::uuid and expense_id is null;
    end loop;
    update card_checks set status = 'undone', resolved_at = now() where id = p_id;
  else
    raise exception 'Ação não permitida.';
  end if;
  -- Confere de novo na hora (ex.: a fatura passa a bater depois de tirar um estorno)
  perform public.run_card_checks(owner);
  return 'ok';
end $$;

revoke all on function public.run_card_checks(uuid) from public, anon, authenticated;
revoke all on function public.card_checks_remove(uuid[]) from public, anon, authenticated;
grant execute on function public.run_card_checks(uuid) to service_role;
grant execute on function public.card_checks_remove(uuid[]) to service_role;
revoke all on function public.card_check_action(uuid, text) from public, anon;
grant execute on function public.card_check_action(uuid, text) to authenticated, service_role;
