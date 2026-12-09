-- PASSO 1 da migração: rode no Supabase ANTIGO (SQL Editor > New query > cole > Run).
-- Só lê a estrutura (tabelas, colunas, regras de segurança). Não lê nem altera nenhum dado.
-- O resultado é uma única célula "estrutura": copie o conteúdo dela.

select json_build_object(
  'tabelas', (
    select json_agg(json_build_object('tabela', c.relname, 'rls_ligado', c.relrowsecurity) order by c.relname)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  ),
  'colunas', (
    select json_agg(json_build_object(
      'tabela', table_name, 'coluna', column_name, 'tipo', udt_name,
      'nulo', is_nullable, 'padrao', column_default
    ) order by table_name, ordinal_position)
    from information_schema.columns
    where table_schema = 'public'
  ),
  'restricoes', (
    select json_agg(json_build_object('tabela', conrelid::regclass::text, 'nome', conname, 'def', pg_get_constraintdef(oid)) order by conrelid::regclass::text, conname)
    from pg_constraint
    where connamespace = 'public'::regnamespace
  ),
  'indices', (
    select json_agg(json_build_object('tabela', tablename, 'def', indexdef) order by tablename, indexname)
    from pg_indexes
    where schemaname = 'public'
  ),
  'regras_seguranca', (
    select json_agg(json_build_object('tabela', tablename, 'nome', policyname, 'acao', cmd, 'papeis', roles, 'using', qual, 'check', with_check) order by tablename, policyname)
    from pg_policies
    where schemaname = 'public'
  ),
  'funcoes', (
    select json_agg(json_build_object('nome', p.proname, 'def', pg_get_functiondef(p.oid)))
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  ),
  'gatilhos', (
    select json_agg(json_build_object('tabela', event_object_table, 'nome', trigger_name, 'quando', action_timing, 'evento', event_manipulation, 'acao', action_statement))
    from information_schema.triggers
    where trigger_schema = 'public'
  ),
  'linhas_por_tabela', (
    select json_object_agg(relname, n_live_tup)
    from pg_stat_user_tables
    where schemaname = 'public'
  )
) as estrutura;
