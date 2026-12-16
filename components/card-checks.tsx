'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { toast } from '@/components/toast';
import { Check, CreditCard, Copy, ReceiptText, Trash2, Undo2 } from 'lucide-react';

// Quadro "Conferir faturas": o que a conferência diária (feita na busca do banco) achou nos cartões.
// Estorno que o app ainda contava, lançamento repetido e fatura do banco diferente do app.
// Só aparece quando tem algo; o que ela corrigiu sozinha fica 7 dias com "Desfazer".

type CardCheck = {
  id: string; kind: 'estorno' | 'duplicado' | 'fatura'; status: 'open' | 'ok' | 'fixed' | 'undone';
  title: string; detail: string | null; amount: number | null; expense_ids: string[]; removed: unknown; resolved_at: string | null;
};

const ICON = { estorno: Undo2, duplicado: Copy, fatura: ReceiptText } as const;

export default function CardChecks({ onChanged }: { onChanged?: () => void }) {
  const [list, setList] = useState<CardCheck[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 7 * 86400000).toISOString();
    const { data } = await supabase.from('card_checks')
      .select('id, kind, status, title, detail, amount, expense_ids, removed, resolved_at')
      .or(`status.eq.open,and(status.eq.fixed,removed.not.is.null,resolved_at.gte.${since})`)
      .order('created_at', { ascending: false });
    setList((data as CardCheck[]) ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (c: CardCheck, action: 'ok' | 'fix' | 'undo') => {
    if (action === 'fix') {
      const n = c.kind === 'estorno' ? c.expense_ids.length : c.expense_ids.length - 1;
      if (!window.confirm(`Tirar ${n === 1 ? '1 lançamento' : `${n} lançamentos`} do app? Fica uma cópia aqui por 7 dias para desfazer.`)) return;
    }
    setBusy(c.id);
    const { error } = await supabase.rpc('card_check_action', { p_id: c.id, p_action: action });
    setBusy(null);
    if (error) { toast.error(`Não deu: ${error.message}`); return; }
    toast.success(action === 'ok' ? 'Combinado, não aviso mais.' : action === 'fix' ? 'Pronto, tirei do app.' : 'Voltou tudo como estava.');
    await load();
    onChanged?.();
  };

  if (!list.length) return null;
  const open = list.filter(c => c.status === 'open');

  return (
    <section className="card !p-4 flex flex-col gap-3" aria-label="Conferir faturas">
      <div className="flex items-center gap-2 px-1">
        <CreditCard className="w-4 h-4 text-accent" />
        <h2 className="font-semibold text-sm">Conferir faturas</h2>
        {open.length > 0 && <span className="text-[11px] font-mono bg-danger/15 text-danger rounded-full px-2 py-0.5">{open.length}</span>}
      </div>
      <ul className="flex flex-col gap-2">
        {list.map(c => {
          const Icon = ICON[c.kind] ?? ReceiptText;
          const done = c.status === 'fixed';
          const canFix = c.status === 'open' && c.kind !== 'fatura' && c.expense_ids.length > (c.kind === 'duplicado' ? 1 : 0);
          return (
            <li key={c.id} className={cn('rounded-[16px] border p-3 flex flex-wrap items-center gap-3',
              done ? 'border-white/[0.08] bg-white/[0.02]' : 'border-danger/25 bg-danger/[0.06]')}>
              <span className={cn('w-9 h-9 rounded-full grid place-items-center shrink-0', done ? 'bg-accent/15 text-accent' : 'bg-danger/15 text-danger')}>
                {done ? <Check className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
              </span>
              <div className="flex-1 min-w-[180px]">
                <p className="text-sm font-semibold first-letter:uppercase">{c.title}</p>
                {c.detail && <p className="text-xs text-text-secondary">{c.detail}</p>}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {done ? (
                  <button disabled={busy === c.id} onClick={() => act(c, 'undo')} className="btn-secondary !py-0 h-9 text-xs inline-flex items-center gap-1.5 disabled:opacity-50">
                    <Undo2 className="w-3.5 h-3.5" /> Desfazer
                  </button>
                ) : (
                  <>
                    {canFix && (
                      <button disabled={busy === c.id} onClick={() => act(c, 'fix')} className="h-9 px-4 rounded-full text-xs font-semibold bg-accent text-on-accent hover:brightness-95 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                        <Trash2 className="w-3.5 h-3.5" /> {c.kind === 'estorno' ? (c.expense_ids.length > 1 ? 'Tirar parcelas' : 'Tirar compra') : 'Tirar repetido'}
                      </button>
                    )}
                    <button disabled={busy === c.id} onClick={() => act(c, 'ok')} className="btn-secondary !py-0 h-9 text-xs disabled:opacity-50">
                      Está certo
                    </button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
