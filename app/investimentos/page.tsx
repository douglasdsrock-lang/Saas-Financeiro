'use client';

import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { handleSupabaseError, formatDate, cn } from '@/lib/utils';
import { useChartColors } from '@/components/theme-provider';
import { Card, StatCard } from '@/components/ui/card';
import Modal from '@/components/ui/modal';
import { Plus, Edit2, Trash2, TrendingUp, Wallet, PieChart, AlertCircle, RefreshCcw, ArrowUpRight, ArrowDownRight, Search, List } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { format } from 'date-fns';
import SidebarLayout from '@/components/sidebar-layout';
import { ResponsiveContainer, PieChart as RePieChart, Pie, Cell, Tooltip, AreaChart, Area, XAxis, YAxis, CartesianGrid } from 'recharts';
import { toast } from '@/components/toast';
import SavingsGoals from '@/components/savings-goals';
import { buildCdiIndex, cdiGainFor, pctOfCdi, type CdiIndex, fetchCdiDays } from '@/lib/cdi';

// Mesma paleta categórica do dashboard (validada no fundo escuro)
const CAT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const CAT_OTHER = '#5D6168';

export default function InvestimentosPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [isUpdateBalanceModalOpen, setIsUpdateBalanceModalOpen] = useState(false);
  const [filters, setFilters] = useState({
    startDate: '',
    endDate: '',
    search: '',
    category: ''
  });
  
  const [categories, setCategories] = useState<any[]>([]);
  const [banks, setBanks] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);

  const { register, handleSubmit, reset, setValue, watch } = useForm();
  const selectedAssetName = watch('asset_name');
  const cc = useChartColors();
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [selectedHistoryAsset, setSelectedHistoryAsset] = useState<any | null>(null);
  // Taxa diária do CDI para comparar o rendimento de cada ativo
  const [cdiIndex, setCdiIndex] = useState<CdiIndex | null>(null);
  // Investimentos que o Open Finance atualiza sozinho: nome do ativo → última leitura do banco
  const [fromBank, setFromBank] = useState<Record<string, string>>({});

  // Bulk Selection States
  const [selectedInvestmentIds, setSelectedInvestmentIds] = useState<string[]>([]);
  const [isBulkDeleteConfirmOpen, setIsBulkDeleteConfirmOpen] = useState(false);

  const fetchHelpers = React.useCallback(async () => {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) return;

      const fetchTable = async (tableName: string, query: any) => {
        const { data, error } = await query;
        if (error) {
          console.error(`Error fetching ${tableName}:`, error);
          return [];
        }
        return data || [];
      };

      const [c, b, p, links] = await Promise.all([
        fetchTable('categories', supabase.from('categories').select('*').eq('type', 'investment').eq('user_id', user.id)),
        fetchTable('banks', supabase.from('banks').select('*, people:person_id(name)').eq('user_id', user.id)),
        fetchTable('people', supabase.from('people').select('*').eq('user_id', user.id)),
        fetchTable('investment_links', supabase.from('investment_links').select('asset_name, updated_at').eq('ignored', false).not('asset_name', 'is', null))
      ]);
      const seen: Record<string, string> = {};
      for (const l of links as { asset_name: string; updated_at: string }[]) {
        if (!seen[l.asset_name] || l.updated_at > seen[l.asset_name]) seen[l.asset_name] = l.updated_at;
      }
      setFromBank(seen);
      setCategories(c);
      setBanks(b);
      setPeople(p);
    } catch (error) {
      console.error('Error fetching helpers:', error);
    }
  }, []);

  const fetchData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setSelectedInvestmentIds([]);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) return;

      let query = supabase
        .from('investments')
        .select('*, categories(name), banks(name), people(name)')
        .eq('user_id', user.id);

      if (filters.category) {
        query = query.eq('category_id', filters.category);
      }
      if (filters.startDate) {
        query = query.gte('date', filters.startDate);
      }
      if (filters.endDate) {
        query = query.lte('date', filters.endDate);
      }
      if (filters.search) {
        query = query.ilike('asset_name', `%${filters.search}%`);
      }

      const { data: result, error: fetchError } = await query.order('date', { ascending: false });
      
      if (fetchError) throw fetchError;
      setData(result || []);
    } catch (error: any) {
      setError(handleSupabaseError(error, 'Erro ao carregar investimentos.'));
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    fetchHelpers();
    fetchData();
  }, [fetchHelpers, fetchData]);

  const onSubmit = async (formData: any) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const dateToSave = formData.date.includes('T') ? formData.date : `${formData.date}T12:00:00`;
      
      const payload = {
        asset_name: formData.asset_name,
        amount: Number(formData.amount),
        date: dateToSave,
        category_id: formData.category_id,
        bank_id: formData.bank_id,
        person_id: banks.find(b => b.id === formData.bank_id)?.person_id || null,
        notes: formData.notes || null,
        user_id: user.id
      };

      if (editingItem) {
        const { error } = await supabase.from('investments').update(payload).eq('id', editingItem.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('investments').insert([payload]);
        if (error) throw error;
      }

      setIsModalOpen(false);
      setEditingItem(null);
      reset();
      fetchData();
    } catch (error: any) {
      console.error('Error saving investment:', error);
      toast.error(`Erro ao salvar investimento: ${error.message}`);
    }
  };

  const onUpdateBalanceSubmit = async (formData: any) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const dateToSave = formData.date.includes('T') ? formData.date : `${formData.date}T12:00:00`;
      const novoSaldo = Number(formData.novo_saldo);
      
      const transacoesAtivo = data.filter(item => item.asset_name.toLowerCase() === formData.asset_name.toLowerCase());
      
      let saldoAtualAtivo = transacoesAtivo.reduce((sum, item) => {
        if (item.type === 'aporte' || item.type === 'rendimento') return sum + Number(item.amount);
        if (item.type === 'resgate') return sum - Number(item.amount);
        return sum;
      }, 0);

      const diferenca = novoSaldo - saldoAtualAtivo;

      if (diferenca === 0) {
        toast.info('O saldo atual informado é igual ao saldo registrado no sistema. Nenhuma alteração necessária.');
        return;
      }

      const payload = {
        asset_name: formData.asset_name,
        amount: diferenca,
        date: dateToSave,
        category_id: formData.category_id,
        bank_id: formData.bank_id,
        person_id: banks.find(b => b.id === formData.bank_id)?.person_id || null,
        type: 'rendimento',
        notes: 'Atualização de Saldo Automática',
        user_id: user.id
      };

      const { error } = await supabase.from('investments').insert([payload]);
      if (error) throw error;

      setIsUpdateBalanceModalOpen(false);
      reset();
      fetchData();
    } catch (error: any) {
      console.error('Error updating balance:', error);
      toast.error(`Erro ao atualizar saldo: ${error.message}`);
    }
  };

  const openEdit = (item: any) => {
    setEditingItem(item);
    Object.keys(item).forEach(key => {
      if (key === 'date' && item[key]) {
        setValue(key, item[key].split('T')[0]);
      } else {
        setValue(key, item[key]);
      }
    });
    setIsModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    try {
      const { error } = await supabase.from('investments').delete().eq('id', id);
      if (error) throw error;
      setDeleteConfirmId(null);
      await fetchData();
    } catch (error: any) {
      console.error('Error deleting investment:', error);
    }
  };

  const handleBulkDelete = async () => {
    try {
      const { error } = await supabase.from('investments').delete().in('id', selectedInvestmentIds);
      if (error) throw error;
      setSelectedInvestmentIds([]);
      setIsBulkDeleteConfirmOpen(false);
      await fetchData();
    } catch (error: any) {
      console.error('Error bulk deleting investments:', error);
    }
  };

  const totalInvested = data.reduce((sum, item) => {
    if (item.type === 'aporte') return sum + Number(item.amount);
    if (item.type === 'resgate') return sum - Number(item.amount);
    return sum;
  }, 0);

  const totalYield = data.reduce((sum, item) => {
    if (item.type === 'rendimento') return sum + Number(item.amount);
    return sum;
  }, 0);

  const grossBalance = totalInvested + totalYield;
  
  const groupedAssets = React.useMemo(() => {
    const map = new Map();
    data.forEach(item => {
      if (!map.has(item.asset_name)) {
        map.set(item.asset_name, {
          asset_name: item.asset_name,
          category: item.categories?.name,
          category_id: item.category_id,
          bank: item.banks?.name,
          bank_id: item.bank_id,
          person: item.people?.name,
          person_id: item.person_id,
          totalAportes: 0,
          totalRendimentos: 0,
          transactions: []
        });
      }
      const asset = map.get(item.asset_name);
      asset.transactions.push(item);
      if (item.type === 'aporte') asset.totalAportes += Number(item.amount);
      if (item.type === 'resgate') asset.totalAportes -= Number(item.amount);
      if (item.type === 'rendimento') asset.totalRendimentos += Number(item.amount);
    });

    return Array.from(map.values()).map(asset => ({
      ...asset,
      saldoTotal: asset.totalAportes + asset.totalRendimentos
    })).sort((a, b) => b.saldoTotal - a.saldoTotal);
  }, [data]);

  const uniqueAssets = groupedAssets;

  // Busca o CDI desde o lançamento mais antigo da lista
  const earliestDate = React.useMemo(
    () => data.reduce((m: string, i: any) => { const d = String(i.date || '').slice(0, 10); return d && (!m || d < m) ? d : m; }, ''),
    [data]
  );
  useEffect(() => {
    if (!earliestDate) return;
    let cancelled = false;
    fetchCdiDays(earliestDate)
      .then(days => { if (!cancelled && days.length) setCdiIndex(buildCdiIndex(days)); })
      .catch(() => { /* sem CDI: a comparação só não aparece */ });
    return () => { cancelled = true; };
  }, [earliestDate]);

  // % do CDI por ativo e da carteira (até a última atualização de cada ativo)
  const cdiByAsset = React.useMemo(() => {
    const map: Record<string, { pct: number | null; cdiGain: number; until: string }> = {};
    if (!cdiIndex) return map;
    groupedAssets.forEach((a: any) => {
      const r = cdiGainFor(a.transactions, cdiIndex);
      if (r) map[a.asset_name] = { pct: pctOfCdi(a.totalRendimentos, r.cdiGain), cdiGain: r.cdiGain, until: r.until };
    });
    return map;
  }, [groupedAssets, cdiIndex]);
  const portfolioCdiPct = React.useMemo(() => {
    let actual = 0;
    let bench = 0;
    groupedAssets.forEach((a: any) => {
      const c = cdiByAsset[a.asset_name];
      if (c && c.cdiGain > 0) { actual += a.totalRendimentos; bench += c.cdiGain; }
    });
    return pctOfCdi(actual, bench);
  }, [groupedAssets, cdiByAsset]);
  const cdiTone = (pct: number) => (pct >= 100 ? 'text-[#00a888]' : pct < 90 ? 'text-danger' : 'text-text-secondary');
  const fmtPct = (n: number) => `${Math.round(n)}%`;

  const brl = (n: number, decimals = 2) =>
    `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

  // ---------- Dados derivados ----------
  const signed = (i: any) => (i.type === 'resgate' ? -Number(i.amount) : Number(i.amount));
  const listTotal = data.reduce((s, i) => s + signed(i), 0);
  const yieldPct = totalInvested > 0 ? (totalYield / totalInvested) * 100 : 0;

  const nowKey = format(new Date(), 'yyyy-MM');
  const thisMonth = data.filter(i => String(i.date).slice(0, 7) === nowKey);
  const monthNet = thisMonth.reduce((s, i) => s + (i.type === 'aporte' ? Number(i.amount) : i.type === 'resgate' ? -Number(i.amount) : 0), 0);
  const monthYield = thisMonth.filter(i => i.type === 'rendimento').reduce((s, i) => s + Number(i.amount), 0);

  // Evolução acumulada mês a mês (aportado líquido + rendimentos)
  const evolution = React.useMemo(() => {
    if (!data.length) return [] as any[];
    const sorted = [...data].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const first = String(sorted[0].date).slice(0, 7);
    const [fy, fm] = first.split('-').map(Number);
    const now = new Date();
    const out: any[] = [];
    let aportado = 0, rendimentos = 0, idx = 0;
    for (let y = fy, m = fm; y < now.getFullYear() || (y === now.getFullYear() && m <= now.getMonth() + 1); m === 12 ? (y++, m = 1) : m++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      while (idx < sorted.length && String(sorted[idx].date).slice(0, 7) <= key) {
        const it = sorted[idx];
        if (it.type === 'rendimento') rendimentos += Number(it.amount);
        else if (it.type === 'resgate') aportado -= Number(it.amount);
        else aportado += Number(it.amount);
        idx++;
      }
      const d = new Date(y, m - 1, 1);
      out.push({
        name: d.toLocaleString('pt-BR', { month: 'short', year: '2-digit' }).replace('.', '').replace(' de ', ' ').toUpperCase(),
        aportado: Math.round(aportado * 100) / 100,
        rendimentos: Math.round(rendimentos * 100) / 100,
      });
    }
    return out.slice(-24);
  }, [data]);

  // Alocação por tipo: saldo real (aportes − resgates + rendimentos), só o que está positivo
  const allocation = React.useMemo(() => {
    const map: Record<string, number> = {};
    data.forEach(i => {
      const name = i.categories?.name || 'Outros';
      map[name] = (map[name] || 0) + signed(i);
    });
    return Object.entries(map)
      .map(([name, value]) => ({ name, value }))
      .filter(c => c.value > 0.005)
      .sort((a, b) => b.value - a.value);
  }, [data]);
  const allocationTotal = allocation.reduce((s, c) => s + c.value, 0);

  const catColor = (name?: string) => {
    const idx = categories.findIndex(c => c.name === name);
    return idx >= 0 && idx < CAT_COLORS.length ? CAT_COLORS[idx] : CAT_OTHER;
  };

  const recent = data.slice(0, 8);
  const maxAssetBalance = Math.max(1, ...groupedAssets.map(a => a.saldoTotal));

  const tooltipStyle = {
    contentStyle: { backgroundColor: cc.tooltipBg, border: `1px solid ${cc.tooltipBorder}`, borderRadius: 12, fontSize: 12 },
    itemStyle: { color: cc.text },
    labelStyle: { color: cc.textSecondary, marginBottom: 4 },
    formatter: (value: any) => brl(Number(value)),
  };

  const fieldClass = 'h-10 bg-white/[0.04] border border-white/[0.10] rounded-full px-4 text-sm text-foreground focus:outline-none focus:border-invest/60 focus:ring-2 focus:ring-invest/20 transition-all cursor-pointer';
  const optionClass = 'bg-[#0c0c10] text-white';

  const TypePill = ({ type }: { type?: string }) => {
    const t = type === 'rendimento' ? 'rendimento' : type === 'resgate' ? 'resgate' : 'aporte';
    const map = {
      aporte: { label: 'Aporte', cls: 'bg-invest/[0.14] text-invest-text', dot: 'bg-invest' },
      rendimento: { label: 'Rendimento', cls: 'bg-[#00a888]/[0.14] text-[#00a888]', dot: 'bg-[#00a888]' },
      resgate: { label: 'Resgate', cls: 'bg-amber-500/[0.12] text-amber-500', dot: 'bg-amber-500' },
    }[t];
    return (
      <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap', map.cls)}>
        <span className={cn('w-1.5 h-1.5 rounded-full', map.dot)} />
        {map.label}
      </span>
    );
  };

  const openNewFor = (asset?: any) => {
    setEditingItem(null);
    reset();
    setValue('type', 'aporte');
    setValue('date', format(new Date(), 'yyyy-MM-dd'));
    if (asset) {
      setValue('asset_name', asset.asset_name);
      setValue('category_id', asset.category_id);
      setValue('bank_id', asset.bank_id);
    }
    setIsModalOpen(true);
  };

  const openUpdateFor = (asset?: any) => {
    reset();
    setValue('date', format(new Date(), 'yyyy-MM-dd'));
    if (asset) {
      setValue('asset_name', asset.asset_name);
      setValue('category_id', asset.category_id);
      setValue('bank_id', asset.bank_id);
    }
    setIsUpdateBalanceModalOpen(true);
  };

  // Primeira carga: mostra barras piscando em vez de "R$ 0"
  const firstLoad = loading && groupedAssets.length === 0;

  return (
    <SidebarLayout>
      <div className="flex flex-col gap-4">
        {/* Cabeçalho */}
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex flex-col gap-2 min-w-0">
            <span className="self-start inline-flex items-center gap-2 font-mono text-xs uppercase text-text-secondary border border-white/[0.16] rounded-full px-3 py-1">
              <span className="w-[7px] h-[7px] bg-invest rounded-[2px]" />
              Investimentos
            </span>
            <h1 className="font-display font-semibold text-[30px] sm:text-[40px] leading-[1.04]">
              {groupedAssets.length === 0 && !loading ? 'Nenhum investimento ainda.' : firstLoad ? (
                <span className="skeleton inline-block align-middle w-[min(320px,70vw)] h-[0.85em] rounded-[12px]" aria-label="Carregando" />
              ) : (
                <>
                  <span className="text-invest-text font-extrabold">{brl(grossBalance, 0)}</span>
                  {' em patrimônio.'}
                </>
              )}
            </h1>
            <p className="text-text-secondary text-sm">Acompanhamento de aportes e patrimônio</p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              onClick={() => openUpdateFor()}
              className="btn-secondary !py-0 h-11 inline-flex items-center gap-1.5 text-sm"
            >
              <RefreshCcw className="w-4 h-4" /> Atualizar saldo
            </button>
            <button
              onClick={() => openNewFor()}
              className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm"
            >
              <Plus className="w-4 h-4" /> Novo lançamento
            </button>
          </div>
        </header>

        {error && (
          <div className="bg-danger/10 border border-danger/20 p-4 rounded-[18px] flex items-center gap-3 text-danger">
            <AlertCircle className="w-5 h-5" />
            <div className="flex-1 text-sm">
              <p className="font-bold">Erro ao carregar dados</p>
              <p>{error}</p>
            </div>
            <button onClick={() => fetchData()} className="p-2 hover:bg-danger/10 rounded-full transition-colors cursor-pointer">
              <RefreshCcw className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Números */}
        <section className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><Wallet className="w-3.5 h-3.5 text-invest-text" />Saldo bruto</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(grossBalance)}</>}</span>
            <span className="text-xs text-text-secondary">{groupedAssets.length} {groupedAssets.length === 1 ? 'ativo' : 'ativos'}</span>
          </div>
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><ArrowUpRight className="w-3.5 h-3.5 text-invest-text" />Total investido</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(totalInvested)}</>}</span>
            <span className="text-xs text-text-secondary">Aportes − resgates</span>
          </div>
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><TrendingUp className="w-3.5 h-3.5 text-[#00a888]" />Rendimentos</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(totalYield)}</>}</span>
            <span className="text-xs text-text-secondary">
              <span className={cn('font-semibold', yieldPct >= 0 ? 'text-[#00a888]' : 'text-danger')}>{yieldPct >= 0 ? '+' : ''}{yieldPct.toFixed(1).replace('.', ',')}%</span> sobre o investido
              {portfolioCdiPct !== null && (
                <span title="Rendimento da carteira comparado ao que o CDI teria rendido com os mesmos aportes e resgates">
                  {' · '}<span className={cn('font-semibold', cdiTone(portfolioCdiPct))}>{fmtPct(portfolioCdiPct)} do CDI</span>
                </span>
              )}
            </span>
          </div>
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono">Este mês</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{monthNet >= 0 ? '+ ' : '− '}{brl(Math.abs(monthNet))}</>}</span>
            <span className="text-xs text-text-secondary">aportado · rendeu {brl(monthYield)}</span>
          </div>
        </section>

        {/* Evolução + alocação */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="card !p-5 xl:col-span-8 flex flex-col gap-4 min-w-0">
            <div className="flex flex-wrap justify-between items-baseline gap-3">
              <div>
                <h3 className="font-semibold text-lg">Evolução do patrimônio</h3>
                <p className="text-xs text-text-secondary mt-0.5">Acumulado mês a mês, da lista filtrada</p>
              </div>
              <div className="flex items-center gap-4 text-xs text-text-secondary">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-invest" />Aportado</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: '#00a888' }} />Rendimentos</span>
              </div>
            </div>
            <div className="h-[260px] w-full">
              {evolution.length > 1 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={evolution} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="investFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={cc.invest} stopOpacity={0.5} />
                        <stop offset="100%" stopColor={cc.invest} stopOpacity={0.06} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke={cc.grid} />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: cc.textSecondary, fontSize: 10 }} interval="preserveStartEnd" minTickGap={16} />
                    <YAxis
                      axisLine={false} tickLine={false} width={70}
                      tick={{ fill: cc.textSecondary, fontSize: 11 }}
                      tickFormatter={(v) => (Math.abs(v) >= 1000 ? `R$ ${Math.round(v / 1000)}k` : `R$ ${Math.round(v)}`)}
                    />
                    <Tooltip {...tooltipStyle} cursor={{ stroke: cc.refLine }} />
                    <Area type="stepAfter" dataKey="aportado" name="Aportado" stackId="p" stroke={cc.invest} strokeWidth={2} fill="url(#investFill)" fillOpacity={1} />
                    <Area type="stepAfter" dataKey="rendimentos" name="Rendimentos" stackId="p" stroke="#00a888" strokeWidth={2} fill="#00a888" fillOpacity={0.3} />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-text-secondary text-sm">Lance pelo menos dois meses para ver a evolução.</div>
              )}
            </div>
          </div>

          <div className="card !p-5 xl:col-span-4 flex flex-col gap-4">
            <div>
              <h3 className="font-semibold text-lg">Alocação de ativos</h3>
              <p className="text-xs text-text-secondary mt-0.5">Saldo por tipo de investimento</p>
            </div>
            {allocation.length > 0 ? (
              <div className="flex flex-col sm:flex-row xl:flex-col 2xl:flex-row items-center gap-5">
                <div className="relative w-[180px] h-[180px] shrink-0">
                  <RePieChart width={180} height={180}>
                      <Pie data={allocation} innerRadius={62} outerRadius={86} paddingAngle={2} dataKey="value" stroke={cc.surface} strokeWidth={2}>
                        {allocation.map((entry) => (
                          <Cell key={entry.name} fill={catColor(entry.name)} />
                        ))}
                      </Pie>
                      <Tooltip {...tooltipStyle} />
                  </RePieChart>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-[11px] text-text-secondary">Total</span>
                    <span className="font-display font-semibold text-lg leading-tight">{brl(allocationTotal, 0)}</span>
                  </div>
                </div>
                <div className="flex flex-col gap-2.5 w-full min-w-0">
                  {allocation.map(cat => (
                    <div key={cat.name} className="flex items-center justify-between gap-3 text-sm">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: catColor(cat.name) }} />
                        <span className="truncate">{cat.name}</span>
                      </span>
                      <span className="text-right whitespace-nowrap">
                        <span className="font-semibold">{brl(cat.value, 0)}</span>
                        <span className="text-xs text-text-secondary ml-2">{((cat.value / (allocationTotal || 1)) * 100).toFixed(1).replace('.', ',')}%</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="h-[180px] flex items-center justify-center text-text-secondary text-sm">Sem dados para exibir</div>
            )}
          </div>
        </div>

        {/* Metas de economia */}
        <SavingsGoals refreshKey={data.length} />

        {/* Filtros */}
        <div className="card !p-3 flex flex-wrap gap-2.5 items-center">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <input
              type="date"
              value={filters.startDate}
              onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
              onClick={(e) => e.currentTarget.showPicker()}
              className={cn(fieldClass, 'flex-1 min-w-0 sm:flex-none px-3')}
              title="Data início"
            />
            <span className="text-text-secondary text-sm">até</span>
            <input
              type="date"
              value={filters.endDate}
              onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
              onClick={(e) => e.currentTarget.showPicker()}
              className={cn(fieldClass, 'flex-1 min-w-0 sm:flex-none px-3')}
              title="Data fim"
            />
          </div>

          <div className="flex-1 min-w-[200px] relative">
            <Search className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none" />
            <input
              type="text"
              placeholder="Pesquisar ativo/descrição..."
              value={filters.search}
              onChange={(e) => setFilters({ ...filters, search: e.target.value })}
              className={cn(fieldClass, 'w-full pl-10 cursor-text placeholder:text-muted')}
            />
          </div>

          <select
            value={filters.category}
            onChange={(e) => setFilters({ ...filters, category: e.target.value })}
            className={cn(fieldClass, 'min-w-[160px]')}
          >
            <option value="" className={optionClass}>Todas as categorias</option>
            {categories.map(c => <option key={c.id} value={c.id} className={optionClass}>{c.name}</option>)}
          </select>

          <button
            onClick={() => setFilters({ startDate: '', endDate: '', search: '', category: '' })}
            className="h-10 px-3 text-sm text-text-secondary hover:text-foreground font-medium transition-colors cursor-pointer"
          >
            Limpar filtros
          </button>

          <span className="w-full md:w-auto md:ml-auto h-10 px-4 inline-flex items-center justify-center rounded-full bg-invest/[0.12] text-invest-text text-sm font-semibold">
            Total na lista: {brl(listTotal)}
          </span>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Meus investimentos */}
          <div className="xl:col-span-8 flex flex-col gap-4 min-w-0">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-semibold text-lg">Meus investimentos</h3>
              <span className="text-xs text-text-secondary">{groupedAssets.length} {groupedAssets.length === 1 ? 'ativo' : 'ativos'}</span>
            </div>
            {loading ? (
              <div className="card py-16 flex flex-col items-center justify-center gap-3 text-text-secondary">
                <RefreshCcw className="w-6 h-6 text-invest-text animate-spin" />
                <p className="font-medium text-sm">Carregando investimentos...</p>
              </div>
            ) : groupedAssets.length === 0 ? (
              <div className="card py-16 text-center text-text-secondary text-sm">Nenhum investimento registrado.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-4">
                {groupedAssets.map((asset) => {
                  const assetPct = asset.totalAportes > 0 ? (asset.totalRendimentos / asset.totalAportes) * 100 : 0;
                  return (
                    <div key={asset.asset_name} className="card !p-5 flex flex-col gap-4 group hover:border-invest/40 transition-colors">
                      <div className="flex justify-between items-start gap-2">
                        <div className="min-w-0">
                          <h4 className="font-semibold text-base truncate" title={asset.asset_name}>{asset.asset_name}</h4>
                          <div className="flex flex-nowrap gap-1.5 items-center text-[11px] text-text-secondary mt-1.5 min-w-0 overflow-hidden">
                            <span className="inline-flex items-center gap-1.5 bg-white/[0.05] px-2 py-0.5 rounded-full shrink-0">
                              <span className="w-2 h-2 rounded-[3px]" style={{ backgroundColor: catColor(asset.category) }} />
                              {asset.category || 'Sem categoria'}
                            </span>
                            {asset.bank && <span className="bg-white/[0.05] px-2 py-0.5 rounded-full truncate">{asset.bank}</span>}
                            {asset.person && <span className="bg-white/[0.05] px-2 py-0.5 rounded-full truncate">{asset.person}</span>}
                          </div>
                          {fromBank[asset.asset_name] && (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] text-invest-text mt-1.5"
                              title="O saldo vem do banco pelo Open Finance e é atualizado todo dia"
                            >
                              <RefreshCcw className="w-3 h-3" />
                              Atualizado pelo banco {format(new Date(fromBank[asset.asset_name]), "dd/MM 'às' HH:mm")}
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => setSelectedHistoryAsset(asset)}
                          className="text-xs font-medium text-text-secondary hover:text-foreground flex items-center gap-1 bg-white/[0.05] hover:bg-white/[0.10] px-3 h-8 rounded-full transition-colors shrink-0 cursor-pointer"
                        >
                          <List className="w-3.5 h-3.5" /> Histórico
                        </button>
                      </div>

                      <div className="flex flex-col gap-2">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-display font-semibold text-[24px] leading-none tracking-tight whitespace-nowrap">{brl(asset.saldoTotal)}</span>
                          {asset.totalRendimentos !== 0 && (
                            <span className="flex items-baseline gap-2 whitespace-nowrap">
                              {cdiByAsset[asset.asset_name]?.pct != null && (() => {
                                const c = cdiByAsset[asset.asset_name];
                                const [uy, um, ud] = c.until.split('-');
                                return (
                                  <span
                                    className={cn('text-[11px] font-semibold', cdiTone(c.pct as number))}
                                    title={`Com os mesmos aportes, o CDI teria rendido ${brl(c.cdiGain)} até ${ud}/${um}/${uy} (última atualização)`}
                                  >
                                    {fmtPct(c.pct as number)} do CDI
                                  </span>
                                );
                              })()}
                              <span className={cn('text-xs font-semibold', assetPct >= 0 ? 'text-[#00a888]' : 'text-danger')}>
                                {assetPct >= 0 ? '+' : ''}{assetPct.toFixed(1).replace('.', ',')}%
                              </span>
                            </span>
                          )}
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden" title={`${((asset.saldoTotal / (grossBalance || 1)) * 100).toFixed(1)}% do patrimônio`}>
                          <div className="h-full rounded-full bg-invest shadow-[0_0_10px_var(--color-invest)]" style={{ width: `${Math.max(0, (asset.saldoTotal / maxAssetBalance) * 100)}%` }} />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 pt-3 border-t border-white/[0.06]">
                        <div>
                          <p className="tag-mono !text-[10px] mb-1">Aportado</p>
                          <p className="text-sm font-semibold text-invest-text">{brl(asset.totalAportes)}</p>
                        </div>
                        <div>
                          <p className="tag-mono !text-[10px] mb-1">Rendimentos</p>
                          <p className="text-sm font-semibold text-[#00a888]">{brl(asset.totalRendimentos)}</p>
                        </div>
                      </div>

                      <div className="flex gap-2 mt-auto">
                        <button
                          onClick={() => openNewFor(asset)}
                          className="flex-1 h-9 bg-invest/[0.2] hover:bg-invest/[0.32] text-invest-text font-semibold rounded-full text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" /> Aporte
                        </button>
                        <button
                          onClick={() => openUpdateFor(asset)}
                          className="flex-1 h-9 bg-[#00a888]/[0.12] hover:bg-[#00a888]/[0.22] text-[#00a888] font-semibold rounded-full text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCcw className="w-3.5 h-3.5" /> Atualizar
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Movimentações recentes */}
          <aside className="xl:col-span-4 card !p-5 flex flex-col gap-3">
            <div>
              <h3 className="font-semibold text-lg">Movimentações recentes</h3>
              <p className="text-xs text-text-secondary mt-0.5">Últimos lançamentos da lista</p>
            </div>
            {recent.length === 0 ? (
              <p className="text-sm text-text-secondary">Nenhuma movimentação.</p>
            ) : recent.map(item => (
              <div key={item.id} className="group flex items-center justify-between gap-3 py-2 border-b border-white/[0.06] last:border-0">
                <div className="min-w-0 flex flex-col gap-1">
                  <span className="text-sm font-medium truncate">{item.asset_name}</span>
                  <span className="flex items-center gap-2 text-xs text-text-secondary">
                    <TypePill type={item.type} />
                    {formatDate(item.date)}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span className={cn('text-sm font-semibold whitespace-nowrap mr-1', item.type === 'resgate' ? 'text-amber-500' : '')}>
                    {item.type === 'resgate' ? '− ' : '+ '}{brl(Number(item.amount))}
                  </span>
                  <button onClick={() => openEdit(item)} className="w-8 h-8 rounded-full text-text-secondary hover:bg-white/[0.08] hover:text-foreground flex items-center justify-center opacity-60 group-hover:opacity-100 transition cursor-pointer" title="Editar" aria-label="Editar">
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => setDeleteConfirmId(item.id)} className="w-8 h-8 rounded-full text-danger hover:bg-danger/10 flex items-center justify-center opacity-60 group-hover:opacity-100 transition cursor-pointer" title="Excluir" aria-label="Excluir">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </aside>
        </div>

        {/* Delete Confirmation Modal */}
        <Modal 
          isOpen={!!deleteConfirmId} 
          onClose={() => setDeleteConfirmId(null)} 
          title="Confirmar Exclusão"
        >
          <div className="space-y-6">
            <p className="text-text-secondary text-center">
              Deseja realmente excluir este aporte?
            </p>
            <div className="flex gap-4">
              <button onClick={() => setDeleteConfirmId(null)} className="flex-1 btn-secondary">Cancelar</button>
              <button onClick={() => deleteConfirmId && handleDelete(deleteConfirmId)} className="flex-1 bg-red-500 hover:bg-red-600 text-white font-bold py-3 rounded-xl">Excluir</button>
            </div>
          </div>
        </Modal>

        {/* Bulk Delete Confirmation Modal */}
        <Modal 
          isOpen={isBulkDeleteConfirmOpen} 
          onClose={() => setIsBulkDeleteConfirmOpen(false)} 
          title="Confirmar Exclusão em Massa"
        >
          <div className="space-y-6">
            <p className="text-text-secondary text-center">
              Tem certeza que deseja excluir os <strong>{selectedInvestmentIds.length}</strong> aportes selecionados? Esta ação não pode ser desfeita.
            </p>
            <div className="flex gap-4">
              <button onClick={() => setIsBulkDeleteConfirmOpen(false)} className="flex-1 btn-secondary">Cancelar</button>
              <button onClick={handleBulkDelete} className="flex-1 bg-red-500 hover:bg-red-600 text-white font-bold py-3 rounded-xl transition-colors">Excluir Todos</button>
            </div>
          </div>
        </Modal>

        {selectedInvestmentIds.length > 0 && (
          <div className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 glass !bg-panel/90 px-5 py-3 rounded-full flex items-center gap-5 shadow-2xl animate-fade-in-up">
            <span className="text-sm font-semibold text-text">
              {selectedInvestmentIds.length} {selectedInvestmentIds.length === 1 ? 'item selecionado' : 'itens selecionados'}
            </span>
            <div className="flex gap-2">
              <button 
                onClick={() => setIsBulkDeleteConfirmOpen(true)}
                className="h-9 px-4 bg-danger/15 hover:bg-danger/25 text-danger font-semibold rounded-full text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Excluir
              </button>
              <button 
                onClick={() => setSelectedInvestmentIds([])}
                className="h-9 px-3 hover:bg-white/[0.08] text-text-secondary hover:text-foreground font-semibold rounded-full text-xs transition-all cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        <Modal 
          isOpen={isModalOpen} 
          onClose={() => setIsModalOpen(false)} 
          title={editingItem ? 'Editar Lançamento' : 'Novo Lançamento'}
        >
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Ativo / Descrição</label>
                <input {...register('asset_name')} className="input-field" placeholder="Ex: PETR4, Tesouro..." required />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Tipo de Lançamento</label>
                <select {...register('type')} className="input-field" required>
                  <option value="aporte" className="bg-[#0c0c10] text-white">Aporte (Investimento)</option>
                  <option value="resgate" className="bg-[#0c0c10] text-white">Resgate (Retirada)</option>
                  <option value="rendimento" className="bg-[#0c0c10] text-white">Rendimento Manual</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Valor</label>
                <input type="number" step="0.01" {...register('amount')} className="input-field" required />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Data</label>
                <input type="date" {...register('date')} className="input-field" required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Categoria</label>
                <select {...register('category_id')} className="input-field" required>
                  <option value="" className="bg-[#0c0c10] text-white">Selecione...</option>
                  {categories.map(c => <option key={c.id} value={c.id} className="bg-[#0c0c10] text-white">{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Corretora/Banco</label>
                <select {...register('bank_id')} className="input-field" required>
                  <option value="" className="bg-[#0c0c10] text-white">Selecione...</option>
                  {banks.map(b => <option key={b.id} value={b.id} className="bg-[#0c0c10] text-white">{b.name}{b.people?.name ? ` (${b.people.name})` : ''}</option>)}
                </select>
              </div>
              
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Notas</label>
              <textarea {...register('notes')} className="input-field h-24 resize-none" />
            </div>
            <div className="pt-4 flex gap-3">
              <button type="button" onClick={() => setIsModalOpen(false)} className="btn-secondary flex-1">Cancelar</button>
              <button type="submit" className="btn-primary flex-1">Salvar</button>
            </div>
          </form>
        </Modal>

        <Modal 
          isOpen={isUpdateBalanceModalOpen} 
          onClose={() => setIsUpdateBalanceModalOpen(false)} 
          title="Atualizar Saldo"
        >
          <form onSubmit={handleSubmit(onUpdateBalanceSubmit)} className="space-y-4">
            <p className="text-sm text-text-secondary mb-4">
              Selecione o ativo e informe o saldo total atual dele. O sistema criará um lançamento de rendimento automaticamente com a diferença.
            </p>
            <div>
              <label className="block text-sm font-medium mb-1">Selecione o Ativo</label>
              <select 
                className="input-field" 
                required
                value={selectedAssetName || ''}
                onChange={(e) => {
                  const selected = uniqueAssets.find(a => a.asset_name === e.target.value);
                  if (selected) {
                    setValue('asset_name', selected.asset_name);
                    setValue('category_id', selected.category_id);
                    setValue('bank_id', selected.bank_id);
                  } else {
                    setValue('asset_name', '');
                  }
                }}
              >
                <option value="" className="bg-[#0c0c10] text-white">Selecione...</option>
                {uniqueAssets.map((a: any) => (
                  <option key={a.asset_name} value={a.asset_name} className="bg-[#0c0c10] text-white">{a.asset_name}</option>
                ))}
              </select>
              <input type="hidden" {...register('asset_name')} />
              <input type="hidden" {...register('category_id')} />
              <input type="hidden" {...register('bank_id')} />
              </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Novo Saldo Total (R$)</label>
                <input type="number" step="0.01" {...register('novo_saldo')} className="input-field" required />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Data da Atualização</label>
                <input type="date" {...register('date')} className="input-field" required />
              </div>
            </div>
            <div className="pt-4 flex gap-3">
              <button type="button" onClick={() => setIsUpdateBalanceModalOpen(false)} className="btn-secondary flex-1">Cancelar</button>
              <button type="submit" className="bg-green-600 hover:bg-green-700 text-white font-bold py-3 rounded-xl flex-1 transition-colors">Atualizar Saldo</button>
            </div>
          </form>
        </Modal>

        <Modal 
          isOpen={!!selectedHistoryAsset} 
          onClose={() => setSelectedHistoryAsset(null)} 
          title={`Histórico: ${selectedHistoryAsset?.asset_name}`}
        >
          {selectedHistoryAsset?.transactions?.length > 0 && (
            <div className="flex justify-end mb-4 border-b border-white/[0.04] pb-4">
              <button 
                onClick={() => {
                  if (selectedHistoryAsset) {
                    const ids = selectedHistoryAsset.transactions.map((t: any) => t.id);
                    setSelectedInvestmentIds(ids);
                    setSelectedHistoryAsset(null);
                    setIsBulkDeleteConfirmOpen(true);
                  }
                }}
                className="px-4 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 font-bold rounded-xl text-xs transition-colors flex items-center gap-1.5 border border-red-500/20"
              >
                <Trash2 className="w-4 h-4" /> Excluir Ativo Inteiro
              </button>
            </div>
          )}
          <div className="max-h-[60vh] overflow-y-auto pr-2 space-y-3 custom-scrollbar">
             {selectedHistoryAsset?.transactions.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()).map((item: any) => (
                <div key={item.id} className="p-4 bg-panel border border-border rounded-xl flex items-center justify-between group">
                   <div>
                     <div className="flex items-center gap-2 mb-1.5">
                        {item.type === 'aporte' && <span className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-blue-500/10 text-blue-500">Aporte</span>}
                        {item.type === 'rendimento' && <span className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-green-500/10 text-green-500">Rendimento</span>}
                        {item.type === 'resgate' && <span className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-orange-500/10 text-orange-500">Resgate</span>}
                        {(!item.type || (item.type !== 'aporte' && item.type !== 'rendimento' && item.type !== 'resgate')) && <span className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-blue-500/10 text-blue-500">Aporte</span>}
                     </div>
                     <p className="text-sm font-semibold">{formatDate(item.date)}</p>
                     {item.notes && <p className="text-xs text-text-secondary mt-1">{item.notes}</p>}
                   </div>
                   <div className="text-right flex flex-col justify-between h-full">
                     <p className={`font-black text-sm ${item.type === 'resgate' ? 'text-orange-500' : 'text-white'}`}>
                        {item.type === 'resgate' ? '-' : ''}R$ {Number(item.amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                     </p>
                     <div className="flex items-center justify-end gap-1 mt-2 opacity-100 sm:opacity-0 group-hover:opacity-100 transition-opacity">
                        <button onClick={() => { setSelectedHistoryAsset(null); openEdit(item); }} className="p-1.5 hover:bg-white/10 rounded-lg text-text-secondary transition-colors" title="Editar">
                           <Edit2 className="w-4 h-4" />
                        </button>
                        <button onClick={() => { setSelectedHistoryAsset(null); setDeleteConfirmId(item.id); }} className="p-1.5 hover:bg-red-500/20 rounded-lg text-red-500 transition-colors" title="Excluir">
                           <Trash2 className="w-4 h-4" />
                        </button>
                     </div>
                   </div>
                </div>
             ))}
             {selectedHistoryAsset?.transactions.length === 0 && (
                <p className="text-center text-text-secondary py-8">Nenhuma movimentação encontrada.</p>
             )}
          </div>
        </Modal>
      </div>
    </SidebarLayout>
  );
}
