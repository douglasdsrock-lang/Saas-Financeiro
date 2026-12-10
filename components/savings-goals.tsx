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

// Gráfico da projeção: saldo mês a mês no ritmo atual (linha cheia) e, se escolhida, a simulação
// com mais aporte (linha tracejada); alvo tracejado fino e marca vertical no prazo.
function ProjectionChart({ b, a, r, target, months, deadline, extra }: { b: number; a: number; r: number; target: number; months: number; deadline: number | null; extra: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 320, H = 96, PAD_T = 8, PAD_B = 4;
  const base = Array.from({ length: months + 1 }, (_, k) => projectAt(b, a, r, k));
  const sim = extra > 0 ? Array.from({ length: months + 1 }, (_, k) => projectAt(b, a + extra, r, k)) : null;
  const max = Math.max(target, ...base, ...(sim ?? [])) * 1.04;
  const min = Math.min(0, ...base);
  const x = (k: number) => (months ? (k / months) * W : 0);
  const y = (v: number) => PAD_T + (1 - (v - min) / (max - min || 1)) * (H - PAD_T - PAD_B);
  const path = (pts: number[]) => pts.map((v, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const line = path(base);
  const area = `${line}L${W},${H - PAD_B}L0,${H - PAD_B}Z`;
  const today = new Date();
  const at = (k: number) => monthLabel(addMonths(today, k));
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(months, Math.round(((e.clientX - box.left) / box.width) * months))));
  };
  return (
    <div className="flex flex-col gap-1.5">
      {sim && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-text-secondary">
          <span className="inline-flex items-center gap-1.5"><span className="w-4 h-0.5 rounded-full bg-invest" />Ritmo atual</span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="4" aria-hidden><line x1="0" x2="16" y1="2" y2="2" stroke="var(--color-scenario)" strokeWidth="2" strokeDasharray="4 3" /></svg>
            Com +{brl(extra, 0)}/mês
          </span>
        </div>
      )}
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-24 overflow-visible touch-none"
          preserveAspectRatio="none"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`Projeção do saldo: ${brl(base[months], 0)} em ${at(months)}${sim ? `; com mais aporte, ${brl(sim[months], 0)}` : ''}`}
        >
          <path d={area} fill="var(--color-invest)" opacity={0.12} />
          <line x1={0} x2={W} y1={y(target)} y2={y(target)} stroke="var(--color-text-secondary)" strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          {deadline !== null && deadline > 0 && deadline <= months && (
            <line x1={x(deadline)} x2={x(deadline)} y1={PAD_T} y2={H - PAD_B} stroke="var(--color-muted)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          )}
          <path d={line} fill="none" stroke="var(--color-invest)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {sim && (
            <path d={path(sim)} fill="none" stroke="var(--color-scenario)" strokeWidth={2} strokeDasharray="6 4" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          )}
          {hover !== null && (
            <line x1={x(hover)} x2={x(hover)} y1={PAD_T} y2={H - PAD_B} stroke="var(--color-text-secondary)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        {hover !== null && (
          <div
            className="absolute top-0 -translate-x-1/2 -translate-y-full pointer-events-none rounded-lg bg-background/95 border border-white/[0.12] px-2.5 py-1.5 text-[11px] whitespace-nowrap shadow-lg z-10"
            style={{ left: `${Math.min(85, Math.max(15, (hover / (months || 1)) * 100))}%` }}
          >
            <div className="text-text-secondary">{at(hover)}</div>
            <div className="font-semibold text-foreground">{sim ? 'Ritmo atual: ' : ''}{brl(base[hover], 0)}</div>
            {sim && <div className="font-semibold text-foreground">Com +{brl(extra, 0)}: {brl(sim[hover], 0)}</div>}
          </div>
        )}
      </div>
      <div className="flex justify-between text-[11px] text-muted">
        <span>hoje</span>
        <span>meta {brl(target, 0)} (tracejado)</span>
        <span>{at(months)}</span>
      </div>
    </div>
  );
}

// Um número pequeno do cartão (rótulo, valor e explicação)
function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'good' }) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <span className="tag-mono truncate">{label}</span>
      <span className={cn('font-semibold text-[14px] sm:text-[15px] whitespace-nowrap', tone === 'good' ? 'text-[#00a888]' : 'text-foreground')}>{value}</span>
      {note && <span className="text-[11px] leading-snug text-text-secondary">{note}</span>}
    </div>
  );
}

const EXTRA_STEPS = [500, 1000, 2000];

function GoalCard({ g, current, rows, onEdit, onDelete, bare = false }: { g: Goal; current: number; rows: InvRow[]; onEdit: () => void; onDelete: () => void; bare?: boolean }) {
  const [extra, setExtra] = useState(0);
  const [custom, setCustom] = useState('');

  const pct = g.target_amount > 0 ? Math.max(0, Math.min(100, (current / g.target_amount) * 100)) : 0;
  const missing = Math.max(0, g.target_amount - current);
  const done = missing <= 0.005;

  // O que já foi feito: quanto saiu do bolso (aportes − resgates) e quanto o dinheiro rendeu
  const invested = rows.reduce((s, r) => s + (r.type === 'rendimento' ? 0 : r.type === 'resgate' ? -Number(r.amount) : Number(r.amount)), 0);
  const earned = rows.reduce((s, r) => s + (r.type === 'rendimento' ? Number(r.amount) : 0), 0);
  const since = rows.length ? rows.map(r => String(r.date).slice(0, 10)).sort()[0] : null;

  let dateLabel = '';
  let deadlineMonths: number | null = null;
  if (g.target_date) {
    dateLabel = monthLabel(parseISO(g.target_date));
    deadlineMonths = differenceInCalendarMonths(parseISO(g.target_date), new Date());
  }
  const late = !!g.target_date && !done && g.target_date < format(new Date(), 'yyyy-MM-dd');

  // Previsão no ritmo atual (aporte médio + rendimento, juros compostos)
  const pace = paceOf(rows);
  const eta = done ? 0 : monthsToReach(current, g.target_amount, pace.monthly, pace.rate);
  const reachable = eta !== null && eta <= 600;
  const etaMonths = reachable ? Math.ceil(eta!) : null;
  const need = deadlineMonths !== null && deadlineMonths > 0 && !done ? neededMonthly(current, g.target_amount, pace.rate, deadlineMonths) : null;
  const onTrack = etaMonths !== null && deadlineMonths !== null && etaMonths <= deadlineMonths;
  const lateBy = etaMonths !== null && deadlineMonths !== null && deadlineMonths > 0 ? etaMonths - deadlineMonths : 0;
  // Até bater a meta: quanto ainda sai do bolso e quanto vem de rendimento
  const futureIn = etaMonths !== null ? pace.monthly * etaMonths : 0;
  const futureEarn = etaMonths !== null ? Math.max(0, projectAt(current, pace.monthly, pace.rate, etaMonths) - current - futureIn) : 0;

  // E se aportar mais?
  const scenario = (add: number) => {
    const n = monthsToReach(current, g.target_amount, pace.monthly + add, pace.rate);
    const m = n !== null && n <= 600 ? Math.ceil(n) : null;
    return { add, months: m, saved: m !== null && etaMonths !== null ? etaMonths - m : null };
  };
  const steps = (pace.monthly > 10000 ? EXTRA_STEPS.map(s => s * 2.5) : EXTRA_STEPS).map(scenario);
  const customValue = parseMoney(custom);
  const customRow = customValue > 0 ? scenario(customValue) : null;
  const horizon = Math.min(120, Math.max(6, etaMonths ?? 60, deadlineMonths ?? 0));

  const rowLabel = (s: ReturnType<typeof scenario>) =>
    s.months === null ? 'ainda não chega' : monthLabel(addMonths(new Date(), s.months));
  const savedLabel = (s: ReturnType<typeof scenario>) =>
    s.months === null ? '' : s.saved === null ? `em ${spanLabel(s.months)}` : s.saved > 0 ? `${spanLabel(s.saved)} antes` : 'no mesmo mês';

  return (
    <div className={cn('flex flex-col gap-4 group', !bare && 'card !p-5')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="font-semibold truncate" title={g.name}>{g.name}</h4>
          <p className="text-xs text-text-secondary mt-0.5 truncate">
            {g.asset_names.length ? g.asset_names.join(', ') : 'Todos os investimentos'}
          </p>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button onClick={onEdit} className="w-8 h-8 rounded-full flex items-center justify-center text-text-secondary hover:text-foreground hover:bg-white/[0.08] cursor-pointer" aria-label={`Editar meta ${g.name}`}>
            <Edit2 className="w-3.5 h-3.5" />
          </button>
          <button onClick={onDelete} className="w-8 h-8 rounded-full flex items-center justify-center text-text-secondary hover:text-danger hover:bg-danger/10 cursor-pointer" aria-label={`Excluir meta ${g.name}`}>
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-display font-semibold text-[22px] leading-none tracking-tight whitespace-nowrap">{brl(current, 0)}</span>
          <span className="text-xs text-text-secondary whitespace-nowrap">de {brl(g.target_amount, 0)}</span>
        </div>
        <div className="h-2 rounded-full bg-white/[0.07] overflow-hidden" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`Progresso da meta ${g.name}`}>
          <div className={cn('h-full rounded-full', done ? 'bg-[#00a888]' : 'bg-invest shadow-[0_0_10px_var(--color-invest)]')} style={{ width: `${pct}%` }} />
        </div>
        <p className="text-xs text-text-secondary">
          <span className={cn('font-semibold', done ? 'text-[#00a888]' : 'text-foreground')}>{Math.floor(pct)}%</span>
          {done ? ' · meta batida!' : <> · faltam {brl(missing, 0)}</>}
          {dateLabel && !done && (late ? <span className="text-danger"> · prazo era {dateLabel}</span> : <> · prazo {dateLabel}</>)}
        </p>
      </div>

      {/* O que já foi feito */}
      <div className="grid grid-cols-3 gap-3 py-3 border-y border-white/[0.07]">
        <Stat label="Aportado" value={brl(invested, 0)} note={since ? `desde ${monthLabel(parseISO(since))}` : 'nenhum aporte ainda'} />
        <Stat label="Rendeu" value={`+${brl(earned, 0)}`} tone="good" note={invested > 0 ? `+${pctLabel(earned / invested)} sobre o aportado` : undefined} />
        <Stat
          label="Aporte médio"
          value={`${brl(pace.monthly, 0)}/mês`}
          note={pace.from ? `média de ${shortMonth(pace.from)}${pace.to !== pace.from ? ` a ${shortMonth(pace.to!)}` : ''}` : 'sem meses fechados'}
        />
      </div>

      {!done && (
        <>
          <div className="flex flex-col gap-1">
            <span className="tag-mono">Previsão no ritmo atual</span>
            {reachable ? (
              <p className="text-sm">
                Chega em <span className="font-semibold">{monthLabel(addMonths(new Date(), etaMonths!))}</span>
                <span className="text-text-secondary"> · daqui a {spanLabel(eta!)}</span>
              </p>
            ) : (
              <p className="text-sm text-danger">Nesse ritmo não chega: falta aporte todo mês.</p>
            )}
            {reachable && etaMonths! > 0 && (
              <p className="text-xs text-text-secondary">
                Até lá: <span className="text-foreground font-semibold">{brl(futureIn, 0)}</span> em aportes
                {' '}e <span className="text-[#00a888] font-semibold">+{brl(futureEarn, 0)}</span> de rendimento
              </p>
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
                  {pace.monthly > 0 && need > pace.monthly && <> (+{brl(need - pace.monthly, 0)} do que hoje)</>}
                </p>
              )
            )}
          </div>

          <ProjectionChart b={current} a={pace.monthly} r={pace.rate} target={g.target_amount} months={horizon} deadline={deadlineMonths} extra={extra} />

          {/* Como acelerar */}
          <div className="flex flex-col gap-2">
            <span className="tag-mono">E se aportar mais por mês? Chega em:</span>
            <div className="flex flex-col">
              {[...steps, ...(customRow ? [customRow] : [])].map((s, i) => {
                const on = extra === s.add;
                return (
                  <button
                    key={`${s.add}-${i}`}
                    type="button"
                    onClick={() => setExtra(on ? 0 : s.add)}
                    aria-pressed={on}
                    className={cn(
                      'grid grid-cols-[auto_1fr] sm:grid-cols-[auto_1fr_auto] items-center gap-x-3 px-2.5 py-2 -mx-2.5 rounded-lg text-left text-sm transition-colors cursor-pointer',
                      on ? 'bg-[color-mix(in_srgb,var(--color-scenario)_14%,transparent)]' : 'hover:bg-white/[0.05]'
                    )}
                  >
                    <span className="font-semibold whitespace-nowrap">+{brl(s.add, 0)}/mês</span>
                    <span className="text-foreground text-right sm:text-left">{rowLabel(s)}</span>
                    <span className={cn('col-start-2 sm:col-start-auto text-right text-xs whitespace-nowrap', s.saved && s.saved > 0 ? 'text-[#00a888] font-semibold' : 'text-text-secondary')}>{savedLabel(s)}</span>
                  </button>
                );
              })}
            </div>
            <label className="flex items-center gap-2 text-xs text-text-secondary">
              Outro valor a mais:
              <span className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-secondary">R$</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={custom}
                  onChange={e => { setCustom(e.target.value); const v = parseMoney(e.target.value); setExtra(v > 0 ? v : 0); }}
                  placeholder="3.000"
                  className="w-28 h-8 bg-white/[0.04] border border-white/[0.10] rounded-lg pl-8 pr-2 text-sm text-foreground focus:outline-none focus:border-accent/60"
                  aria-label={`Outro valor a mais por mês para a meta ${g.name}`}
                />
              </span>
              <span>por mês</span>
            </label>
          </div>

          <p className="text-[11px] text-muted leading-relaxed">
            {pace.from
              ? <>Conta feita com {brl(pace.monthly, 0)}/mês de aporte (média de {shortMonth(pace.from)}{pace.to !== pace.from ? ` a ${shortMonth(pace.to!)}` : ''}) e rendimento de {pctLabel(pace.rate)} ao mês, com juros compostos. Toque numa linha para ver no gráfico.</>
              : <>Ainda não há meses fechados de histórico: a conta usa só o saldo de hoje, sem aportes nem rendimento.</>}
          </p>
        </>
      )}
    </div>
  );
}

// ---------- gráfico único das metas ----------
const GOAL_COLORS = ['var(--color-goal-1)', 'var(--color-goal-2)', 'var(--color-goal-3)', 'var(--color-goal-4)'];
const tinyMonth = (d: Date) => format(d, 'MMM/yy', { locale: ptBR }).replace('.', '');
const kLabel = (v: number) =>
  v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}M` : `${Math.round(v / 1000)}K`;

// Curva suave passando por todos os pontos (Catmull-Rom → Bézier)
function smoothPath(p: [number, number][]) {
  if (!p.length) return '';
  let d = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] || p[i], b = p[i], c = p[i + 1], e = p[i + 2] || c;
    d += `C${(b[0] + (c[0] - a[0]) / 6).toFixed(1)},${(b[1] + (c[1] - a[1]) / 6).toFixed(1)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(1)},${(c[1] - (e[1] - b[1]) / 6).toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}`;
  }
  return d;
}

type ChartGoal = { g: Goal; color: string; current: number; eta: number | null; hit: number | null };
type ChartSeries = { key: string; label: string; color: string; start: number; hist: number[]; proj: number[]; goals: ChartGoal[] };

function useWidth() {
  const ref = React.useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

// Saldo de todas as metas numa linha do tempo: de onde estava até hoje (linha cheia que brilha)
// e a previsão pontilhada até cada meta. Metas que usam os mesmos investimentos dividem a mesma linha.
function GoalsChart({ series, now, months, start }: { series: ChartSeries[]; now: number; months: number; start: Date }) {
  const uid = React.useId().replace(/:/g, '');
  const [wrapRef, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const H = W < 480 ? 210 : 250;
  const L = 40, R = W - 12, T = 34, B = H - 24;
  const all = series.flatMap(s => [...s.hist.slice(s.start), ...s.proj, ...s.goals.map(g => g.g.target_amount)]);
  const top = Math.max(1, ...all) * 1.1;
  const step = [10e3, 20e3, 25e3, 50e3, 100e3, 200e3, 250e3, 500e3, 1e6, 2e6, 5e6].find(s => top / s <= 4) ?? 1e7;
  const ticks = Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step);
  const x = (i: number) => L + (months ? i / months : 0) * (R - L);
  const y = (v: number) => T + (1 - v / top) * (B - T);
  const valueAt = (s: ChartSeries, i: number) => (i < s.start ? null : i <= now ? s.hist[i] : s.proj[i - now] ?? null);

  // Etiquetas das metas: se encostarem, a de baixo sobe um degrau
  const pills = series.flatMap(s => s.goals.filter(g => g.hit !== null).map(g => {
    const text = `${g.g.name} · ${tinyMonth(addMonths(start, g.hit!))}`;
    const w = Math.min(160, text.length * 6.4 + 20);
    const cx = x(g.hit!), cy = y(g.g.target_amount);
    return { g, text, w, cx, cy, bx: Math.max(L, Math.min(R - w, cx - w / 2)), by: cy - 32 };
  })).sort((a, b) => a.bx - b.bx);
  pills.forEach((p, i) => {
    for (let j = 0; j < i; j++) {
      const q = pills[j];
      if (p.bx < q.bx + q.w + 4 && Math.abs(p.by - q.by) < 22) p.by = q.by - 24;
    }
  });

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - box.left - L) / (R - L)) * months);
    setHover(Math.max(0, Math.min(months, i)));
  };
  const hv = hover === null ? [] : series.map(s => ({ s, v: valueAt(s, hover) })).filter(r => r.v !== null) as { s: ChartSeries; v: number }[];
  const hvTop = hv.length ? Math.min(...hv.map(r => y(r.v))) : 0;
  const multi = series.length > 1;

  return (
    <div ref={wrapRef} className="relative w-full" style={{ height: H }}>
      {W > 0 && (
        <svg
          width={W}
          height={H}
          className="block overflow-visible touch-none select-none"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`Saldo das metas até hoje e previsão: ${series.flatMap(s => s.goals).map(g => `${g.g.name} ${g.hit !== null ? `chega em ${monthLabel(addMonths(start, g.hit))}` : 'sem previsão'}`).join('; ')}`}
        >
          <defs>
            <filter id={`glow${uid}`} x="-20%" y="-60%" width="140%" height="220%">
              <feGaussianBlur stdDeviation="4.5" result="b" />
              <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
            {series.map((s, j) => (
              <React.Fragment key={s.key}>
                <linearGradient id={`past${uid}${j}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" style={{ stopColor: s.color, stopOpacity: multi ? 0.3 : 0.45 }} />
                  <stop offset="1" style={{ stopColor: s.color, stopOpacity: 0 }} />
                </linearGradient>
                <linearGradient id={`next${uid}${j}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" style={{ stopColor: s.color, stopOpacity: 0.12 }} />
                  <stop offset="1" style={{ stopColor: s.color, stopOpacity: 0 }} />
                </linearGradient>
              </React.Fragment>
            ))}
          </defs>

          {ticks.map(t => (
            <g key={t}>
              <line x1={L} x2={R} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-white/[0.05]" />
              <text x={L - 8} y={y(t) + 4} fontSize={11} textAnchor="end" fill="var(--color-muted)">{kLabel(t)}</text>
            </g>
          ))}
          {series.flatMap(s => s.goals).map(g => (
            <line key={g.g.id} x1={L} x2={R} y1={y(g.g.target_amount)} y2={y(g.g.target_amount)} style={{ stroke: g.color }} strokeOpacity={0.4} strokeDasharray="3 5" />
          ))}

          {series.map((s, j) => {
            const past = s.hist.slice(s.start).map((v, i) => [x(i + s.start), y(v)] as [number, number]);
            const next = s.proj.map((v, k) => [x(now + k), y(v)] as [number, number]);
            const last = now + s.proj.length - 1;
            return (
              <g key={s.key}>
                {next.length > 1 && <path d={`${smoothPath(next)}L${x(last)},${B}L${x(now)},${B}Z`} fill={`url(#next${uid}${j})`} />}
                {past.length > 1 && <path d={`${smoothPath(past)}L${x(now)},${B}L${x(s.start)},${B}Z`} fill={`url(#past${uid}${j})`} />}
              </g>
            );
          })}
          {series.map(s => {
            const past = s.hist.slice(s.start).map((v, i) => [x(i + s.start), y(v)] as [number, number]);
            const next = s.proj.map((v, k) => [x(now + k), y(v)] as [number, number]);
            return (
              <g key={s.key}>
                {next.length > 1 && <path d={smoothPath(next)} fill="none" style={{ stroke: s.color }} strokeOpacity={0.55} strokeWidth={2.5} strokeDasharray="2 7" strokeLinecap="round" />}
                {past.length > 1 && <path d={smoothPath(past)} fill="none" style={{ stroke: s.color }} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" filter={`url(#glow${uid})`} />}
              </g>
            );
          })}

          {pills.map(p => (
            <g key={p.g.g.id}>
              <circle cx={p.cx} cy={p.cy} r={12} style={{ fill: p.g.color }} opacity={0.16} />
              <circle cx={p.cx} cy={p.cy} r={5.5} style={{ fill: p.g.color }} filter={`url(#glow${uid})`} />
              <rect x={p.bx} y={p.by} width={p.w} height={20} rx={10} style={{ fill: p.g.color, stroke: p.g.color }} fillOpacity={0.14} strokeOpacity={0.45} />
              <text x={p.bx + p.w / 2} y={p.by + 14} fontSize={11} fontWeight={600} textAnchor="middle" style={{ fill: p.g.color }}>{p.text}</text>
            </g>
          ))}

          {series.map(s => (
            <g key={s.key}>
              <circle cx={x(now)} cy={y(s.hist[now])} r={13} style={{ fill: s.color }} opacity={0.18} />
              <circle cx={x(now)} cy={y(s.hist[now])} r={6} fill="var(--color-foreground)" style={{ stroke: s.color }} strokeWidth={3} />
            </g>
          ))}

          {x(now) - L > 56 && <text x={L} y={H - 4} fontSize={11} fill="var(--color-muted)">{tinyMonth(start)}</text>}
          <text x={x(now)} y={H - 4} fontSize={11} textAnchor="middle" fill="var(--color-text-secondary)">hoje</text>
          {R - x(now) > 56 && <text x={R} y={H - 4} fontSize={11} textAnchor="end" fill="var(--color-muted)">{tinyMonth(addMonths(start, months))}</text>}

          {hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={T - 10} y2={B} stroke="currentColor" className="text-white/25" />
              {hv.map(r => <circle key={r.s.key} cx={x(hover)} cy={y(r.v)} r={5} fill="var(--color-foreground)" style={{ stroke: r.s.color }} strokeWidth={2.5} />)}
            </g>
          )}
        </svg>
      )}
      {hover !== null && hv.length > 0 && (
        <div
          className="absolute pointer-events-none -translate-x-1/2 -translate-y-[115%] rounded-xl bg-background/95 border border-white/[0.12] px-3 py-1.5 text-xs whitespace-nowrap shadow-lg z-10"
          style={{ left: Math.min(W - 70, Math.max(70, x(hover))), top: hvTop }}
        >
          <div className="text-[11px] text-text-secondary">{monthLabel(addMonths(start, hover))}{hover > now ? ' · previsão' : ''}</div>
          {hv.map(r => (
            <div key={r.s.key} className="flex items-center gap-1.5 font-semibold text-foreground">
              <span className="w-2 h-2 rounded-full" style={{ background: r.s.color }} />
              {multi && <span className="font-normal text-text-secondary">{r.s.label}</span>}
              {brl(r.v, 0)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Anel de progresso de uma meta (abre os detalhes)
function GoalRing({ cg, start, onOpen }: { cg: ChartGoal; start: Date; onOpen: () => void }) {
  const pct = cg.g.target_amount > 0 ? Math.max(0, Math.min(100, (cg.current / cg.g.target_amount) * 100)) : 0;
  const r = 17, c = 2 * Math.PI * r;
  const done = cg.current >= cg.g.target_amount - 0.005;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex items-center gap-3 p-2.5 pr-3 rounded-2xl bg-white/[0.035] border border-white/[0.05] hover:bg-white/[0.06] hover:border-white/[0.1] transition-colors text-left cursor-pointer min-w-0"
      aria-label={`Ver detalhes da meta ${cg.g.name}`}
    >
      <svg width={44} height={44} viewBox="0 0 44 44" className="shrink-0" aria-hidden>
        <circle cx={22} cy={22} r={r} fill="none" stroke="currentColor" className="text-white/[0.08]" strokeWidth={5} />
        <circle cx={22} cy={22} r={r} fill="none" style={{ stroke: cg.color }} strokeWidth={5} strokeLinecap="round" strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 22 22)" />
        <text x={22} y={26} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--color-foreground)">{Math.floor(pct)}%</text>
      </svg>
      <span className="flex flex-col min-w-0">
        <span className="font-semibold text-sm truncate">{cg.g.name}</span>
        <span className="text-xs text-text-secondary truncate">
          {brl(cg.g.target_amount, 0)}
          {' · '}
          {done ? 'batida' : cg.hit !== null ? tinyMonth(addMonths(start, cg.hit)) : 'sem previsão'}
        </span>
      </span>
    </button>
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
  const [detailId, setDetailId] = useState<string | null>(null);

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

  const rowsOf = (g: Goal) => (g.asset_names.length ? invRows.filter(r => g.asset_names.includes(r.asset_name)) : invRows);

  // Linhas do gráfico: metas com os mesmos investimentos dividem a mesma linha
  const chart = useMemo(() => {
    const today = new Date();
    const firstKey = invRows.length ? invRows.map(r => String(r.date).slice(0, 7)).sort()[0] : ym(today);
    const start = parseISO(`${firstKey}-01`);
    const now = Math.max(0, differenceInCalendarMonths(today, start));
    const color = new Map(goals.map((g, i) => [g.id, GOAL_COLORS[i % GOAL_COLORS.length]]));
    const groups = new Map<string, Goal[]>();
    goals.forEach(g => {
      const k = [...g.asset_names].sort().join('|');
      groups.set(k, [...(groups.get(k) ?? []), g]);
    });
    const pre = Array.from(groups.entries()).map(([key, gs]) => {
      const rows = rowsOf(gs[0]);
      const hist: number[] = Array(now + 1).fill(0);
      let first = now;
      rows.forEach(r => {
        const i = differenceInCalendarMonths(parseISO(String(r.date).slice(0, 10)), start);
        if (i > now) return;
        first = Math.min(first, Math.max(0, i));
        const v = r.type === 'resgate' ? -Number(r.amount) : Number(r.amount);
        for (let k = Math.max(0, i); k <= now; k++) hist[k] += v;
      });
      const current = goalBalance(gs[0]);
      hist[now] = current;
      const pace = paceOf(rows, today);
      const cgs: ChartGoal[] = gs.map(g => {
        const eta = monthsToReach(current, g.target_amount, pace.monthly, pace.rate);
        return { g, color: color.get(g.id)!, current, eta: eta !== null && eta <= 600 ? Math.ceil(eta) : null, hit: null };
      });
      return { key, gs, hist, first, pace, current, cgs };
    });
    const etas = pre.flatMap(p => p.cgs.map(c => c.eta)).filter((e): e is number => e !== null);
    const horizon = Math.min(120, etas.length ? Math.max(6, ...etas) : 24);
    const series: ChartSeries[] = pre.map(p => {
      p.cgs.forEach(c => { c.hit = c.eta !== null && c.eta <= horizon ? now + c.eta : null; });
      return {
        key: p.key,
        label: p.gs.map(g => g.name).join(' + '),
        // Uma linha só (ou várias metas na mesma linha) fica no azul de investimento; separadas, cada uma na cor da sua meta
        color: pre.length === 1 || p.cgs.length > 1 ? 'var(--color-invest)' : p.cgs[0].color,
        start: p.first,
        hist: p.hist,
        proj: Array.from({ length: horizon + 1 }, (_, k) => projectAt(p.current, p.pace.monthly, p.pace.rate, k)),
        goals: p.cgs,
      };
    });
    const byId = new Map(series.flatMap(s => s.goals).map(c => [c.g.id, c]));
    return { start, now, months: now + horizon, series, goals: goals.map(g => byId.get(g.id)!).filter(Boolean) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goals, invRows, balances]);
  const detail = goals.find(g => g.id === detailId) ?? null;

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
          <p className="text-xs text-text-secondary mt-0.5">Toque numa meta para ver os detalhes</p>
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
        <div className="card !p-5 flex flex-col gap-4">
          <GoalsChart series={chart.series} now={chart.now} months={chart.months} start={chart.start} />
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {chart.goals.map(cg => (
              <GoalRing key={cg.g.id} cg={cg} start={chart.start} onOpen={() => setDetailId(cg.g.id)} />
            ))}
          </div>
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

      <Modal isOpen={!!detail} onClose={() => setDetailId(null)} title={detail?.name ?? ''} maxWidth="max-w-lg">
        {detail && (
          <GoalCard
            bare
            g={detail}
            current={goalBalance(detail)}
            rows={rowsOf(detail)}
            onEdit={() => { setDetailId(null); openEdit(detail); }}
            onDelete={() => { setDetailId(null); setDeleteId(detail.id); }}
          />
        )}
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
