'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { differenceInCalendarMonths, format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Edit2, Flag, Plus, Trash2 } from 'lucide-react';
import { supabase, getHouseholdUser } from '@/lib/supabase';
import Modal from '@/components/ui/modal';
import { toast } from '@/components/toast';
import { cn } from '@/lib/utils';

// Metas de economia: progresso calculado pelo saldo dos investimentos (todos ou só os escolhidos)

type Goal = {
  id: string;
  name: string;
  target_amount: number;
  target_date: string | null;
  asset_names: string[];
};

const brl = (n: number, decimals = 2) =>
  `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

const parseMoney = (v: string) => {
  const clean = v.replace(/[^\d,.-]/g, '');
  const n = clean.includes(',') ? Number(clean.replace(/\./g, '').replace(',', '.')) : Number(clean);
  return Number.isFinite(n) ? n : NaN;
};

const fieldClass =
  'w-full h-11 bg-white/[0.04] border border-white/[0.10] rounded-xl px-4 text-sm text-foreground focus:outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20 transition-all';

export default function SavingsGoals({ refreshKey = 0 }: { refreshKey?: number }) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [assets, setAssets] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data: { user } } = await getHouseholdUser();
      if (!user) return;
      const [g, inv] = await Promise.all([
        supabase.from('savings_goals').select('id, name, target_amount, target_date, asset_names').eq('user_id', user.id).order('created_at'),
        supabase.from('investments').select('asset_name, amount, type').eq('user_id', user.id),
      ]);
      if (g.error) {
        // Tabela ainda não criada no Supabase
        const msg = `${g.error.code || ''} ${g.error.message || ''}`;
        if (/42P01|PGRST205|does not exist|Could not find the table/i.test(msg)) {
          setMissingTable(true);
          return;
        }
        throw g.error;
      }
      if (inv.error) throw inv.error;
      setMissingTable(false);
      setGoals((g.data || []).map((x: any) => ({ ...x, target_amount: Number(x.target_amount), asset_names: x.asset_names || [] })));
      const map: Record<string, number> = {};
      (inv.data || []).forEach((i: any) => {
        const v = i.type === 'resgate' ? -Number(i.amount) : Number(i.amount);
        map[i.asset_name] = (map[i.asset_name] || 0) + v;
      });
      setBalances(map);
    } catch (e: any) {
      toast.error(`Erro ao carregar metas: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const assetList = useMemo(
    () => Object.entries(balances).filter(([, v]) => Math.abs(v) > 0.005).sort((a, b) => b[1] - a[1]).map(([n]) => n),
    [balances]
  );
  const totalBalance = useMemo(() => Object.values(balances).reduce((s, v) => s + v, 0), [balances]);
  const goalBalance = (g: Goal) =>
    g.asset_names.length ? g.asset_names.reduce((s, n) => s + (balances[n] || 0), 0) : totalBalance;

  const openNew = () => {
    setEditing(null);
    setName('');
    setTarget('');
    setTargetDate('');
    setAssets([]);
    setFormOpen(true);
  };
  const openEdit = (g: Goal) => {
    setEditing(g);
    setName(g.name);
    setTarget(g.target_amount.toFixed(2).replace('.', ','));
    setTargetDate(g.target_date || '');
    setAssets(g.asset_names);
    setFormOpen(true);
  };

  const targetNumber = parseMoney(target);
  const formValid = name.trim().length > 0 && targetNumber > 0;

  const save = async () => {
    if (!formValid || saving) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        target_amount: Math.round(targetNumber * 100) / 100,
        target_date: targetDate || null,
        asset_names: assets,
      };
      if (editing) {
        const { error } = await supabase.from('savings_goals').update(payload).eq('id', editing.id);
        if (error) throw error;
      } else {
        const { data: { user } } = await getHouseholdUser();
        if (!user) return;
        const { error } = await supabase.from('savings_goals').insert([{ ...payload, user_id: user.id }]);
        if (error) throw error;
      }
      toast.success(editing ? 'Meta atualizada.' : 'Meta criada.');
      setFormOpen(false);
      load();
    } catch (e: any) {
      toast.error(`Erro ao salvar meta: ${e.message}`);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      const { error } = await supabase.from('savings_goals').delete().eq('id', id);
      if (error) throw error;
      setDeleteId(null);
      toast.success('Meta excluída.');
      load();
    } catch (e: any) {
      toast.error(`Erro ao excluir meta: ${e.message}`);
    }
  };

  if (loading) return null;

  if (missingTable) {
    return (
      <section className="card !p-4 flex items-center gap-3 text-sm text-text-secondary">
        <Flag className="w-4 h-4 text-invest-text shrink-0" />
        Metas de economia ainda não estão ativadas no banco de dados.
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h3 className="font-semibold text-lg">Metas</h3>
          <p className="text-xs text-text-secondary mt-0.5">Progresso pelo saldo atual dos investimentos</p>
        </div>
        <button
          onClick={openNew}
          className="h-9 px-4 rounded-full text-xs font-semibold bg-invest/[0.2] hover:bg-invest/[0.32] text-invest-text inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Nova meta
        </button>
      </div>

      {goals.length === 0 ? (
        <button
          onClick={openNew}
          className="card !p-5 text-left flex items-center gap-4 hover:border-invest/40 transition-colors cursor-pointer"
        >
          <span className="w-11 h-11 rounded-full bg-invest/15 text-invest-text flex items-center justify-center shrink-0">
            <Flag className="w-5 h-5" />
          </span>
          <span className="flex flex-col">
            <span className="font-semibold">Crie sua primeira meta</span>
            <span className="text-sm text-text-secondary">Ex.: reserva de emergência de R$ 20.000 até dezembro do ano que vem.</span>
          </span>
        </button>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
          {goals.map(g => {
            const current = goalBalance(g);
            const pct = g.target_amount > 0 ? Math.max(0, Math.min(100, (current / g.target_amount) * 100)) : 0;
            const missing = Math.max(0, g.target_amount - current);
            const done = missing <= 0.005;
            let monthly: number | null = null;
            let dateLabel = '';
            if (g.target_date) {
              const d = parseISO(g.target_date);
              dateLabel = format(d, "MMM 'de' yyyy", { locale: ptBR }).replace('.', '');
              const months = differenceInCalendarMonths(d, new Date());
              if (!done && months > 0) monthly = missing / months;
            }
            const late = !!g.target_date && !done && g.target_date < format(new Date(), 'yyyy-MM-dd');
            return (
              <div key={g.id} className="card !p-5 flex flex-col gap-3 group">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="font-semibold truncate" title={g.name}>{g.name}</h4>
                    <p className="text-xs text-text-secondary mt-0.5 truncate">
                      {g.asset_names.length ? g.asset_names.join(', ') : 'Todos os investimentos'}
                    </p>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button onClick={() => openEdit(g)} className="w-8 h-8 rounded-full flex items-center justify-center text-text-secondary hover:text-foreground hover:bg-white/[0.08] cursor-pointer" aria-label={`Editar meta ${g.name}`}>
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={() => setDeleteId(g.id)} className="w-8 h-8 rounded-full flex items-center justify-center text-text-secondary hover:text-danger hover:bg-danger/10 cursor-pointer" aria-label={`Excluir meta ${g.name}`}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-display font-semibold text-[22px] leading-none tracking-tight whitespace-nowrap">{brl(current, 0)}</span>
                  <span className="text-xs text-text-secondary whitespace-nowrap">de {brl(g.target_amount, 0)}</span>
                </div>
                <div
                  className="h-2 rounded-full bg-white/[0.07] overflow-hidden"
                  role="progressbar"
                  aria-valuenow={Math.round(pct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Progresso da meta ${g.name}`}
                >
                  <div
                    className={cn('h-full rounded-full', done ? 'bg-[#00a888]' : 'bg-invest shadow-[0_0_10px_var(--color-invest)]')}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="text-xs text-text-secondary">
                  <span className={cn('font-semibold', done ? 'text-[#00a888]' : 'text-foreground')}>{Math.floor(pct)}%</span>
                  {done ? ' · meta batida!' : <> · faltam {brl(missing, 0)}</>}
                  {dateLabel && !done && (
                    late
                      ? <span className="text-danger"> · prazo era {dateLabel}</span>
                      : monthly !== null
                        ? <> · {brl(monthly, 0)}/mês até {dateLabel}</>
                        : <> · até {dateLabel}</>
                  )}
                </p>
              </div>
            );
          })}
        </div>
      )}

      <Modal isOpen={formOpen} onClose={() => !saving && setFormOpen(false)} title={editing ? 'Editar meta' : 'Nova meta'}>
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save(); }}>
          <div className="flex flex-col gap-2">
            <label htmlFor="goal-name" className="tag-mono">Nome</label>
            <input id="goal-name" value={name} onChange={e => setName(e.target.value)} placeholder="Ex: Reserva de emergência" className={fieldClass} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-2">
              <label htmlFor="goal-target" className="tag-mono">Valor da meta</label>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-text-secondary">R$</span>
                <input id="goal-target" type="text" inputMode="decimal" value={target} onChange={e => setTarget(e.target.value)} placeholder="20.000" className={cn(fieldClass, 'pl-11')} required />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="goal-date" className="tag-mono">Até (opcional)</label>
              <input id="goal-date" type="date" value={targetDate} onChange={e => setTargetDate(e.target.value)} className={fieldClass} />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span className="tag-mono">Contam para a meta</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setAssets([])}
                className={cn('h-8 px-3 rounded-full text-xs font-semibold border transition-colors cursor-pointer', assets.length === 0 ? 'bg-invest text-white border-invest' : 'border-white/[0.16] text-text-secondary hover:text-foreground')}
              >
                Todos
              </button>
              {assetList.map(a => {
                const on = assets.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setAssets(prev => (on ? prev.filter(x => x !== a) : [...prev, a]))}
                    className={cn('h-8 px-3 rounded-full text-xs font-semibold border transition-colors cursor-pointer', on ? 'bg-invest text-white border-invest' : 'border-white/[0.16] text-text-secondary hover:text-foreground')}
                  >
                    {a}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-text-secondary">
              Saldo considerado hoje: {brl(assets.length ? assets.reduce((s, n) => s + (balances[n] || 0), 0) : totalBalance)}
            </p>
          </div>
          <div className="flex gap-3 pt-1">
            <button type="button" onClick={() => setFormOpen(false)} disabled={saving} className="btn-secondary flex-1">Cancelar</button>
            <button type="submit" disabled={!formValid || saving} className="btn-primary flex-1 disabled:opacity-50 disabled:cursor-not-allowed">
              {saving ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={!!deleteId} onClose={() => setDeleteId(null)} title="Excluir meta">
        <div className="flex flex-col gap-5">
          <p className="text-text-secondary text-center">A meta será excluída. Seus investimentos não mudam.</p>
          <div className="flex gap-3">
            <button onClick={() => setDeleteId(null)} className="btn-secondary flex-1">Cancelar</button>
            <button onClick={() => deleteId && remove(deleteId)} className="flex-1 bg-danger/15 hover:bg-danger/25 text-danger font-semibold py-3 rounded-full cursor-pointer">Excluir</button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
