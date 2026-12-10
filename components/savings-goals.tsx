'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { addMonths, differenceInCalendarMonths, format, parseISO } from 'date-fns';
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
  // "150.000" é cento e cinquenta mil (ponto de milhar), não 150
  const thousands = /^-?\d{1,3}(\.\d{3})+$/.test(clean);
  const n = clean.includes(',') || thousands ? Number(clean.replace(/\./g, '').replace(',', '.')) : Number(clean);
  return Number.isFinite(n) ? n : NaN;
};

// ---------- previsão (juros compostos) ----------
type InvRow = { asset_name: string; amount: number; type: string; date: string };
type Pace = { monthly: number; rate: number; from: string | null; to: string | null };

const ym = (d: Date) => format(d, 'yyyy-MM');
const monthLabel = (d: Date) => format(d, "MMM 'de' yyyy", { locale: ptBR }).replace('.', '');
const shortMonth = (key: string) => format(parseISO(`${key}-01`), 'MMM', { locale: ptBR }).replace('.', '');

// Ritmo de quem alimenta a meta: aporte líquido médio por mês e rendimento mensal,
// nos últimos 6 meses fechados. O 1º mês do histórico fica de fora (é a carga inicial do saldo).
function paceOf(rows: InvRow[], today = new Date()): Pace {
  if (!rows.length) return { monthly: 0, rate: 0, from: null, to: null };
  const byMonth = new Map<string, { net: number; rend: number }>();
  for (const r of rows) {
    const k = String(r.date).slice(0, 7);
    const m = byMonth.get(k) ?? { net: 0, rend: 0 };
    if (r.type === 'resgate') m.net -= Number(r.amount);
    else if (r.type === 'rendimento') m.rend += Number(r.amount);
    else m.net += Number(r.amount);
    byMonth.set(k, m);
  }
  const keys = Array.from(byMonth.keys()).sort();
  const current = ym(today);
  const closed: string[] = [];
  for (let d = addMonths(parseISO(`${keys[0]}-01`), 1); ym(d) < current; d = addMonths(d, 1)) closed.push(ym(d));
  const recent = closed.slice(-6);
  if (!recent.length) return { monthly: 0, rate: 0, from: null, to: null };
  // saldo no começo de cada mês, para medir quanto rendeu em %
  let balance = 0, net = 0, rend = 0, base = 0;
  for (const k of keys.filter(k => k < recent[0])) { const m = byMonth.get(k)!; balance += m.net + m.rend; }
  for (const k of recent) {
    const m = byMonth.get(k) ?? { net: 0, rend: 0 };
    if (balance > 0) { rend += m.rend; base += balance; }
    net += m.net;
    balance += m.net + m.rend;
  }
  return { monthly: net / recent.length, rate: base > 0 ? Math.max(0, rend / base) : 0, from: recent[0], to: recent[recent.length - 1] };
}

// Saldo depois de k meses: o que já tem rende e cada aporte do mês também passa a render
const projectAt = (b: number, a: number, r: number, k: number) =>
  r > 0 ? b * Math.pow(1 + r, k) + a * ((Math.pow(1 + r, k) - 1) / r) : b + a * k;

// Quantos meses até chegar ao alvo (null = nesse ritmo não chega)
function monthsToReach(b: number, t: number, a: number, r: number): number | null {
  if (b >= t) return 0;
  if (r > 0) {
    const num = t * r + a, den = b * r + a;
    if (den <= 0 || num / den <= 1) return null;
    return Math.log(num / den) / Math.log(1 + r);
  }
  return a > 0 ? (t - b) / a : null;
}

// Aporte por mês necessário para chegar ao alvo em m meses, já contando os juros
function neededMonthly(b: number, t: number, r: number, m: number) {
  if (m <= 0) return t - b;
  if (r > 0) { const g = Math.pow(1 + r, m); return ((t - b * g) * r) / (g - 1); }
  return (t - b) / m;
}

const spanLabel = (n: number) => {
  const m = Math.max(1, Math.ceil(n));
  const y = Math.floor(m / 12), rest = m % 12;
  const ys = y ? `${y} ${y === 1 ? 'ano' : 'anos'}` : '';
  const ms = rest ? `${rest} ${rest === 1 ? 'mês' : 'meses'}` : '';
  return [ys, ms].filter(Boolean).join(' e ');
};
const pctLabel = (r: number) => `${(r * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

// Gráfico da projeção: saldo mês a mês até a meta (linha), alvo (tracejado) e prazo (marca vertical)
function ProjectionChart({ b, a, r, target, months, deadline }: { b: number; a: number; r: number; target: number; months: number; deadline: number | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 320, H = 96, PAD_T = 8, PAD_B = 18;
  const points = Array.from({ length: months + 1 }, (_, k) => projectAt(b, a, r, k));
  const max = Math.max(target, ...points) * 1.04;
  const min = Math.min(0, ...points);
  const x = (k: number) => (months ? (k / months) * W : 0);
  const y = (v: number) => PAD_T + (1 - (v - min) / (max - min || 1)) * (H - PAD_T - PAD_B);
  const line = points.map((v, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = `${line}L${W},${H - PAD_B}L0,${H - PAD_B}Z`;
  const today = new Date();
  const at = (k: number) => monthLabel(addMonths(today, k));
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(months, Math.round(((e.clientX - box.left) / box.width) * months))));
  };
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-24 overflow-visible touch-none"
        preserveAspectRatio="none"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label={`Projeção do saldo: ${brl(points[months], 0)} em ${at(months)}`}
      >
        <path d={area} fill="var(--color-invest)" opacity={0.12} />
        <line x1={0} x2={W} y1={y(target)} y2={y(target)} stroke="var(--color-text-secondary)" strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        {deadline !== null && deadline > 0 && deadline <= months && (
          <line x1={x(deadline)} x2={x(deadline)} y1={PAD_T} y2={H - PAD_B} stroke="var(--color-muted)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        )}
        <path d={line} fill="none" stroke="var(--color-invest)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={PAD_T} y2={H - PAD_B} stroke="var(--color-text-secondary)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      {hover !== null && (
        <div
          className="absolute top-0 -translate-x-1/2 -translate-y-full pointer-events-none rounded-lg bg-background/95 border border-white/[0.12] px-2.5 py-1.5 text-[11px] whitespace-nowrap shadow-lg"
          style={{ left: `${Math.min(88, Math.max(12, (hover / (months || 1)) * 100))}%` }}
        >
          <div className="text-text-secondary">{at(hover)}</div>
          <div className="font-semibold text-foreground">{brl(points[hover], 0)}</div>
        </div>
      )}
      <div className="flex justify-between text-[11px] text-muted mt-0.5">
        <span>hoje</span>
        <span>meta {brl(target, 0)} (tracejado)</span>
        <span>{at(months)}</span>
      </div>
    </div>
  );
}

const fieldClass =
  'w-full h-11 bg-white/[0.04] border border-white/[0.10] rounded-xl px-4 text-sm text-foreground focus:outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20 transition-all';

export default function SavingsGoals({ refreshKey = 0 }: { refreshKey?: number }) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [invRows, setInvRows] = useState<InvRow[]>([]);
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
        supabase.from('investments').select('asset_name, amount, type, date').eq('user_id', user.id),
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
      setInvRows((inv.data || []) as InvRow[]);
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
            let dateLabel = '';
            let deadlineMonths: number | null = null;
            if (g.target_date) {
              const d = parseISO(g.target_date);
              dateLabel = monthLabel(d);
              deadlineMonths = differenceInCalendarMonths(d, new Date());
            }
            const late = !!g.target_date && !done && g.target_date < format(new Date(), 'yyyy-MM-dd');
            // Previsão com o ritmo atual (aporte médio + rendimento, juros compostos)
            const pace = paceOf(g.asset_names.length ? invRows.filter(r => g.asset_names.includes(r.asset_name)) : invRows);
            const eta = done ? 0 : monthsToReach(current, g.target_amount, pace.monthly, pace.rate);
            const reachable = eta !== null && eta <= 600;
            const etaDate = reachable ? addMonths(new Date(), Math.ceil(eta!)) : null;
            const need = deadlineMonths !== null && deadlineMonths > 0 && !done ? neededMonthly(current, g.target_amount, pace.rate, deadlineMonths) : null;
            const onTrack = reachable && deadlineMonths !== null && Math.ceil(eta!) <= deadlineMonths;
            const lateBy = reachable && deadlineMonths !== null && deadlineMonths > 0 ? Math.ceil(eta!) - deadlineMonths : 0;
            const horizon = Math.min(120, Math.max(6, reachable ? Math.ceil(eta!) : 0, deadlineMonths ?? 0, reachable ? 0 : 60));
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
                      : <> · prazo {dateLabel}</>
                  )}
                </p>

                {!done && (
                  <div className="flex flex-col gap-3 pt-3 border-t border-white/[0.07]">
                    <div className="flex flex-col gap-1">
                      <span className="tag-mono">Previsão</span>
                      {reachable ? (
                        <p className="text-sm">
                          Chega em <span className="font-semibold">{monthLabel(etaDate!)}</span>
                          <span className="text-text-secondary"> · daqui a {spanLabel(eta!)}</span>
                        </p>
                      ) : (
                        <p className="text-sm text-danger">Nesse ritmo não chega: falta aporte todo mês.</p>
                      )}
                      {need !== null && !late && (
                        onTrack ? (
                          <p className="text-xs text-[#00a888] font-semibold">
                            No ritmo para {dateLabel}
                            <span className="font-normal text-text-secondary"> · bastariam {brl(Math.max(0, need), 0)}/mês</span>
                          </p>
                        ) : need <= 0 ? (
                          <p className="text-xs text-text-secondary">Só o rendimento já chega lá até {dateLabel}.</p>
                        ) : (
                          <p className="text-xs text-text-secondary">
                            {lateBy > 0 && <span className="text-danger font-semibold">Atrasa {spanLabel(lateBy)} · </span>}
                            Para chegar até {dateLabel}: <span className="font-semibold text-foreground">{brl(need, 0)}/mês</span>
                          </p>
                        )
                      )}
                    </div>
                    <ProjectionChart b={current} a={pace.monthly} r={pace.rate} target={g.target_amount} months={horizon} deadline={deadlineMonths} />
                    <p className="text-[11px] text-muted leading-relaxed">
                      {pace.from
                        ? <>Conta feita com {brl(pace.monthly, 0)}/mês de aporte (média de {shortMonth(pace.from)}{pace.to !== pace.from ? ` a ${shortMonth(pace.to!)}` : ''}) e rendimento de {pctLabel(pace.rate)} ao mês, com juros compostos.</>
                        : <>Ainda não há meses fechados de histórico: a conta usa só o saldo de hoje, sem aportes nem rendimento.</>}
                    </p>
                  </div>
                )}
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
