'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { addMonths, format, subMonths } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { ArrowLeft, ChevronLeft, ChevronRight, FileDown, FileSpreadsheet, RefreshCcw } from 'lucide-react';
import SidebarLayout from '@/components/sidebar-layout';
import { supabase, getHouseholdUser } from '@/lib/supabase';
import { toast } from '@/components/toast';
import { cn } from '@/lib/utils';

// Relatório do mês: resumo, categorias e todos os lançamentos, para salvar em PDF ou planilha

type Row = {
  date: string;
  description: string;
  category: string;
  kind: 'Entrada' | 'Saída' | 'Investimento';
  detail: string;
  done: boolean;
  amount: number; // positivo entra, negativo sai
};

const brl = (n: number, decimals = 2) =>
  `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

const CAT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const CAT_OTHER = '#5D6168';

function parseMonth(v: string | null) {
  if (v && /^\d{4}-\d{2}$/.test(v)) {
    const [y, m] = v.split('-').map(Number);
    return new Date(y, m - 1, 1);
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function RelatorioContent() {
  const router = useRouter();
  const params = useSearchParams();
  const month = parseMonth(params.get('mes'));
  const monthKey = format(month, 'yyyy-MM');
  const monthTitle = format(month, "MMMM 'de' yyyy", { locale: ptBR });

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchMonth = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { user } } = await getHouseholdUser();
      if (!user) return;
      const start = `${monthKey}-01T00:00:00`;
      const next = format(addMonths(month, 1), 'yyyy-MM');
      const end = `${next}-01T00:00:00`;

      const [inc, exp, inv] = await Promise.all([
        supabase.from('incomes').select('date, description, amount, status, categories(name), people(name)')
          .eq('user_id', user.id).gte('date', start).lt('date', end),
        supabase.from('expenses').select('date, description, amount, status, payment_method, categories:category_id(name), credit_cards:credit_card_id(name)')
          .eq('user_id', user.id).gte('date', start).lt('date', end),
        supabase.from('investments').select('date, asset_name, amount, type, categories(name)')
          .eq('user_id', user.id).gte('date', start).lt('date', end),
      ]);
      if (inc.error) throw inc.error;
      if (exp.error) throw exp.error;
      if (inv.error) throw inv.error;

      const list: Row[] = [];
      (inc.data || []).forEach((i: any) => list.push({
        date: String(i.date).slice(0, 10),
        description: i.description || 'Entrada',
        category: i.categories?.name || 'Sem categoria',
        kind: 'Entrada',
        detail: i.people?.name || '',
        done: i.status !== 'pending',
        amount: Number(i.amount || 0),
      }));
      (exp.data || [])
        // O pagamento da fatura não entra: as compras do cartão já aparecem uma a uma
        .filter((e: any) => !String(e.description || '').startsWith('Pagamento Fatura'))
        .forEach((e: any) => list.push({
          date: String(e.date).slice(0, 10),
          description: e.description || 'Saída',
          category: e.categories?.name || 'Sem categoria',
          kind: 'Saída',
          detail: e.credit_cards?.name ? `Cartão ${e.credit_cards.name}` : e.payment_method || '',
          done: e.status !== 'pending',
          amount: -Number(e.amount || 0),
        }));
      (inv.data || []).forEach((v: any) => list.push({
        date: String(v.date).slice(0, 10),
        description: v.asset_name || 'Investimento',
        category: v.categories?.name || 'Investimento',
        kind: 'Investimento',
        detail: v.type === 'resgate' ? 'Resgate' : v.type === 'rendimento' ? 'Rendimento' : 'Aporte',
        done: true,
        amount: v.type === 'resgate' ? Number(v.amount || 0) : v.type === 'rendimento' ? 0 : -Number(v.amount || 0),
      }));
      list.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
      setRows(list);
    } catch (e: any) {
      toast.error(`Erro ao montar o relatório: ${e.message}`);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey]);

  useEffect(() => { fetchMonth(); }, [fetchMonth]);

  // ---------- Números ----------
  const summary = useMemo(() => {
    const sum = (f: (r: Row) => boolean) => rows.filter(f).reduce((s, r) => s + r.amount, 0);
    const incomeDone = sum(r => r.kind === 'Entrada' && r.done);
    const incomePending = sum(r => r.kind === 'Entrada' && !r.done);
    const expenseDone = -sum(r => r.kind === 'Saída' && r.done);
    const expensePending = -sum(r => r.kind === 'Saída' && !r.done);
    const invested = -sum(r => r.kind === 'Investimento');
    const yields = rows.filter(r => r.kind === 'Investimento' && r.detail === 'Rendimento').length;
    return { incomeDone, incomePending, expenseDone, expensePending, invested, yields, left: incomeDone - expenseDone - invested };
  }, [rows]);

  const byCategory = (kind: 'Entrada' | 'Saída') => {
    const map = new Map<string, number>();
    rows.filter(r => r.kind === kind).forEach(r => map.set(r.category, (map.get(r.category) || 0) + Math.abs(r.amount)));
    const list = Array.from(map.entries()).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
    const total = list.reduce((s, x) => s + x.value, 0);
    return { list, total };
  };
  const expenseCats = useMemo(() => byCategory('Saída'), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const incomeCats = useMemo(() => byCategory('Entrada'), [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Ações ----------
  const goMonth = (d: Date) => router.replace(`/relatorio?mes=${format(d, 'yyyy-MM')}`);

  const printPdf = () => {
    // Imprime no tema claro (fundo branco) e volta ao tema de antes
    const html = document.documentElement;
    const prev = html.getAttribute('data-theme');
    html.setAttribute('data-theme', 'light');
    const restore = () => {
      if (prev) html.setAttribute('data-theme', prev); else html.removeAttribute('data-theme');
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    setTimeout(() => window.print(), 50);
  };

  const downloadCsv = () => {
    const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const num = (n: number) => n.toFixed(2).replace('.', ',');
    const lines = [
      ['Data', 'Descrição', 'Categoria', 'Tipo', 'Detalhe', 'Situação', 'Valor'].join(';'),
      ...rows.map(r => {
        const [y, m, d] = r.date.split('-');
        return [
          `${d}/${m}/${y}`,
          esc(r.description),
          esc(r.category),
          r.kind,
          esc(r.detail),
          r.kind === 'Investimento' ? '' : r.done ? (r.kind === 'Entrada' ? 'Recebido' : 'Pago') : 'Pendente',
          r.kind === 'Investimento' && r.detail === 'Rendimento' ? '0' : num(r.amount),
        ].join(';');
      }),
      '',
      ['', 'Entradas recebidas', '', '', '', '', num(summary.incomeDone)].join(';'),
      ['', 'Saídas pagas', '', '', '', '', num(-summary.expenseDone)].join(';'),
      ['', 'Investido (aportes − resgates)', '', '', '', '', num(-summary.invested)].join(';'),
      ['', 'Sobra do mês', '', '', '', '', num(summary.left)].join(';'),
    ];
    // BOM para o Excel abrir os acentos certos
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `relatorio-${monthKey}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const CategoryBlock = ({ title, data, tone }: { title: string; data: { list: { name: string; value: number }[]; total: number }; tone: 'in' | 'out' }) => (
    <div className="card !p-5 flex flex-col gap-3 break-inside-avoid">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold text-lg">{title}</h2>
        <span className={cn('text-sm font-semibold', tone === 'in' ? 'text-accent' : '')}>{brl(data.total)}</span>
      </div>
      {data.list.length === 0 ? (
        <p className="text-sm text-text-secondary">Nada no mês.</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {data.list.map((c, i) => {
            const pct = data.total ? (c.value / data.total) * 100 : 0;
            const color = i < CAT_COLORS.length ? CAT_COLORS[i] : CAT_OTHER;
            return (
              <div key={c.name} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: color }} />
                    <span className="truncate">{c.name}</span>
                  </span>
                  <span className="whitespace-nowrap"><span className="font-semibold">{brl(c.value)}</span> <span className="text-text-secondary text-xs">· {pct.toFixed(0)}%</span></span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <SidebarLayout>
      <div className="flex flex-col gap-4 print:gap-3">
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="flex flex-col gap-2 min-w-0">
            <Link href="/dashboard" className="print:hidden self-start inline-flex items-center gap-1.5 text-xs text-text-secondary hover:text-foreground">
              <ArrowLeft className="w-3.5 h-3.5" /> Visão geral
            </Link>
            <span className="tag-mono">Relatório do mês</span>
            <h1 className="font-display font-semibold text-[30px] sm:text-[40px] leading-[1.04] first-letter:uppercase">{monthTitle}</h1>
            <p className="text-text-secondary text-sm">Gerado em {format(new Date(), "dd/MM/yyyy 'às' HH:mm")}</p>
          </div>
          <div className="print:hidden flex flex-wrap items-center gap-2.5">
            <div className="flex items-center glass rounded-full">
              <button onClick={() => goMonth(subMonths(month, 1))} className="w-11 h-11 flex items-center justify-center text-text-secondary hover:text-foreground cursor-pointer" aria-label="Mês anterior">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-sm font-semibold px-1 min-w-[78px] text-center capitalize">
                {format(month, 'MMM yyyy', { locale: ptBR }).replace('.', '')}
              </span>
              <button onClick={() => goMonth(addMonths(month, 1))} className="w-11 h-11 flex items-center justify-center text-text-secondary hover:text-foreground cursor-pointer" aria-label="Próximo mês">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <button onClick={downloadCsv} disabled={loading || rows.length === 0} className="btn-secondary !py-0 h-11 inline-flex items-center gap-1.5 text-sm disabled:opacity-50">
              <FileSpreadsheet className="w-4 h-4" /> Planilha
            </button>
            <button onClick={printPdf} disabled={loading} className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm disabled:opacity-50">
              <FileDown className="w-4 h-4" /> Salvar PDF
            </button>
          </div>
        </header>

        {loading ? (
          <div className="min-h-[40vh] flex items-center justify-center">
            <RefreshCcw className="w-6 h-6 text-accent animate-spin" />
          </div>
        ) : (
          <>
            {/* Resumo */}
            <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 print:grid-cols-4">
              <div className="card !p-5 flex flex-col gap-2 break-inside-avoid">
                <span className="tag-mono">Entradas recebidas</span>
                <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{brl(summary.incomeDone)}</span>
                <span className="text-xs text-text-secondary">{summary.incomePending > 0 ? `${brl(summary.incomePending)} ainda a receber` : 'Nada pendente'}</span>
              </div>
              <div className="card !p-5 flex flex-col gap-2 break-inside-avoid">
                <span className="tag-mono">Saídas pagas</span>
                <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{brl(summary.expenseDone)}</span>
                <span className="text-xs text-text-secondary">{summary.expensePending > 0 ? `${brl(summary.expensePending)} ainda a pagar` : 'Nada pendente'}</span>
              </div>
              <div className="card !p-5 flex flex-col gap-2 break-inside-avoid">
                <span className="tag-mono">Investido</span>
                <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{brl(summary.invested)}</span>
                <span className="text-xs text-text-secondary">Aportes − resgates</span>
              </div>
              <div className="card !p-5 flex flex-col gap-2 break-inside-avoid">
                <span className="tag-mono">Sobra do mês</span>
                <span className={cn('font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap', summary.left < 0 ? 'text-danger' : '')}>
                  {summary.left < 0 ? '− ' : ''}{brl(Math.abs(summary.left))}
                </span>
                <span className="text-xs text-text-secondary">Recebido − pago − investido</span>
              </div>
            </section>

            {/* Categorias */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4 print:grid-cols-2">
              <CategoryBlock title="Saídas por categoria" data={expenseCats} tone="out" />
              <CategoryBlock title="Entradas por categoria" data={incomeCats} tone="in" />
            </section>

            {/* Lançamentos */}
            <section className="card !p-5 flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-semibold text-lg">Lançamentos</h2>
                <span className="text-xs text-text-secondary">{rows.length} {rows.length === 1 ? 'item' : 'itens'}</span>
              </div>
              {rows.length === 0 ? (
                <p className="text-sm text-text-secondary py-4">Nenhum lançamento neste mês.</p>
              ) : (
                <div className="overflow-x-auto -mx-5 px-5">
                  <table className="w-full text-sm min-w-[640px]">
                    <thead>
                      <tr className="text-left text-text-secondary">
                        <th className="tag-mono !text-[10px] font-normal py-2 pr-3">Data</th>
                        <th className="tag-mono !text-[10px] font-normal py-2 pr-3">Descrição</th>
                        <th className="tag-mono !text-[10px] font-normal py-2 pr-3">Categoria</th>
                        <th className="tag-mono !text-[10px] font-normal py-2 pr-3">Tipo</th>
                        <th className="tag-mono !text-[10px] font-normal py-2 pr-3">Situação</th>
                        <th className="tag-mono !text-[10px] font-normal py-2 text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => {
                        const [, m, d] = r.date.split('-');
                        const isYield = r.kind === 'Investimento' && r.detail === 'Rendimento';
                        return (
                          <tr key={i} className="border-t border-white/[0.07] break-inside-avoid">
                            <td className="py-2 pr-3 whitespace-nowrap text-text-secondary">{d}/{m}</td>
                            <td className="py-2 pr-3">
                              <div className="font-medium">{r.description}</div>
                              {r.detail && r.kind !== 'Investimento' && <div className="text-xs text-text-secondary">{r.detail}</div>}
                            </td>
                            <td className="py-2 pr-3">{r.category}</td>
                            <td className="py-2 pr-3 whitespace-nowrap">{r.kind === 'Investimento' ? r.detail : r.kind}</td>
                            <td className="py-2 pr-3 whitespace-nowrap">
                              {r.kind === 'Investimento' ? '—' : r.done ? (r.kind === 'Entrada' ? 'Recebido' : 'Pago') : <span className="text-danger">Pendente</span>}
                            </td>
                            <td className={cn('py-2 text-right whitespace-nowrap font-semibold', r.amount > 0 && 'text-accent')}>
                              {isYield ? <span className="text-text-secondary font-normal">só atualiza o saldo</span> : <>{r.amount > 0 ? '+ ' : '− '}{brl(Math.abs(r.amount))}</>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-xs text-text-secondary">
                Compras no cartão aparecem pela data da compra; o pagamento da fatura não é somado de novo.
              </p>
            </section>
          </>
        )}
      </div>
    </SidebarLayout>
  );
}

export default function RelatorioPage() {
  return (
    <Suspense fallback={null}>
      <RelatorioContent />
    </Suspense>
  );
}
