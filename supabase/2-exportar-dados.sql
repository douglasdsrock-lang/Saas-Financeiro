-- PASSO 2 da migração: rode no Supabase ANTIGO (SQL Editor > New query > cole > Run).
-- Só LÊ os dados (não altera nada). Sai uma linha por tabela.
-- Depois: Export > Download CSV. O arquivo fica na pasta Downloads.
-- Atenção: o CSV tem todos os seus lançamentos. Não mande para ninguém.

select 'usuarios' as tabela, coalesce(json_agg(json_build_object('id', u.id, 'email', u.email, 'criado', u.created_at)), '[]'::json) as dados from auth.users u
union all select 'people', coalesce(json_agg(t), '[]'::json) from public.people t
union all select 'categories', coalesce(json_agg(t), '[]'::json) from public.categories t
union all select 'banks', coalesce(json_agg(t), '[]'::json) from public.banks t
union all select 'credit_cards', coalesce(json_agg(t), '[]'::json) from public.credit_cards t
union all select 'recurring_bills', coalesce(json_agg(t), '[]'::json) from public.recurring_bills t
union all select 'recurring_incomes', coalesce(json_agg(t), '[]'::json) from public.recurring_incomes t
union all select 'card_purchases', coalesce(json_agg(t), '[]'::json) from public.card_purchases t
union all select 'installments', coalesce(json_agg(t), '[]'::json) from public.installments t
union all select 'expenses', coalesce(json_agg(t), '[]'::json) from public.expenses t
union all select 'incomes', coalesce(json_agg(t), '[]'::json) from public.incomes t
union all select 'investments', coalesce(json_agg(t), '[]'::json) from public.investments t
union all select 'category_budgets', coalesce(json_agg(t), '[]'::json) from public.category_budgets t
union all select 'bill_payments', coalesce(json_agg(t), '[]'::json) from public.bill_payments t
union all select 'savings_goals', coalesce(json_agg(t), '[]'::json) from public.savings_goals t;
