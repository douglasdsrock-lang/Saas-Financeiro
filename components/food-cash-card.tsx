'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, UtensilsCrossed } from 'lucide-react';
import { addMonths, differenceInCalendarDays, format, parseISO, startOfDay } from 'date-fns';
import { supabase } from '@/lib/supabase';
import { FOOD_CASH_CYCLE_DAY, getSpendingCycle, isFoodCashCategory } from '@/lib/finance';

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const PREVIEW = 3;

interface Item { id: string; description: string; amount: number; date: string; status: string }

/**
 * Quadro do Início: quanto do limite de "Comida a Vista" já foi gasto e quanto ainda dá para gastar.
 * Segue o ciclo da casa (dia 15 ao dia 14 do mês seguinte), não o mês escolhido no topo da tela.
 */
export default function FoodCashCard() {
  const [today] = useState(() => startOfDay(new Date()));
  const [offset, setOffset] = useState(0); // 0 = ciclo atual, -1 = anterior…
  const [showAll, setShowAll] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [limit, setLimit] = useState<number | null>(null);
  const [items, setItems] = useState<Item[]>([]);

  const current = getSpendingCycle(today, FOOD_CASH_CYCLE_DAY);
  const { start, end } = getSpendingCycle(addMonths(current.start, offset), FOOD_CASH_CYCLE_DAY);
  const startStr = format(start, 'yyyy-MM-dd');
  const endStr = format(end, 'yyyy-MM-dd');

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data: cats, error: catError } = await supabase.from('categories').select('id, name').eq('type', 'expense');
      if (!alive) return;
      if (catError) { setStatus('error'); return; }
      const cat = (cats || []).find((c: any) => isFoodCashCategory(c.name));
      if (!cat) { setStatus('missing'); return; }

      const [expenses, budget] = await Promise.all([
        supabase.from('expenses').select('id, description, amount, date, status').eq('category_id', cat.id)
          .gte('date', startStr).lte('date', endStr).order('date', { ascending: false }),
        supabase.from('category_budgets').select('limit_amount').eq('category_id', cat.id).limit(1),
      ]);
      if (!alive) return;
      if (expenses.error || budget.error) { setStatus('error'); return; }
      setItems((expenses.data || []).map((e: any) => ({ ...e, amount: Number(e.amount) })));
      setLimit(budget.data?.[0] ? Number(budget.data[0].limit_amount) : null);
      setStatus('ready');
    })();
    return () => { alive = false; };
  }, [startStr, endStr]);

  if (status === 'missing') return null;
  if (status === 'loading') return <div className="card skeleton h-[220px]" />;

  const spent = items.reduce((sum, i) => sum + i.amount, 0);
  const left = limit === null ? null : limit - spent;
  const over = left !== null && left < 0;
  const pct = limit ? Math.round((spent / limit) * 100) : 0;
  const daysLeft = offset === 0 ? differenceInCalendarDays(end, today) + 1 : 0;
  const barColor = over ? 'bg-danger' : 'bg-accent';
  const visible = showAll ? items : items.slice(0, PREVIEW);

  const go = (delta: number) => { setStatus('loading'); setShowAll(false); setOffset(o => o + delta); };

  return (
    <section className="card !p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="tag-mono flex items-center gap-2"><UtensilsCrossed className="w-3.5 h-3.5 text-accent" />Comida à vista</h2>
        <div className="flex items-center text-sm">
          <button onClick={() => go(-1)} className="w-9 h-9 flex items-center justify-center rounded-full text-text-secondary hover:text-foreground cursor-pointer" aria-label="Ciclo anterior">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-medium">{format(start, 'dd/MM')} a {format(end, 'dd/MM')}</span>
          <button onClick={() => go(1)} disabled={offset === 0} className="w-9 h-9 flex items-center justify-center rounded-full text-text-secondary hover:text-foreground cursor-pointer disabled:opacity-30 disabled:cursor-default" aria-label="Próximo ciclo">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {status === 'error' ? (
        <p className="text-sm text-danger">Não consegui carregar os gastos de comida. Recarregue a página.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] text-text-secondary">
                {left === null ? 'Gasto no ciclo' : over ? 'Passou do limite' : offset === 0 ? 'Ainda dá para gastar' : 'Sobrou'}
              </span>
              <span className={`font-display font-extrabold text-[36px] leading-none tracking-tight ${over ? 'text-danger' : 'text-accent'}`}>
                {brl(left === null ? spent : Math.abs(left))}
              </span>
            </div>
            {left !== null && offset === 0 && (
              <span className="text-[13px] text-text-secondary">
                {left > 0 && <><b className="text-foreground font-semibold">{brl(left / daysLeft)}</b> por dia · </>}
                {daysLeft === 1 ? 'último dia do ciclo' : `faltam ${daysLeft} dias`}
              </span>
            )}
          </div>

          {limit !== null ? (
            <div className="flex flex-col gap-1.5">
              <div className="h-3 rounded-full bg-white/[0.07]">
                <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(100, pct)}%` }} />
              </div>
              <span className="text-[13px] text-text-secondary">
                Gastou <span className="text-foreground font-medium">{brl(spent)}</span> de {brl(limit)} ({pct}%)
              </span>
            </div>
          ) : (
            <p className="text-[13px] text-text-secondary">Cadastre um limite para esta categoria e veja aqui quanto ainda dá para gastar.</p>
          )}

          {items.length > 0 ? (
            <ul className="flex flex-col divide-y divide-white/[0.06]">
              {visible.map(i => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate">
                    <span className="text-text-secondary font-mono text-xs mr-2">{format(parseISO(i.date), 'dd/MM')}</span>
                    {i.description}
                    {i.status !== 'paid' && <span className="text-text-secondary"> · a pagar</span>}
                  </span>
                  <span className="shrink-0 font-medium">{brl(i.amount)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-secondary">Nenhum gasto de comida à vista neste ciclo.</p>
          )}

          <div className="flex items-center justify-between gap-3 text-[13px]">
            {items.length > PREVIEW ? (
              <button onClick={() => setShowAll(v => !v)} className="text-text-secondary hover:text-foreground underline underline-offset-2 cursor-pointer">
                {showAll ? 'Mostrar menos' : `Ver os ${items.length} gastos`}
              </button>
            ) : <span />}
            <Link href="/saidas" className="text-text-secondary hover:text-foreground underline underline-offset-2">Lançar gasto</Link>
          </div>
        </>
      )}
    </section>
  );
}
