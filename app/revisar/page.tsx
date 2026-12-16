'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, getHouseholdUser } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import SidebarLayout from '@/components/sidebar-layout';
import Modal from '@/components/ui/modal';
import BankLogo from '@/components/bank-logo';
import { toast } from '@/components/toast';
import CardChecks from '@/components/card-checks';
import {
  Check, X, RefreshCcw, Link2, ChevronDown, ChevronUp, AlertCircle, Inbox, Plus, Trash2, Undo2, Clock, Sparkles, Combine, Pencil, StickyNote,
} from 'lucide-react';

// Caixa de revisão: movimentações que vieram do banco (Open Finance / Meu Pluggy).
// O que você já confirmou antes entra sozinho (e pode ser desfeito aqui); o resto espera você conferir.

type Tx = {
  id: string; link_id: string; date: string; description: string; raw_description: string | null; amount: number;
  direction: 'out' | 'in'; method: string | null; counterpart: string | null; installment_number: number | null;
  installments_total: number | null; purchase_date: string | null; group_key: string | null; state: string;
  reason: string | null; category_id: string | null; person_id: string | null; pending: boolean;
  expense_id: string | null; income_id: string | null;
  recurring_bill_id: string | null; recurring_income_id: string | null;
  auto_launched?: boolean; created_ids?: string[] | null;
};
type Link = {
  id: string; source_id: string; kind: 'BANK' | 'CREDIT'; name: string; number: string | null; owner: string | null;
  bank_id: string | null; credit_card_id: string | null; person_id: string | null; ignored: boolean;
};
type Source = {
  id: string; label: string; person_id: string | null; client_id_hint: string; secret_created_on: string;
  item_ids: string[]; sync_from: string; last_sync_at: string | null; last_error: string | null;
};

const brl = (n: number, decimals = 2) =>
  `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
const ddmm = (d: string) => { const [y, m, dd] = d.slice(0, 10).split('-'); return `${dd}/${m}/${y.slice(2)}`; };
const addMonths = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(dd, last))).toISOString().slice(0, 10);
};
const daysSince = (d: string) => Math.floor((Date.now() - Date.parse(d)) / 86400000);
const fieldClass = 'h-9 bg-white/[0.04] border border-white/[0.10] rounded-full px-3 text-sm text-foreground focus:outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20 transition-all cursor-pointer min-w-0';

function paymentMethodFor(t: Tx, link?: Link) {
  if (link?.kind === 'CREDIT') return 'Cartão de Crédito';
  const m = (t.method || '').toUpperCase();
  if (m === 'PIX' || m === 'TED' || m === 'DOC') return 'Pix';
  if (m === 'BOLETO' || m.includes('CONVENIO')) return 'Boleto';
  if (/d[eé]bito|compra/i.test(t.raw_description || '')) return 'Cartão de Débito';
  return 'Pix';
}

export default function RevisarPage() {
  const [items, setItems] = useState<Tx[]>([]);
  const [hidden, setHidden] = useState<Tx[]>([]);
  const [autoDone, setAutoDone] = useState<Tx[]>([]);
  const [showAuto, setShowAuto] = useState(false);
  const [matchFor, setMatchFor] = useState<Tx | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [banks, setBanks] = useState<any[]>([]);
  const [cards, setCards] = useState<any[]>([]);
  const [rBills, setRBills] = useState<any[]>([]);
  const [rIncomes, setRIncomes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [edits, setEdits] = useState<Record<string, Partial<Tx>>>({});
  // Observação de cada lançamento (undefined = campo fechado)
  const [obs, setObs] = useState<Record<string, string | undefined>>({});
  const [showHidden, setShowHidden] = useState(false);
  const [connOpen, setConnOpen] = useState(false);

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 45 * 86400000).toISOString();
    const [tx, hid, ln, src, cat, ppl, bk, cc, rb, ri, au] = await Promise.all([
      supabase.from('bank_transactions').select('*').eq('state', 'new').order('date', { ascending: false }),
      supabase.from('bank_transactions').select('*').eq('state', 'auto').order('date', { ascending: false }).limit(200),
      supabase.from('bank_links').select('*').order('created_at'),
      supabase.rpc('pluggy_sources'),
      supabase.from('categories').select('id, name, type').order('name'),
      supabase.from('people').select('id, name').order('name'),
      supabase.from('banks').select('id, name, color, person_id').order('name'),
      supabase.from('credit_cards').select('id, name, bank, bank_id, holder_id').order('name'),
      supabase.from('recurring_bills').select('id, name, amount, payment_method, category_id, responsible_id').eq('active', true).order('name'),
      supabase.from('recurring_incomes').select('id, name, amount, category_id, person_id').eq('active', true).order('name'),
      supabase.from('bank_transactions').select('*').eq('auto_launched', true).gte('created_at', since).order('date', { ascending: false }).limit(150),
    ]);
    if (tx.error) toast.error(`Erro ao carregar: ${tx.error.message}`);
    setItems((tx.data as Tx[]) ?? []);
    setHidden((hid.data as Tx[]) ?? []);
    setLinks((ln.data as Link[]) ?? []);
    setSources((src.data as Source[]) ?? []);
    setCategories(cat.data ?? []);
    setPeople(ppl.data ?? []);
    setBanks(bk.data ?? []);
    setCards(cc.data ?? []);
    setRBills((rb.data ?? []).filter((b: any) => !/cart[aã]o de cr[eé]dito/i.test(b.payment_method || '')));
    setRIncomes(ri.data ?? []);
    setAutoDone((au.data as Tx[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const linkById = useMemo(() => new Map(links.map(l => [l.id, l])), [links]);
  const bankById = useMemo(() => new Map(banks.map(b => [b.id, b])), [banks]);
  const cardById = useMemo(() => new Map(cards.map(c => [c.id, c])), [cards]);
  // O que a pessoa escolheu vale mesmo quando é "vazio" (ex.: "Não é conta fixa"); só cai na sugestão se nada foi mexido
  const val = <K extends keyof Tx>(t: Tx, k: K): Tx[K] => {
    const e = edits[t.id];
    return (e && k in e ? e[k] : t[k]) as Tx[K];
  };
  const setEdit = (id: string, patch: Partial<Tx>) => setEdits(e => ({ ...e, [id]: { ...e[id], ...patch } }));

  const accountLabel = (l?: Link) => {
    if (!l) return 'Conta';
    if (l.kind === 'CREDIT') return l.credit_card_id ? `Cartão ${cardById.get(l.credit_card_id)?.name ?? ''}` : `Cartão ${l.name}${l.number ? ` ${l.number}` : ''}`;
    const b = l.bank_id ? bankById.get(l.bank_id)?.name : null;
    // Duas contas no mesmo banco (pessoal e MEI): mostra o final do número
    const twin = links.some(o => o.id !== l.id && o.kind === 'BANK' && o.bank_id && o.bank_id === l.bank_id);
    const tail = twin && l.number ? ` ·${l.number.replace(/\D/g, '').slice(-4)}` : '';
    return `Conta ${b ?? l.name}${tail}`;
  };
  const logoName = (l?: Link) => {
    if (!l) return null;
    if (l.bank_id) return bankById.get(l.bank_id)?.name ?? l.name;
    if (l.credit_card_id) return cardById.get(l.credit_card_id)?.bank ?? l.name;
    return l.name;
  };

  const sync = async (quiet = false) => {
    setSyncing(true);
    try {
      const { data, error } = await supabase.functions.invoke('pluggy-sync', { body: {} });
      if (error) throw error;
      await load();
      if (data?.errors?.length) toast.error(data.errors.join(' · '));
      else if (!quiet) {
        const parts = [
          data?.fresh ? `${data.fresh} para conferir` : '',
          data?.auto ? `${data.auto} ${data.auto === 1 ? 'lançado sozinho' : 'lançados sozinhos'}` : '',
        ].filter(Boolean);
        toast.success(parts.length ? `Do banco: ${parts.join(' · ')}.` : 'Nada novo no banco por enquanto.');
      }
    } catch (e: any) {
      toast.error(`Não consegui buscar no banco: ${e?.message ?? e}`);
    } finally {
      setSyncing(false);
    }
  };

  const confirm = async (t: Tx, silent = false) => {
    const link = linkById.get(t.link_id);
    const recurring_bill_id = t.direction === 'out' ? val(t, 'recurring_bill_id') : null;
    const recurring_income_id = t.direction === 'in' ? val(t, 'recurring_income_id') : null;
    const rec = recurring_bill_id ? rBills.find(b => b.id === recurring_bill_id) : recurring_income_id ? rIncomes.find(i => i.id === recurring_income_id) : null;
    const typed = edits[t.id]?.description !== undefined;
    // Conta/receita fixa: mesmo nome que o Dashboard usa ao dar baixa
    const description = rec && !typed ? `${t.direction === 'out' ? 'Pagamento' : 'Recebimento'}: ${rec.name}` : ((val(t, 'description') || '').trim() || t.description);
    const category_id = val(t, 'category_id');
    const person_id = val(t, 'person_id');
    const note = (obs[t.id] || '').trim();
    const notes = note ? `${note}\n[Open Finance]` : '[Open Finance]';
    if (!category_id) { if (!silent) toast.info('Escolha a categoria antes de lançar.'); return false; }
    if (link?.kind === 'CREDIT' && !link.credit_card_id) {
      if (!silent) { toast.info(`Diga a qual cartão do app o "${link.name}" corresponde.`); setConnOpen(true); }
      return false;
    }
    setBusy(b => ({ ...b, [t.id]: true }));
    try {
      const { data: { user } } = await getHouseholdUser();
      if (!user) throw new Error('Sessão expirada.');
      const patch: any = { state: 'done', reviewed_at: new Date().toISOString(), description, category_id, person_id, recurring_bill_id, recurring_income_id };
      if (t.direction === 'out') {
        const method = paymentMethodFor(t, link);
        const base = {
          category_id, person_id, payment_method: method,
          credit_card_id: method === 'Cartão de Crédito' ? link?.credit_card_id ?? null : null,
          bank_id: link?.bank_id ?? null, is_fixed: !!recurring_bill_id, recurring_bill_id, status: 'paid', notes, user_id: user.id,
        };
        const payloads = [];
        if (t.installments_total && t.installments_total > 1) {
          // Lança desta parcela até a última, como o formulário de Saídas faz
          const start = t.installment_number || 1;
          const from = t.purchase_date || t.date;
          for (let i = start; i <= t.installments_total; i++) {
            payloads.push({ ...base, description: `${description} (${i}/${t.installments_total})`, amount: Number(t.amount), date: `${addMonths(from, i - 1)}T12:00:00` });
          }
        } else {
          payloads.push({ ...base, description, amount: Number(t.amount), date: `${t.date}T12:00:00` });
        }
        const { data, error } = await supabase.from('expenses').insert(payloads).select('id');
        if (error) throw error;
        patch.expense_id = data?.[0]?.id ?? null;
      } else {
        const { data, error } = await supabase.from('incomes').insert([{
          description, amount: Number(t.amount), date: `${t.date}T12:00:00`, category_id, person_id,
          bank_id: link?.bank_id ?? null, recurring_income_id, status: 'paid', notes, user_id: user.id,
        }]).select('id');
        if (error) throw error;
        patch.income_id = data?.[0]?.id ?? null;
      }
      const { error: upErr } = await supabase.from('bank_transactions').update(patch).eq('id', t.id);
      if (upErr) throw upErr;
      setItems(list => list.filter(x => x.id !== t.id));
      if (!silent) toast.success(t.direction === 'out' ? 'Saída lançada.' : 'Entrada lançada.');
      return true;
    } catch (e: any) {
      toast.error(`Erro ao lançar: ${e?.message ?? e}`);
      return false;
    } finally {
      setBusy(b => ({ ...b, [t.id]: false }));
    }
  };

  const ignore = async (t: Tx) => {
    setBusy(b => ({ ...b, [t.id]: true }));
    const { error } = await supabase.from('bank_transactions').update({ state: 'ignored', reviewed_at: new Date().toISOString() }).eq('id', t.id);
    setBusy(b => ({ ...b, [t.id]: false }));
    if (error) return toast.error(`Erro: ${error.message}`);
    setItems(list => list.filter(x => x.id !== t.id));
  };

  const restore = async (t: Tx) => {
    const { error } = await supabase.from('bank_transactions').update({ state: 'new', reason: null }).eq('id', t.id);
    if (error) return toast.error(`Erro: ${error.message}`);
    setHidden(list => list.filter(x => x.id !== t.id));
    setItems(list => [t, ...list].sort((a, b) => b.date.localeCompare(a.date)));
  };

  // Desfaz um lançamento automático: apaga o que foi criado e devolve para a revisão
  const undoAuto = async (t: Tx) => {
    if (!window.confirm(`Desfazer "${t.description}"? O lançamento sai do app e a movimentação volta para você conferir.`)) return;
    setBusy(b => ({ ...b, [t.id]: true }));
    try {
      const ids = (t.created_ids?.length ? t.created_ids : [t.expense_id || t.income_id]).filter(Boolean) as string[];
      if (ids.length) {
        const { error } = await supabase.from(t.direction === 'out' ? 'expenses' : 'incomes').delete().in('id', ids);
        if (error) throw error;
      }
      const back = { state: 'new', auto_launched: false, created_ids: null, expense_id: null, income_id: null, reviewed_at: null };
      const { error } = await supabase.from('bank_transactions').update(back).eq('id', t.id);
      if (error) throw error;
      setAutoDone(list => list.filter(x => x.id !== t.id));
      setItems(list => [{ ...t, ...back } as Tx, ...list].sort((a, b) => b.date.localeCompare(a.date)));
      toast.success('Desfeito. Está de volta na lista para conferir.');
    } catch (e: any) {
      toast.error(`Não consegui desfazer: ${e?.message ?? e}`);
    } finally {
      setBusy(b => ({ ...b, [t.id]: false }));
    }
  };

  const ready = items.filter(t => val(t, 'category_id') && !(linkById.get(t.link_id)?.kind === 'CREDIT' && !linkById.get(t.link_id)?.credit_card_id));
  const confirmAll = async () => {
    let n = 0;
    for (const t of ready) if (await confirm(t, true)) n++;
    toast.success(`${n} ${n === 1 ? 'lançamento feito' : 'lançamentos feitos'}.`);
  };

  const unmapped = links.filter(l => !l.ignored && (l.kind === 'CREDIT' ? !l.credit_card_id : !l.bank_id));
  const withError = sources.filter(s => s.last_error);
  const secretSoon = sources.filter(s => daysSince(s.secret_created_on) >= 165);
  const outTotal = items.filter(t => t.direction === 'out').reduce((s, t) => s + Number(t.amount) * (t.installments_total && t.installments_total > 1 ? (t.installments_total - (t.installment_number || 1) + 1) : 1), 0);
  const lastSync = sources.map(s => s.last_sync_at).filter(Boolean).sort().pop();

  // Agrupa por dia
  const byDay = useMemo(() => {
    const m = new Map<string, Tx[]>();
    for (const t of items) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return Array.from(m.entries());
  }, [items]);

  return (
    <SidebarLayout>
      <div className="flex flex-col gap-4 max-w-[1100px]">
        {/* Cabeçalho */}
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex flex-col gap-2 min-w-0">
            <span className="self-start inline-flex items-center gap-2 font-mono text-xs uppercase text-text-secondary border border-white/[0.16] rounded-full px-3 py-1">
              <span className="w-[7px] h-[7px] bg-accent rounded-[2px]" />
              Revisar
            </span>
            <h1 className="font-display font-semibold text-[30px] sm:text-[40px] leading-[1.04]">
              {loading ? (
                <span className="skeleton inline-block align-middle w-[min(320px,70vw)] h-[0.85em] rounded-[12px]" aria-label="Carregando" />
              ) : sources.length === 0 ? 'Conecte seu banco.' : items.length === 0 ? (
                <>Tudo em dia <span className="text-accent">✓</span></>
              ) : (
                <><span className="text-accent font-extrabold">{items.length}</span> {items.length === 1 ? 'lançamento' : 'lançamentos'} para conferir.</>
              )}
            </h1>
            <p className="text-text-secondary text-sm">
              Vêm do banco pelo Open Finance. O que você já confirmou antes entra sozinho; o resto espera você aqui.
              {lastSync && <> Última busca: {new Date(lastSync).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.</>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setConnOpen(true)} className="btn-secondary !py-0 h-11 inline-flex items-center gap-1.5 text-sm">
              <Link2 className="w-4 h-4" /> Conexões
            </button>
            {sources.length > 0 && (
              <button onClick={() => sync()} disabled={syncing} className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm disabled:opacity-60">
                <RefreshCcw className={cn('w-4 h-4', syncing && 'animate-spin')} /> {syncing ? 'Buscando…' : 'Buscar agora'}
              </button>
            )}
          </div>
        </header>

        {/* Avisos */}
        {[...withError.map(s => ({ key: `e-${s.id}`, text: `${s.label}: ${s.last_error}` })),
          ...secretSoon.map(s => ({ key: `s-${s.id}`, text: `${s.label}: o Client Secret da Pluggy vence em ${Math.max(0, 180 - daysSince(s.secret_created_on))} dias. Gere outro no painel da Pluggy e cole em Conexões.` })),
          ...(unmapped.length ? [{ key: 'map', text: `${unmapped.length === 1 ? 'Uma conta do banco ainda não está ligada' : `${unmapped.length} contas do banco ainda não estão ligadas`} a um banco ou cartão do app.` }] : []),
        ].map(a => (
          <button key={a.key} onClick={() => setConnOpen(true)} className="text-left bg-danger/10 border border-danger/20 p-3.5 rounded-[18px] flex items-center gap-3 text-danger text-sm cursor-pointer">
            <AlertCircle className="w-5 h-5 shrink-0" /> <span className="flex-1">{a.text}</span> <span className="underline shrink-0">Resolver</span>
          </button>
        ))}

        {/* Conferência diária das faturas (só aparece quando achou algo) */}
        <CardChecks key={lastSync ?? 'x'} onChanged={load} />

        {/* Estado vazio: sem conexão */}
        {!loading && sources.length === 0 && (
          <div className="card !p-6 flex flex-col gap-3 items-start">
            <Inbox className="w-8 h-8 text-accent" />
            <p className="font-semibold text-lg">Ligue o Meu Pluggy para as movimentações chegarem sozinhas.</p>
            <p className="text-sm text-text-secondary">Depois de conectar, todo dia de manhã o app busca o que entrou e saiu nas suas contas e cartões, e você só confere aqui.</p>
            <button onClick={() => setConnOpen(true)} className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm"><Plus className="w-4 h-4" /> Adicionar conexão</button>
          </div>
        )}

        {/* Barra de ação */}
        {items.length > 0 && (
          <div className="card !p-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-text-secondary px-2">
              Saídas somando <b className="text-foreground">{brl(outTotal)}</b>{' '}
              {ready.length < items.length && <>· {items.length - ready.length} sem categoria</>}
            </span>
            <button onClick={confirmAll} disabled={!ready.length} className="btn-primary !py-0 h-10 inline-flex items-center gap-1.5 text-sm disabled:opacity-50">
              <Check className="w-4 h-4" /> Lançar {ready.length === items.length ? 'todos' : `os ${ready.length} com categoria`}
            </button>
          </div>
        )}

        {/* Lista */}
        {byDay.map(([day, list]) => (
          <section key={day} className="flex flex-col gap-2">
            <h3 className="tag-mono px-1">{ddmm(day)}</h3>
            {list.map(t => {
              const link = linkById.get(t.link_id);
              const out = t.direction === 'out';
              const cats = categories.filter(c => (out ? c.type === 'expense' : c.type === 'income'));
              const multi = t.installments_total && t.installments_total > 1;
              const remaining = multi ? t.installments_total! - (t.installment_number || 1) + 1 : 1;
              return (
                <div key={t.id} className={cn('card !p-3.5 sm:!p-4 flex flex-col gap-3', busy[t.id] && 'opacity-60 pointer-events-none')}>
                  <div className="flex items-start gap-3">
                    <BankLogo name={logoName(link)} size={38} className="mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <label className="group inline-flex max-w-full items-center gap-1.5 -mx-1 px-1 py-0.5 rounded-lg hover:bg-white/[0.04] focus-within:bg-white/[0.06] cursor-text" title="Toque para trocar o nome">
                        <input
                          value={val(t, 'description') ?? ''}
                          onChange={e => setEdit(t.id, { description: e.target.value })}
                          size={Math.max(6, (val(t, 'description') ?? '').length)}
                          className="min-w-0 max-w-full bg-transparent font-semibold text-[15px] focus:outline-none [field-sizing:content]"
                          aria-label="Nome do lançamento"
                        />
                        <Pencil className="w-3.5 h-3.5 shrink-0 text-text-secondary opacity-60 group-hover:opacity-100" />
                      </label>
                      <p className="text-xs text-text-secondary flex flex-wrap gap-x-2 gap-y-0.5 mt-0.5">
                        <span>{accountLabel(link)}</span>
                        {multi && <span>· parcela {t.installment_number}/{t.installments_total} — lança {remaining === 1 ? 'a última' : `as ${remaining} restantes`}</span>}
                        {t.counterpart && !t.description.includes(t.counterpart) && <span>· {t.counterpart}</span>}
                        {t.pending && <span className="inline-flex items-center gap-1 text-amber-500"><Clock className="w-3 h-3" />ainda processando no banco</span>}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={cn('font-display font-semibold text-[17px] whitespace-nowrap', out ? 'text-danger' : 'text-accent')}>
                        {out ? '−' : '+'} {multi ? `${remaining}× ` : ''}{brl(Number(t.amount))}
                      </p>
                      {multi && <p className="text-[11px] text-text-secondary">total {brl(Number(t.amount) * remaining)}</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={val(t, 'category_id') ?? ''}
                      onChange={e => setEdit(t.id, { category_id: e.target.value || null })}
                      className={cn(fieldClass, 'flex-1 sm:flex-none sm:w-52', !val(t, 'category_id') && 'border-amber-500/60')}
                      aria-label="Categoria"
                    >
                      <option value="">Categoria…</option>
                      {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <select
                      value={val(t, 'person_id') ?? ''}
                      onChange={e => setEdit(t.id, { person_id: e.target.value || null })}
                      className={cn(fieldClass, 'w-32 sm:w-36')}
                      aria-label="Pessoa"
                    >
                      <option value="">Pessoa…</option>
                      {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    {link?.kind !== 'CREDIT' && (out ? rBills : rIncomes).length > 0 && (() => {
                      const field = out ? 'recurring_bill_id' : 'recurring_income_id';
                      const list = out ? rBills : rIncomes;
                      const current = val(t, field) ?? '';
                      return (
                        <select
                          value={current}
                          onChange={e => {
                            const r = list.find((x: any) => x.id === e.target.value);
                            setEdit(t.id, { [field]: e.target.value || null, ...(r?.category_id ? { category_id: r.category_id } : {}), ...((out ? r?.responsible_id : r?.person_id) ? { person_id: out ? r.responsible_id : r.person_id } : {}) } as Partial<Tx>);
                          }}
                          className={cn(fieldClass, 'flex-1 sm:flex-none sm:w-48', current && 'border-accent/50 text-accent')}
                          aria-label={out ? 'Conta fixa' : 'Receita fixa'}
                          title={out ? 'Se for uma conta fixa, ela some do "a pagar" do Dashboard' : 'Se for uma receita fixa, ela some do "a receber" do Dashboard'}
                        >
                          <option value="">{out ? 'Não é conta fixa' : 'Não é receita fixa'}</option>
                          {list.map((x: any) => <option key={x.id} value={x.id}>{out ? 'Conta fixa' : 'Receita fixa'}: {x.name} ({brl(Number(x.amount), 0)})</option>)}
                        </select>
                      );
                    })()}
                    <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
                      {obs[t.id] === undefined && (
                        <button onClick={() => setObs(o => ({ ...o, [t.id]: '' }))} className="h-9 px-3.5 rounded-full text-sm text-text-secondary hover:text-foreground hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer" title="Escrever uma observação que vai junto com o lançamento">
                          <StickyNote className="w-4 h-4" /> Observação
                        </button>
                      )}
                      <button onClick={() => setMatchFor(t)} className="h-9 px-3.5 rounded-full text-sm text-text-secondary hover:text-foreground hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer" title={out ? 'Esse pagamento quitou saídas que já estão no app' : 'Esse dinheiro pagou entradas que já estão no app (ex.: dois freelas pagos juntos)'}>
                        <Combine className="w-4 h-4" /> Já está no app
                      </button>
                      <button onClick={() => ignore(t)} className="h-9 px-3.5 rounded-full text-sm text-text-secondary hover:text-foreground hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer" title={out ? 'Não é gasto (transferência, reembolso…)' : 'Não é receita (transferência, devolução…)'}>
                        <X className="w-4 h-4" /> Ignorar
                      </button>
                      <button onClick={() => confirm(t)} className="h-9 px-4 rounded-full text-sm font-semibold bg-accent text-on-accent hover:brightness-95 inline-flex items-center gap-1.5 cursor-pointer">
                        <Check className="w-4 h-4" /> {out ? 'Lançar saída' : 'Lançar entrada'}
                      </button>
                    </div>
                  </div>
                  {obs[t.id] !== undefined && (
                    <div className="flex items-center gap-2">
                      <StickyNote className="w-4 h-4 shrink-0 text-text-secondary" />
                      <input
                        autoFocus={!obs[t.id]}
                        value={obs[t.id] ?? ''}
                        onChange={e => setObs(o => ({ ...o, [t.id]: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Escape' && !obs[t.id]) setObs(o => { const n = { ...o }; delete n[t.id]; return n; }); }}
                        placeholder="Observação (ex.: presente da Ale, dividido com a mãe…)"
                        className={cn(fieldClass, 'flex-1')}
                        aria-label="Observação"
                      />
                      <button onClick={() => setObs(o => { const n = { ...o }; delete n[t.id]; return n; })} className="h-9 w-9 shrink-0 rounded-full text-text-secondary hover:text-foreground hover:bg-white/[0.06] inline-flex items-center justify-center cursor-pointer" aria-label="Tirar observação">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        ))}

        {/* Lançados sozinhos */}
        {autoDone.length > 0 && (
          <div className="card !p-3">
            <button onClick={() => setShowAuto(s => !s)} className="w-full flex items-center justify-between px-2 py-1 text-sm cursor-pointer">
              <span className="inline-flex items-center gap-2"><Sparkles className="w-4 h-4 text-accent" />
                <span><b>{autoDone.length}</b> {autoDone.length === 1 ? 'lançado sozinho' : 'lançados sozinhos'} nos últimos 45 dias <span className="text-text-secondary">(coisas que você já tinha confirmado antes)</span></span>
              </span>
              {showAuto ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showAuto && (
              <ul className="mt-2 divide-y divide-white/[0.06]">
                {autoDone.map(t => (
                  <li key={t.id} className={cn('flex items-center gap-3 px-2 py-2.5 text-sm', busy[t.id] && 'opacity-60 pointer-events-none')}>
                    <span className="font-mono text-xs text-text-secondary w-16 shrink-0">{ddmm(t.date)}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block truncate">{t.description}</span>
                      <span className="block text-xs text-text-secondary">{categories.find(c => c.id === t.category_id)?.name ?? 'Sem categoria'} · {accountLabel(linkById.get(t.link_id))}</span>
                    </span>
                    <span className={cn('whitespace-nowrap', t.direction === 'out' ? 'text-danger' : 'text-accent')}>{t.direction === 'out' ? '−' : '+'} {brl(Number(t.amount))}</span>
                    <button onClick={() => undoAuto(t)} className="h-8 px-3 rounded-full text-xs text-text-secondary hover:text-foreground hover:bg-white/[0.06] inline-flex items-center gap-1 cursor-pointer" title="Apagar o lançamento e trazer de volta para conferir">
                      <Undo2 className="w-3.5 h-3.5" /> Desfazer
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Escondidos automaticamente */}
        {hidden.length > 0 && (
          <div className="card !p-3">
            <button onClick={() => setShowHidden(s => !s)} className="w-full flex items-center justify-between px-2 py-1 text-sm text-text-secondary cursor-pointer">
              <span>{hidden.length} {hidden.length === 1 ? 'movimentação escondida' : 'movimentações escondidas'} automaticamente (fatura, transferências entre vocês, já lançadas…)</span>
              {showHidden ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showHidden && (
              <ul className="mt-2 divide-y divide-white/[0.06]">
                {hidden.map(t => (
                  <li key={t.id} className="flex items-center gap-3 px-2 py-2.5 text-sm">
                    <span className="font-mono text-xs text-text-secondary w-16 shrink-0">{ddmm(t.date)}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block truncate">{t.description}{t.installment_number ? ` (${t.installment_number}/${t.installments_total})` : ''}</span>
                      <span className="block text-xs text-text-secondary">{t.reason} · {accountLabel(linkById.get(t.link_id))}</span>
                    </span>
                    <span className={cn('whitespace-nowrap', t.direction === 'out' ? 'text-danger' : 'text-accent')}>{t.direction === 'out' ? '−' : '+'} {brl(Number(t.amount))}</span>
                    {t.reason !== 'Já estava lançado' && t.reason !== 'Outra parcela da mesma compra' && (
                      <button onClick={() => restore(t)} className="p-2 rounded-full hover:bg-white/[0.06] text-text-secondary hover:text-foreground cursor-pointer" title="Trazer para revisão">
                        <Undo2 className="w-4 h-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <MatchModal
        t={matchFor}
        link={matchFor ? linkById.get(matchFor.link_id) : undefined}
        categories={categories}
        defaultCategory={matchFor ? val(matchFor, 'category_id') : null}
        defaultPerson={matchFor ? val(matchFor, 'person_id') : null}
        onClose={() => setMatchFor(null)}
        onDone={(id) => { setItems(list => list.filter(x => x.id !== id)); setMatchFor(null); load(); }}
      />

      <Connections
        open={connOpen}
        onClose={() => setConnOpen(false)}
        sources={sources}
        links={links}
        people={people}
        banks={banks}
        cards={cards}
        onChanged={async (resync) => { await load(); if (resync) await sync(true); }}
      />
    </SidebarLayout>
  );
}

// ---------------- Já está no app: um pagamento que quitou lançamentos existentes ----------------
type Entry = { id: string; description: string; amount: number; date: string; status: string | null };
function MatchModal({ t, link, categories, defaultCategory, defaultPerson, onClose, onDone }: {
  t: Tx | null; link?: Link; categories: any[]; defaultCategory: string | null; defaultPerson: string | null;
  onClose: () => void; onDone: (id: string) => void;
}) {
  const [list, setList] = useState<Entry[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [extraCat, setExtraCat] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const out = t?.direction === 'out';
  const table = out ? 'expenses' : 'incomes';

  useEffect(() => {
    if (!t) return;
    setPicked(new Set()); setExtraCat(defaultCategory ?? ''); setLoading(true);
    (async () => {
      const from = addMonths(t.date, -4), to = addMonths(t.date, 2);
      const sel = 'id, description, amount, date, status' + (out ? ', payment_method' : '');
      const [pend, near, used] = await Promise.all([
        supabase.from(table).select(sel).eq('status', 'pending'),
        supabase.from(table).select(sel).gte('date', from).lte('date', to),
        supabase.from('bank_transactions').select(out ? 'expense_id' : 'income_id').not(out ? 'expense_id' : 'income_id', 'is', null),
      ]);
      const taken = new Set(((used.data as any[]) ?? []).map(r => r.expense_id || r.income_id));
      const seen = new Set<string>();
      const all = [...((pend.data as any[]) ?? []), ...((near.data as any[]) ?? [])].filter(e => {
        if (seen.has(e.id) || taken.has(e.id)) return false;
        seen.add(e.id);
        if (out && /cart[aã]o de cr[eé]dito/i.test(e.payment_method || '')) return false; // compras no cartão não saem da conta
        return Number(e.amount) <= Number(t.amount) + 0.01;
      }).map(e => ({ ...e, date: String(e.date).slice(0, 10), amount: Number(e.amount) }));
      const target = Number(t.amount);
      all.sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1)
        || Math.abs(a.amount - target) - Math.abs(b.amount - target)
        || Math.abs(Date.parse(a.date) - Date.parse(t.date)) - Math.abs(Date.parse(b.date) - Date.parse(t.date)));
      setList(all.slice(0, 40));
      setLoading(false);
    })();
  }, [t, out, table, defaultCategory]);

  if (!t) return null;
  const total = list.filter(e => picked.has(e.id)).reduce((s, e) => s + e.amount, 0);
  const diff = Math.round((Number(t.amount) - total) * 100) / 100;
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const cats = categories.filter(c => c.type === (out ? 'expense' : 'income'));

  const save = async () => {
    if (!picked.size) return toast.info('Marque o que esse valor pagou.');
    if (diff < -0.009) return toast.info('Os marcados passam do valor que veio do banco.');
    if (diff > 0.009 && !extraCat) return toast.info('Escolha a categoria da diferença.');
    setSaving(true);
    try {
      const { data: { user } } = await getHouseholdUser();
      if (!user) throw new Error('Sessão expirada.');
      const ids = Array.from(picked);
      const patch: any = { status: 'paid', date: `${t.date}T12:00:00`, bank_id: link?.bank_id ?? null };
      if (!out) patch.received = true;
      const { error } = await supabase.from(table).update(patch).in('id', ids);
      if (error) throw error;
      if (diff > 0.009) {
        const extra: any = {
          user_id: user.id, description: `${t.description} (diferença)`, amount: diff, date: `${t.date}T12:00:00`,
          category_id: extraCat, person_id: defaultPerson, bank_id: link?.bank_id ?? null, status: 'paid', notes: '[Open Finance]',
        };
        if (out) Object.assign(extra, { payment_method: 'Pix', is_fixed: false });
        else extra.received = true;
        const { error: e2 } = await supabase.from(table).insert([extra]);
        if (e2) throw e2;
      }
      const { error: e3 } = await supabase.from('bank_transactions').update({
        state: 'auto', reason: 'Já estava lançado', reviewed_at: new Date().toISOString(),
        ...(out ? { expense_id: ids[0] } : { income_id: ids[0] }),
      }).eq('id', t.id);
      if (e3) throw e3;
      toast.success(ids.length > 1 ? `Juntado: ${ids.length} lançamentos marcados como ${out ? 'pagos' : 'recebidos'}.` : `Marcado como ${out ? 'pago' : 'recebido'}.`);
      onDone(t.id);
    } catch (e: any) {
      toast.error(`Erro: ${e?.message ?? e}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={!!t} onClose={onClose} title="Já está no app" maxWidth="max-w-xl">
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-text-secondary">
          <b className="text-foreground">{t.description}</b> · {ddmm(t.date)} · <b className={out ? 'text-danger' : 'text-accent'}>{brl(Number(t.amount))}</b><br />
          Marque {out ? 'as saídas' : 'as entradas'} que esse valor {out ? 'pagou' : 'pagou de uma vez'}. Elas ficam {out ? 'pagas' : 'recebidas'} nesta data e nesta conta.
        </p>
        {loading ? <div className="skeleton h-40 rounded-2xl" /> : list.length === 0 ? (
          <p className="text-text-secondary">Nada parecido no app. Use “Lançar” para criar o lançamento.</p>
        ) : (
          <ul className="flex flex-col gap-1.5 max-h-[45vh] overflow-y-auto pr-1">
            {list.map(e => (
              <li key={e.id}>
                <label className={cn('flex items-center gap-3 rounded-2xl border px-3 py-2.5 cursor-pointer', picked.has(e.id) ? 'border-accent/60 bg-accent/[0.06]' : 'border-white/[0.08] hover:bg-white/[0.03]')}>
                  <input type="checkbox" checked={picked.has(e.id)} onChange={() => toggle(e.id)} className="accent-[var(--accent)]" />
                  <span className="flex-1 min-w-0">
                    <span className="block truncate">{e.description}</span>
                    <span className="block text-xs text-text-secondary">{ddmm(e.date)}{e.status === 'pending' ? ' · pendente' : ''}</span>
                  </span>
                  <span className="whitespace-nowrap font-medium">{brl(e.amount)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <div className="rounded-2xl bg-white/[0.04] px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span>Marcado: <b>{brl(total)}</b> de {brl(Number(t.amount))}</span>
          {picked.size > 0 && diff < -0.009 && <span className="text-danger">passou {brl(-diff)} do valor do banco</span>}
          {picked.size > 0 && diff > 0.009 && (
            <span className="flex flex-wrap items-center gap-2">
              <span>sobra <b>{brl(diff)}</b>, que vira um lançamento extra em</span>
              <select value={extraCat} onChange={e => setExtraCat(e.target.value)} className={cn(fieldClass, 'w-44', !extraCat && 'border-amber-500/60')} aria-label="Categoria da diferença">
                <option value="">Categoria…</option>
                {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </span>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-secondary !py-2.5">Voltar</button>
          <button onClick={save} disabled={saving || !picked.size} className="btn-primary !py-2.5 disabled:opacity-60">{saving ? 'Salvando…' : 'Confirmar'}</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------- Conexões (Meu Pluggy) ----------------
function Connections({ open, onClose, sources, links, people, banks, cards, onChanged }: {
  open: boolean; onClose: () => void; sources: Source[]; links: Link[]; people: any[]; banks: any[]; cards: any[];
  onChanged: (resync: boolean) => Promise<void>;
}) {
  const empty = { id: null as string | null, label: '', person_id: '', client_id: '', client_secret: '', items: '', sync_from: '' };
  const [form, setForm] = useState<typeof empty | null>(null);
  const [saving, setSaving] = useState(false);
  const personName = (id: string | null) => people.find(p => p.id === id)?.name;

  const edit = (s?: Source) => setForm(s
    ? { id: s.id, label: s.label, person_id: s.person_id ?? '', client_id: '', client_secret: '', items: s.item_ids.join('\n'), sync_from: s.sync_from }
    : { ...empty, sync_from: new Date().toISOString().slice(0, 8) + '01' });

  const save = async () => {
    if (!form) return;
    const item_ids = form.items.split(/[\s,;]+/).map(s => s.trim()).filter(s => /^[0-9a-f-]{36}$/i.test(s));
    if (form.items.trim() && !item_ids.length) return toast.info('Os IDs dos bancos têm o formato 67af0167-1d55-…');
    setSaving(true);
    const { error } = await supabase.rpc('pluggy_save_source', {
      p_id: form.id, p_label: form.label, p_person_id: form.person_id || null, p_client_id: form.client_id,
      p_client_secret: form.client_secret, p_item_ids: item_ids, p_sync_from: form.sync_from || null,
    });
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success('Conexão salva. Buscando no banco…');
    setForm(null);
    await onChanged(true);
  };

  const remove = async (s: Source) => {
    if (!window.confirm(`Remover a conexão "${s.label}"? As movimentações já lançadas continuam no app; as que estão para revisar somem.`)) return;
    const { error } = await supabase.rpc('pluggy_delete_source', { p_id: s.id });
    if (error) return toast.error(error.message);
    await onChanged(false);
  };

  const updateLink = async (l: Link, patch: Partial<Link>) => {
    const { error } = await supabase.from('bank_links').update(patch).eq('id', l.id);
    if (error) return toast.error(error.message);
    await onChanged(false);
  };

  return (
    <Modal isOpen={open} onClose={() => { setForm(null); onClose(); }} title={form ? (form.id ? 'Editar conexão' : 'Nova conexão') : 'Conexões bancárias'} maxWidth="max-w-2xl">
      {form ? (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-text-secondary">
            Cada pessoa usa o próprio Meu Pluggy (o plano grátis só aceita contas do mesmo CPF). No painel <b>dashboard.pluggy.ai</b>:
            abra a aplicação, copie o <b>Client ID</b> e gere o <b>Client Secret</b> (a chavinha). Para cada banco: <b>Demo → Connect Account → MeuPluggy</b>,
            depois clique no banco em <b>Itens Conectados</b> e copie o código que aparece em cima.
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">Nome<input className="input-field" value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} placeholder="Ex.: Ale" /></label>
            <label className="flex flex-col gap-1">De quem são as contas
              <select className="input-field" value={form.person_id} onChange={e => setForm({ ...form, person_id: e.target.value })}>
                <option value="">Selecione…</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">Client ID<input className="input-field font-mono" value={form.client_id} onChange={e => setForm({ ...form, client_id: e.target.value })} placeholder={form.id ? 'Deixe vazio para manter' : ''} autoComplete="off" /></label>
            <label className="flex flex-col gap-1">Client Secret<input type="password" className="input-field font-mono" value={form.client_secret} onChange={e => setForm({ ...form, client_secret: e.target.value })} placeholder={form.id ? 'Deixe vazio para manter' : ''} autoComplete="new-password" /></label>
          </div>
          <label className="flex flex-col gap-1">Códigos dos bancos conectados (um por linha)
            <textarea className="input-field font-mono min-h-[96px]" value={form.items} onChange={e => setForm({ ...form, items: e.target.value })} placeholder="67af0167-1d55-4250-82a6-61942909a651" />
          </label>
          <label className="flex flex-col gap-1 sm:w-1/2">Trazer movimentações a partir de
            <input type="date" className="input-field" value={form.sync_from} onChange={e => setForm({ ...form, sync_from: e.target.value })} />
          </label>
          <p className="text-xs text-text-secondary">O segredo fica guardado no servidor e não aparece mais nesta tela.</p>
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={() => setForm(null)} className="btn-secondary !py-2.5">Voltar</button>
            <button onClick={save} disabled={saving} className="btn-primary !py-2.5 disabled:opacity-60">{saving ? 'Salvando…' : 'Salvar e buscar'}</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-5 text-sm">
          {sources.map(s => {
            const mine = links.filter(l => l.source_id === s.id);
            const left = 180 - daysSince(s.secret_created_on);
            return (
              <div key={s.id} className="flex flex-col gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-base">{s.label}{personName(s.person_id) && personName(s.person_id) !== s.label ? ` · ${personName(s.person_id)}` : ''}</p>
                    <p className="text-xs text-text-secondary">
                      {s.item_ids.length} {s.item_ids.length === 1 ? 'banco conectado' : 'bancos conectados'} · desde {ddmm(s.sync_from)} · segredo vence em {left} dias
                    </p>
                    {s.last_error && <p className="text-xs text-danger mt-1">{s.last_error}</p>}
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button onClick={() => edit(s)} className="h-8 px-3 rounded-full border border-white/[0.12] hover:bg-white/[0.06] cursor-pointer">Editar</button>
                    <button onClick={() => remove(s)} className="h-8 w-8 rounded-full hover:bg-danger/10 text-text-secondary hover:text-danger flex items-center justify-center cursor-pointer" aria-label="Remover conexão"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </div>
                {mine.length > 0 && (
                  <ul className="flex flex-col gap-2">
                    {mine.map(l => {
                      const missing = !l.ignored && (l.kind === 'CREDIT' ? !l.credit_card_id : !l.bank_id);
                      return (
                        <li key={l.id} className={cn('rounded-2xl border p-3 flex flex-wrap items-center gap-2', missing ? 'border-danger/40' : 'border-white/[0.08]', l.ignored && 'opacity-50')}>
                          <span className="flex-1 min-w-[150px]">
                            <span className="block font-medium">{l.kind === 'CREDIT' ? 'Cartão' : 'Conta'} {l.name}{l.number ? ` · ${l.number}` : ''}</span>
                            {l.owner && <span className="block text-xs text-text-secondary">{l.owner}</span>}
                          </span>
                          {l.kind === 'CREDIT' ? (
                            <select className={fieldClass} value={l.credit_card_id ?? ''} onChange={e => {
                              const c = cards.find(x => x.id === e.target.value);
                              updateLink(l, { credit_card_id: e.target.value || null, bank_id: c?.bank_id ?? l.bank_id });
                            }}>
                              <option value="">É qual cartão do app?</option>
                              {cards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                          ) : (
                            <select className={fieldClass} value={l.bank_id ?? ''} onChange={e => updateLink(l, { bank_id: e.target.value || null })}>
                              <option value="">É qual banco do app?</option>
                              {banks.map(b => <option key={b.id} value={b.id}>{b.name}{personName(b.person_id) ? ` · ${personName(b.person_id)}` : ''}</option>)}
                            </select>
                          )}
                          <select className={cn(fieldClass, 'w-28')} value={l.person_id ?? ''} onChange={e => updateLink(l, { person_id: e.target.value || null })} aria-label="Pessoa">
                            <option value="">Pessoa…</option>
                            {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                          <label className="inline-flex items-center gap-1.5 text-xs text-text-secondary cursor-pointer">
                            <input type="checkbox" checked={l.ignored} onChange={e => updateLink(l, { ignored: e.target.checked })} /> Não trazer
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
          <button onClick={() => edit()} className="btn-secondary !py-2.5 inline-flex items-center justify-center gap-1.5"><Plus className="w-4 h-4" /> Adicionar conexão (outra pessoa)</button>
          <p className="text-xs text-text-secondary">
            Conectou um banco novo no Meu Pluggy? Faça <b>Demo → Connect Account → MeuPluggy</b> no painel da Pluggy, copie o código do item
            e cole em <b>Editar</b> da sua conexão. A autorização vale 1 ano; o Client Secret, 180 dias.
          </p>
        </div>
      )}
    </Modal>
  );
}
