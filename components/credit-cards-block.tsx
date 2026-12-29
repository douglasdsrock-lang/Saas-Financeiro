'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CreditCard } from 'lucide-react';
import { format } from 'date-fns';
import Modal from '@/components/ui/modal';

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

interface Purchase { id: string; description: string; amount: number; date: string; category: string | null }

export interface CardOverview {
  id: string;
  name: string;
  bill: number;
  dueDate: string | null;
  dueDay: number;
  open: number;
  openDue: string;
  openStart: string;
  isPaid: boolean;
  limit: number;
  future: number;
  billItems: Purchase[];
  openItems: Purchase[];
}

/** Bloco do Início: um card por cartão só com o gasto da fatura aberta. O detalhe abre em pop-up. */
export default function CreditCardsBlock({ cards, colorOf }: { cards: CardOverview[]; colorOf: (name: string) => string }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'open' | 'bill'>('open');
  // Mantém o último cartão aberto para a janela não esvaziar durante a animação de fechar
  const [isOpen, setIsOpen] = useState(false);
  const selected = cards.find(c => c.id === selectedId);
  const isDue = (c: CardOverview) => !c.isPaid && c.bill > 0;

  const show = (c: CardOverview) => { setSelectedId(c.id); setTab('open'); setIsOpen(true); };

  return (
    <div className="card !p-5 flex flex-col gap-3 lg:col-span-2 xl:col-span-1">
      <h2 className="tag-mono flex items-center gap-2 h-9"><CreditCard className="w-3.5 h-3.5 text-accent" />Cartões de crédito</h2>
      {cards.length === 0 ? (
        <p className="text-sm text-text-secondary">
          Nenhum cartão cadastrado. <Link href="/cadastros" className="text-accent hover:underline">Cadastrar</Link>
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] text-text-secondary">Gasto nas faturas abertas</span>
            <span className="font-display font-extrabold text-[30px] leading-none tracking-tight">
              {brl(cards.reduce((sum, c) => sum + c.open, 0))}
            </span>
          </div>
          <div className="flex-1 grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-2 gap-2.5 mt-1">
            {cards.map(c => (
              <button
                key={c.id}
                onClick={() => show(c)}
                aria-label={`Abrir detalhes do cartão ${c.name}`}
                className="text-left rounded-[14px] border border-white/[0.10] hover:border-accent p-3.5 flex flex-col justify-between gap-2 min-w-0 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 text-[13px] text-text-secondary min-w-0">
                  <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: colorOf(c.name) }} />
                  <span className="truncate">{c.name}</span>
                </span>
                <span className="font-display font-semibold text-xl leading-none tracking-tight whitespace-nowrap">{brl(c.open)}</span>
                <span className={`text-xs ${isDue(c) ? 'text-danger' : 'text-text-secondary'}`}>
                  {isDue(c) ? 'Fatura do mês a pagar' : `Vence ${ddmm(c.openDue)}`}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <Modal isOpen={isOpen && !!selected} onClose={() => setIsOpen(false)} title={selected?.name ?? ''} maxWidth="max-w-lg">
        {selected && <CardDetails card={selected} tab={tab} onTab={setTab} />}
      </Modal>
    </div>
  );
}

function CardDetails({ card, tab, onTab }: { card: CardOverview; tab: 'open' | 'bill'; onTab: (t: 'open' | 'bill') => void }) {
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const items = [...(tab === 'open' ? card.openItems : card.billItems)].sort((a, b) => b.date.localeCompare(a.date));
  const listed = items.reduce((sum, i) => sum + i.amount, 0);
  const used = (card.isPaid ? 0 : card.bill) + card.future;
  const pct = card.limit > 0 ? Math.round((used / card.limit) * 100) : null;
  const billDue = card.dueDate ? ddmm(card.dueDate) : `dia ${card.dueDay}`;

  const option = (key: 'open' | 'bill', label: string, value: number, detail: string) => (
    <button
      onClick={() => onTab(key)}
      aria-pressed={tab === key}
      className={`text-left rounded-[14px] border p-3.5 flex flex-col gap-1.5 min-w-0 transition-colors cursor-pointer ${tab === key ? 'border-accent' : 'border-white/[0.10] hover:border-white/[0.25]'}`}
    >
      <span className="text-xs text-text-secondary">{label}</span>
      <span className="font-display font-semibold text-xl leading-none tracking-tight whitespace-nowrap">{brl(value)}</span>
      <span className="text-xs text-text-secondary">{detail}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-2.5">
        {option('open', 'Fatura aberta', card.open, `Desde ${ddmm(card.openStart)} · vence ${ddmm(card.openDue)}`)}
        {option('bill', 'Fatura do mês', card.bill, card.isPaid ? `Paga · venceu ${billDue}` : card.bill > 0 ? `A pagar · vence ${billDue}` : 'Sem gastos')}
      </div>

      {pct !== null && (
        <div className="flex flex-col gap-1.5">
          <div className="h-2 rounded-full bg-white/[0.07]">
            <div className={`h-full rounded-full ${pct >= 90 ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${Math.min(100, pct)}%` }} />
          </div>
          <span className="text-[13px] text-text-secondary">
            {pct}% do limite de {brl(card.limit)} em uso, com as parcelas futuras
          </span>
        </div>
      )}

      {items.length === 0 ? (
        <p className="text-sm text-text-secondary">Nenhuma compra lançada nesta fatura.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-white/[0.06]">
          {items.map(i => (
            <li key={i.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="block truncate">{i.description}</span>
                <span className="block text-xs text-text-secondary">
                  {ddmm(i.date)}{i.category ? ` · ${i.category}` : ''}{i.date > todayStr ? ' · ainda vai cair' : ''}
                </span>
              </span>
              <span className="shrink-0 font-medium">{brl(i.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      {tab === 'bill' && Math.abs(listed - card.bill) >= 0.01 && (
        <p className="text-xs text-text-secondary">
          As compras lançadas somam {brl(listed)}. O valor da fatura é o informado pelo banco.
        </p>
      )}
    </div>
  );
}
