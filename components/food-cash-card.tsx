'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { UtensilsCrossed } from 'lucide-react';
import { format, startOfMonth, endOfMonth, subMonths, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { supabase } from '@/lib/supabase';

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Quadro do Início: gastos da categoria "Comida a Vista" no mês que está aberto. */
export default function FoodCashCard({ month }: { month: Date }) {
  const [state, setState] = useState<{
    loading: boolean;
    found: boolean;
    total: number;
    prevTotal: number;
    pending: number;
    limit: number | null;
    items: { id: string; description: string; amount: number; date: string; status: string }[];
  }>({ loading: true, found: false, total: 0, prevTotal: 0, pending: 0, limit: null, items: [] });

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data: cats } = await supabase.from('categories').select('id, name').eq('type', 'expense');
      const cat = (cats || []).find((c: any) => norm(c.name) === 'comida a vista');
      if (!cat) { if (alive) setState(s => ({ ...s, loading: false, found: false })); return; }

      const start = format(startOfMonth(month), 'yyyy-MM-dd');
      const end = format(endOfMonth(month), 'yyyy-MM-dd');
      const prevStart = format(startOfMonth(subMonths(month, 1)), 'yyyy-MM-dd');
      const prevEnd = format(endOfMonth(subMonths(month, 1)), 'yyyy-MM-dd');

      const [cur, prev, budget] = await Promise.all([
        supabase.from('expenses').select('id, description, amount, date, status').eq('category_id', cat.id)
          .gte('date', start).lte('date', end).order('date', { ascending: false }),
        supabase.from('expenses').select('amount').eq('category_id', cat.id).eq('status', 'paid')
          .gte('date', prevStart).lte('date', prevEnd),
        supabase.from('category_budgets').select('limit_amount').eq('category_id', cat.id).maybeSingle(),
      ]);
      if (!alive) return;
      const rows = (cur.data || []) as any[];
      const paid = rows.filter(r => r.status === 'paid');
      setState({
        loading: false,
        found: true,
        total: paid.reduce((s, r) => s + Number(r.amount), 0),
        pending: rows.filter(r => r.status !== 'paid').reduce((s, r) => s + Number(r.amount), 0),
        prevTotal: (prev.data || []).reduce((s: number, r: any) => s + Number(r.amount), 0),
        limit: budget.data ? Number(budget.data.limit_amount) : null,
        items: rows.slice(0, 5),
      });
    })();
    return () => { alive = false; };
  }, [month]);

  if (state.loading) return <div className="card skeleton h-[180px]" />;
  if (!state.found) return null;

  const { total, prevTotal, pending, limit, items } = state;
  const diff = prevTotal > 0 ? Math.round(((total - prevTotal) / prevTotal) * 100) : null;
  const pct = limit ? Math.min(100, Math.round((total / limit) * 100)) : null;
  const over = limit != null && total > limit;

  return (
    <section className="card !p-5 flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="tag-mono flex items-center gap-2"><UtensilsCrossed className="w-3.5 h-3.5 text-accent" />Comida à vista</span>
          <span className="font-display font-semibold text-[28px] leading-none tracking-tight">{brl(total)}</span>
          <span className="text-[13px] text-text-secondary">
            {diff === null ? 'Sem gasto no mês anterior para comparar'
              : diff === 0 ? `Igual ao mês anterior (${brl(prevTotal)})`
              : <>
                  <span className={diff > 0 ? 'text-danger font-medium' : 'text-accent font-medium'}>{diff > 0 ? '+' : ''}{diff}%</span>
                  {' '}em relação ao mês anterior ({brl(prevTotal)})
                </>}
            {pending > 0 && ` · ${brl(pending)} pendente`}
          </span>
        </div>
        <Link href="/saidas" className="text-xs text-text-secondary hover:text-foreground underline underline-offset-2">Ver saídas</Link>
      </div>

      {limit != null && (
        <div className="flex flex-col gap-1">
          <div className="h-2 rounded-full bg-white/[0.07]">
            <div className={`h-full rounded-full ${over ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
          </div>
          <span className="text-xs text-text-secondary">
            {over ? `Passou ${brl(total - limit)} do limite de ${brl(limit)}` : `${pct}% do limite de ${brl(limit)} · sobra ${brl(limit - total)}`}
          </span>
        </div>
      )}

      {items.length > 0 ? (
        <ul className="flex flex-col divide-y divide-white/[0.06]">
          {items.map(i => (
            <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0 truncate">
                <span className="text-text-secondary font-mono text-xs mr-2">{format(parseISO(i.date), 'dd/MM', { locale: ptBR })}</span>
                {i.description}
              </span>
              <span className={`shrink-0 font-medium ${i.status !== 'paid' ? 'text-text-secondary' : ''}`}>{brl(Number(i.amount))}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-secondary">Nenhum gasto de comida à vista neste mês.</p>
      )}
    </section>
  );
}
