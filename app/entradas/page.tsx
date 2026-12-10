'use client';

import React, { useEffect, useState } from 'react';
import { supabase, getHouseholdUser } from '@/lib/supabase';
import { handleSupabaseError, formatDate, cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import Modal from '@/components/ui/modal';
import { Plus, Edit2, Trash2, Search, Filter, Calendar as CalendarIcon, AlertCircle, RefreshCcw, Check, TrendingUp } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { format } from 'date-fns';
import SidebarLayout from '@/components/sidebar-layout';
import { toast } from '@/components/toast';

// Mesma paleta categórica do dashboard (validada no fundo escuro)
const CAT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const CAT_OTHER = '#5D6168';

export default function EntradasPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [filters, setFilters] = useState({
    startDate: '',
    endDate: '',
    category: '',
    search: '',
    person: ''
  });
  
  const [people, setPeople] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [banks, setBanks] = useState<any[]>([]);

  const { register, handleSubmit, reset, setValue } = useForm();

  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Bulk Selection States
  const [selectedIncomeIds, setSelectedIncomeIds] = useState<string[]>([]);
  const [isBulkDeleteConfirmOpen, setIsBulkDeleteConfirmOpen] = useState(false);

  const fetchHelpers = React.useCallback(async () => {
    try {
      const { data: { user }, error: authError } = await getHouseholdUser();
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

      const [p, c, b] = await Promise.all([
        fetchTable('people', supabase.from('people').select('*').eq('user_id', user.id)),
        fetchTable('categories', supabase.from('categories').select('*').eq('type', 'income').eq('user_id', user.id)),
        fetchTable('banks', supabase.from('banks').select('*, people:person_id(name)').eq('user_id', user.id))
      ]);

      setPeople(p);
      setCategories(c);
      setBanks(b);
    } catch (error) {
      console.error('Error fetching helpers:', error);
    }
  }, []);

  const fetchData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setSelectedIncomeIds([]);
    try {
      const { data: { user }, error: authError } = await getHouseholdUser();
      if (authError) throw authError;
      if (!user) return;

      let query = supabase
        .from('incomes')
        .select('*, people(name), categories(name), banks(name)')
        .eq('user_id', user.id);
      
      if (filters.category) query = query.eq('category_id', filters.category);
      if (filters.person) query = query.eq('person_id', filters.person);
      if (filters.startDate) {
        query = query.gte('date', filters.startDate);
      }
      if (filters.endDate) {
        query = query.lte('date', filters.endDate);
      }
      if (filters.search) {
        query = query.ilike('description', `%${filters.search}%`);
      }

      const { data: result, error: fetchError } = await query.order('date', { ascending: false });
      if (fetchError) throw fetchError;
      setData(result || []);
    } catch (error: any) {
      setError(handleSupabaseError(error, 'Erro ao carregar dados de entradas.'));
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
      const { data: { user } } = await getHouseholdUser();
      if (!user) return;

      const dateOnly = formData.date.split('T')[0];
      const dateToSave = `${dateOnly}T12:00:00`;
      
      const payload = {
        description: formData.description,
        amount: Number(formData.amount),
        date: dateToSave,
        category_id: formData.category_id,
        person_id: formData.person_id,
        bank_id: formData.bank_id || null,
        notes: formData.notes || null,
        status: formData.status || 'paid',
        user_id: user.id
      };

      if (editingItem) {
        const { error } = await supabase.from('incomes').update(payload).eq('id', editingItem.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('incomes').insert([payload]);
        if (error) throw error;
      }

      setIsModalOpen(false);
      setEditingItem(null);
      reset();
      fetchData();
    } catch (error: any) {
      console.error('Error saving income:', error);
      toast.error(`Erro ao salvar entrada: ${error.message || 'Verifique os campos e tente novamente.'}`);
    }
  };

  const openEdit = (item: any) => {
    setEditingItem(item);
    Object.keys(item).forEach(key => {
      if (key === 'amount') {
        setValue(key, Number(item[key]));
      } else if (key === 'date' && item[key]) {
        setValue(key, item[key].split('T')[0]);
      } else {
        setValue(key, item[key]);
      }
    });
    setValue('status', item.status || 'paid');
    setIsModalOpen(true);
  };

  const handleConfirmReceipt = async (id: string) => {
    try {
      const { error } = await supabase
        .from('incomes')
        .update({ status: 'paid', date: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      await fetchData();
    } catch (error: any) {
      toast.error(`Erro ao confirmar recebimento: ${error.message}`);
    }
  };

  const handleBulkMarkReceived = async () => {
    try {
      const { error } = await supabase
        .from('incomes')
        .update({ status: 'paid' })
        .in('id', selectedIncomeIds);
      if (error) throw error;
      setSelectedIncomeIds([]);
      await fetchData();
      toast.success('Receitas marcadas como recebidas com sucesso!');
    } catch (err: any) {
      console.error('Error bulk updating incomes:', err);
      toast.error(`Erro ao atualizar receitas: ${err.message}`);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const { error } = await supabase.from('incomes').delete().eq('id', id);
      if (error) throw error;
      setDeleteConfirmId(null);
      await fetchData();
    } catch (error: any) {
      console.error('Error deleting income:', error);
    }
  };

  const handleBulkDelete = async () => {
    try {
      const { error } = await supabase.from('incomes').delete().in('id', selectedIncomeIds);
      if (error) throw error;
      setSelectedIncomeIds([]);
      setIsBulkDeleteConfirmOpen(false);
      await fetchData();
    } catch (error: any) {
      console.error('Error bulk deleting incomes:', error);
    }
  };

  const total = data.reduce((sum, item) => sum + Number(item.amount), 0);

  const brl = (n: number, decimals = 2) =>
    `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

  // ---------- Dados derivados da lista filtrada ----------
  const receivedTotal = data.filter(i => i.status !== 'pending').reduce((s, i) => s + Number(i.amount), 0);
  const pendingItems = data.filter(i => i.status === 'pending');
  const pendingTotal = pendingItems.reduce((s, i) => s + Number(i.amount), 0);

  const monthMap: Record<string, number> = {};
  data.forEach(i => {
    const k = String(i.date).slice(0, 7);
    monthMap[k] = (monthMap[k] || 0) + Number(i.amount);
  });
  const monthKeys = Object.keys(monthMap).sort();
  // Preenche os meses sem entrada entre o primeiro e o último, para o gráfico não pular meses
  const allMonthKeys: string[] = [];
  if (monthKeys.length) {
    const [fy, fm] = monthKeys[0].split('-').map(Number);
    const [ly, lm] = monthKeys[monthKeys.length - 1].split('-').map(Number);
    for (let y = fy, m = fm; y < ly || (y === ly && m <= lm); m === 12 ? (y++, m = 1) : m++) {
      allMonthKeys.push(`${y}-${String(m).padStart(2, '0')}`);
    }
  }
  const monthly = allMonthKeys.slice(-12).map(k => {
    const [y, m] = k.split('-').map(Number);
    const d = new Date(y, m - 1, 1);
    return {
      key: k,
      label: d.toLocaleString('pt-BR', { month: 'short' }).replace('.', '').toUpperCase(),
      full: d.toLocaleString('pt-BR', { month: 'long', year: 'numeric' }),
      value: monthMap[k] || 0
    };
  });
  const maxMonth = Math.max(1, ...monthly.map(m => m.value));
  const avgMonth = monthKeys.length ? total / monthKeys.length : 0;

  const catColor = (name?: string) => {
    const idx = categories.findIndex(c => c.name === name);
    return idx >= 0 && idx < CAT_COLORS.length ? CAT_COLORS[idx] : CAT_OTHER;
  };
  const groupBy = (keyFn: (i: any) => string) => {
    const map: Record<string, number> = {};
    data.forEach(i => { const k = keyFn(i); map[k] = (map[k] || 0) + Number(i.amount); });
    return Object.entries(map).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  };
  const byCategory = groupBy(i => i.categories?.name || 'Sem categoria');
  const byPerson = groupBy(i => i.people?.name || 'Sem pessoa');
  const byBank = groupBy(i => i.banks?.name || 'Sem banco');

  // Atalhos de período
  const today = new Date();
  const ymd = (d: Date) => format(d, 'yyyy-MM-dd');
  const presets = [
    { key: 'month', label: 'Este mês', start: ymd(new Date(today.getFullYear(), today.getMonth(), 1)), end: ymd(new Date(today.getFullYear(), today.getMonth() + 1, 0)) },
    { key: 'prev', label: 'Mês passado', start: ymd(new Date(today.getFullYear(), today.getMonth() - 1, 1)), end: ymd(new Date(today.getFullYear(), today.getMonth(), 0)) },
    { key: '3m', label: 'Últimos 3 meses', start: ymd(new Date(today.getFullYear(), today.getMonth() - 2, 1)), end: ymd(new Date(today.getFullYear(), today.getMonth() + 1, 0)) },
    { key: 'year', label: 'Este ano', start: ymd(new Date(today.getFullYear(), 0, 1)), end: ymd(new Date(today.getFullYear(), 11, 31)) },
    { key: 'all', label: 'Tudo', start: '', end: '' },
  ];
  const activePreset = presets.find(p => p.start === filters.startDate && p.end === filters.endDate)?.key;
  const periodText = activePreset === 'all' ? 'desde o início'
    : activePreset ? presets.find(p => p.key === activePreset)!.label.toLowerCase()
    : 'no período';

  const fieldClass = 'h-10 bg-white/[0.04] border border-white/[0.10] rounded-full px-4 text-sm text-foreground focus:outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20 transition-all cursor-pointer';
  const optionClass = 'bg-[#0c0c10] text-white';

  const toggleSelect = (id: string, checked: boolean) =>
    setSelectedIncomeIds(prev => (checked ? [...prev, id] : prev.filter(x => x !== id)));

  const StatusPill = ({ pending }: { pending: boolean }) => (
    <span className={cn(
      'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap',
      pending ? 'bg-amber-500/[0.12] text-amber-500' : 'bg-accent/[0.14] text-accent'
    )}>
      <span className={cn('w-1.5 h-1.5 rounded-full', pending ? 'bg-amber-500' : 'bg-accent')} />
      {pending ? 'Pendente' : 'Recebido'}
    </span>
  );

  const CategoryPill = ({ name }: { name?: string }) => (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.05] text-[12px] font-medium whitespace-nowrap max-w-[180px]">
      <span className="w-2 h-2 rounded-[3px] shrink-0" style={{ backgroundColor: catColor(name) }} />
      <span className="truncate">{name || 'Sem categoria'}</span>
    </span>
  );

  const BreakdownCard = ({ title, subtitle, rows, colorFn }: { title: string; subtitle: string; rows: { name: string; value: number }[]; colorFn?: (n: string) => string }) => {
    const max = Math.max(1, ...rows.map(r => r.value));
    return (
      <div className="card !p-5 flex flex-col gap-4">
        <div>
          <h3 className="font-semibold text-lg">{title}</h3>
          <p className="text-xs text-text-secondary mt-0.5">{subtitle}</p>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-text-secondary">Sem entradas no período.</p>
        ) : rows.slice(0, 8).map(r => (
          <div key={r.name} className="flex flex-col gap-1.5">
            <div className="flex justify-between gap-2 text-sm">
              <span className="flex items-center gap-2 min-w-0">
                {colorFn && <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: colorFn(r.name) }} />}
                <span className="truncate">{r.name}</span>
              </span>
              <span className="font-semibold whitespace-nowrap">{brl(r.value, 0)}</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
              <div
                className={cn('h-full rounded-full', !colorFn && 'bg-foreground/70')}
                style={{ width: `${(r.value / max) * 100}%`, ...(colorFn ? { backgroundColor: colorFn(r.name) } : {}) }}
              />
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Primeira carga: mostra barras piscando em vez de "R$ 0"
  const firstLoad = loading && data.length === 0;

  return (
    <SidebarLayout>
      <div className="flex flex-col gap-4">
        {/* Cabeçalho */}
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex flex-col gap-2 min-w-0">
            <span className="self-start inline-flex items-center gap-2 font-mono text-xs uppercase text-text-secondary border border-white/[0.16] rounded-full px-3 py-1">
              <span className="w-[7px] h-[7px] bg-accent rounded-[2px]" />
              Entradas
            </span>
            <h1 className="font-display font-semibold text-[30px] sm:text-[40px] leading-[1.04]">
              {data.length === 0 && !loading ? 'Nenhuma entrada no período.' : firstLoad ? (
                <span className="skeleton inline-block align-middle w-[min(320px,70vw)] h-[0.85em] rounded-[12px]" aria-label="Carregando" />
              ) : (
                <>
                  <span className="text-accent font-extrabold">{brl(total, 0)}</span>
                  {` ${periodText}.`}
                </>
              )}
            </h1>
            <p className="text-text-secondary text-sm">Gestão de recebimentos e receitas</p>
          </div>
          <button
            onClick={() => { setEditingItem(null); reset(); setIsModalOpen(true); }}
            className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm"
          >
            <Plus className="w-4 h-4" /> Nova entrada
          </button>
        </header>

        {/* Atalhos de período */}
        <div className="flex flex-wrap items-center gap-2">
          {presets.map(p => (
            <button
              key={p.key}
              onClick={() => setFilters({ ...filters, startDate: p.start, endDate: p.end })}
              className={cn(
                'h-9 px-4 rounded-full text-sm transition-colors cursor-pointer',
                activePreset === p.key ? 'bg-accent text-on-accent font-semibold' : 'glass text-text-secondary hover:text-foreground'
              )}
            >
              {p.label}
            </button>
          ))}
        </div>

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

        {/* Números do período */}
        <section className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><TrendingUp className="w-3.5 h-3.5 text-accent" />Total</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(total)}</>}</span>
            <span className="text-xs text-text-secondary">{data.length} {data.length === 1 ? 'lançamento' : 'lançamentos'}</span>
          </div>
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-accent" />Recebido</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(receivedTotal)}</>}</span>
            <div className="h-1.5 rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-accent" style={{ width: `${total > 0 ? (receivedTotal / total) * 100 : 0}%` }} />
            </div>
          </div>
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-amber-500" />A receber</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(pendingTotal)}</>}</span>
            <span className="text-xs text-text-secondary">{pendingItems.length > 0 ? `${pendingItems.length} a confirmar` : 'Nada pendente'}</span>
          </div>
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono">Média por mês</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(avgMonth)}</>}</span>
            <span className="text-xs text-text-secondary">{monthKeys.length} {monthKeys.length === 1 ? 'mês' : 'meses'} com entradas</span>
          </div>
        </section>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          <div className="xl:col-span-9 flex flex-col gap-4 min-w-0">
            {/* Por mês */}
            {monthly.length > 1 && (
              <div className="card !p-5 flex flex-col gap-4">
                <div className="flex flex-wrap justify-between items-baseline gap-3">
                  <h3 className="font-semibold text-lg">Entradas por mês</h3>
                  <span className="text-xs text-text-secondary">Média {brl(avgMonth, 0)}</span>
                </div>
                <div className="flex items-end gap-2 sm:gap-3 h-[150px]">
                  {monthly.map(m => (
                    <div key={m.key} className="flex-1 min-w-0 flex flex-col items-center gap-1.5 h-full justify-end group" title={`${m.full}: ${brl(m.value)}`}>
                      <span className="text-[11px] font-semibold opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">{brl(m.value, 0)}</span>
                      <div
                        className={cn('w-full max-w-[44px] rounded-t-[6px] rounded-b-[2px] transition-colors', m.key === format(today, 'yyyy-MM') ? 'bg-accent' : 'bg-accent/45 group-hover:bg-accent/70')}
                        style={m.value > 0 ? { height: `${Math.max(3, (m.value / maxMonth) * 100)}%` } : { height: '2px', opacity: 0.35 }}
                      />
                      <span className="font-mono text-[10px] text-text-secondary">{m.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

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
                  placeholder="Pesquisar descrição..."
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

              <select
                value={filters.person}
                onChange={(e) => setFilters({ ...filters, person: e.target.value })}
                className={cn(fieldClass, 'min-w-[150px]')}
              >
                <option value="" className={optionClass}>Todas as pessoas</option>
                {people.map(p => <option key={p.id} value={p.id} className={optionClass}>{p.name}</option>)}
              </select>

              <button
                onClick={() => setFilters({ startDate: '', endDate: '', category: '', search: '', person: '' })}
                className="h-10 px-3 text-sm text-text-secondary hover:text-foreground font-medium transition-colors cursor-pointer"
              >
                Limpar filtros
              </button>
            </div>

            {/* Lista */}
            <div className="card !p-0 relative overflow-hidden">
              {loading ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-text-secondary">
                  <RefreshCcw className="w-6 h-6 text-accent animate-spin" />
                  <p className="font-medium text-sm">Carregando entradas...</p>
                </div>
              ) : data.length === 0 ? (
                <div className="py-16 text-center text-text-secondary text-sm">Nenhum registro encontrado.</div>
              ) : (
                <>
                  {/* Desktop */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/[0.08]">
                          <th className="pl-5 py-3.5 w-10">
                            <input
                              type="checkbox"
                              checked={data.length > 0 && selectedIncomeIds.length === data.length}
                              onChange={(e) => setSelectedIncomeIds(e.target.checked ? data.map(item => item.id) : [])}
                              className="checkbox-custom"
                              aria-label="Selecionar todos"
                            />
                          </th>
                          {['Data', 'Descrição', 'Categoria', 'Pessoa', 'Banco', 'Status'].map(h => (
                            <th key={h} className="py-3.5 pr-4 tag-mono !text-[11px] font-normal">{h}</th>
                          ))}
                          <th className="py-3.5 pr-4 tag-mono !text-[11px] font-normal text-right">Valor</th>
                          <th className="py-3.5 pr-5 tag-mono !text-[11px] font-normal text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.map((item) => {
                          const selected = selectedIncomeIds.includes(item.id);
                          return (
                            <tr
                              key={item.id}
                              className={cn(
                                'group border-b border-white/[0.06] last:border-0 transition-colors',
                                selected ? 'bg-accent/[0.06]' : 'hover:bg-white/[0.03]'
                              )}
                            >
                              <td className="pl-5 py-3">
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={(e) => toggleSelect(item.id, e.target.checked)}
                                  className="checkbox-custom"
                                  aria-label={`Selecionar ${item.description}`}
                                />
                              </td>
                              <td className="py-3 pr-4 text-sm text-text-secondary whitespace-nowrap">{formatDate(item.date)}</td>
                              <td className="py-3 pr-4"><span className="text-sm font-medium truncate block max-w-[320px]">{item.description}</span></td>
                              <td className="py-3 pr-4"><CategoryPill name={item.categories?.name} /></td>
                              <td className="py-3 pr-4 text-sm text-text-secondary whitespace-nowrap">{item.people?.name || '—'}</td>
                              <td className="py-3 pr-4 text-sm text-text-secondary whitespace-nowrap">{item.banks?.name || '—'}</td>
                              <td className="py-3 pr-4"><StatusPill pending={item.status === 'pending'} /></td>
                              <td className="py-3 pr-4 text-right text-sm font-semibold text-accent whitespace-nowrap">+ {brl(Number(item.amount))}</td>
                              <td className="py-3 pr-5">
                                <div className="flex items-center justify-end gap-1 opacity-60 group-hover:opacity-100 transition-opacity">
                                  {item.status === 'pending' && (
                                    <button
                                      onClick={() => handleConfirmReceipt(item.id)}
                                      className="w-8 h-8 rounded-full hover:bg-accent hover:text-on-accent text-accent flex items-center justify-center transition-colors cursor-pointer"
                                      title="Confirmar recebimento"
                                      aria-label="Confirmar recebimento"
                                    >
                                      <Check className="w-4 h-4" />
                                    </button>
                                  )}
                                  <button onClick={() => openEdit(item)} className="w-8 h-8 rounded-full hover:bg-white/[0.08] text-text-secondary hover:text-foreground flex items-center justify-center transition-colors cursor-pointer" title="Editar" aria-label="Editar">
                                    <Edit2 className="w-4 h-4" />
                                  </button>
                                  <button onClick={() => setDeleteConfirmId(item.id)} className="w-8 h-8 rounded-full hover:bg-danger/10 text-danger flex items-center justify-center transition-colors cursor-pointer" title="Excluir" aria-label="Excluir">
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Celular */}
                  <div className="md:hidden flex flex-col">
                    {data.map((item) => (
                      <div key={item.id} className="p-4 border-b border-white/[0.06] last:border-0 flex flex-col gap-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={selectedIncomeIds.includes(item.id)}
                              onChange={(e) => toggleSelect(item.id, e.target.checked)}
                              className="checkbox-custom shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-sm truncate">{item.description}</p>
                              <p className="text-xs text-text-secondary mt-0.5 truncate">
                                {formatDate(item.date)}{item.people?.name ? ` · ${item.people.name}` : ''}{item.banks?.name ? ` · ${item.banks.name}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="text-right flex flex-col items-end gap-1 shrink-0">
                            <p className="font-semibold text-sm text-accent whitespace-nowrap">+ {brl(Number(item.amount))}</p>
                            <StatusPill pending={item.status === 'pending'} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <CategoryPill name={item.categories?.name} />
                          <div className="flex items-center gap-1">
                            {item.status === 'pending' && (
                              <button onClick={() => handleConfirmReceipt(item.id)} className="w-9 h-9 rounded-full text-accent hover:bg-accent hover:text-on-accent flex items-center justify-center cursor-pointer" title="Confirmar recebimento">
                                <Check className="w-4 h-4" />
                              </button>
                            )}
                            <button onClick={() => openEdit(item)} className="w-9 h-9 rounded-full text-text-secondary hover:bg-white/[0.08] hover:text-foreground flex items-center justify-center cursor-pointer" title="Editar">
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button onClick={() => setDeleteConfirmId(item.id)} className="w-9 h-9 rounded-full text-danger hover:bg-danger/10 flex items-center justify-center cursor-pointer" title="Excluir">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-between items-center px-5 py-3.5 border-t border-white/[0.08] text-sm">
                    <span className="text-text-secondary">{data.length} {data.length === 1 ? 'lançamento' : 'lançamentos'}</span>
                    <span className="font-semibold">Total: <span className="text-accent">{brl(total)}</span></span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Coluna lateral */}
          <aside className="xl:col-span-3 grid grid-cols-1 md:grid-cols-3 xl:grid-cols-1 gap-4">
            <BreakdownCard title="Por categoria" subtitle="Da lista filtrada" rows={byCategory} colorFn={catColor} />
            <BreakdownCard title="Por pessoa" subtitle="Quem recebeu" rows={byPerson} />
            <BreakdownCard title="Por banco" subtitle="Onde o dinheiro entrou" rows={byBank} />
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
              Tem certeza que deseja excluir este registro? Esta ação não pode ser desfeita.
            </p>
            <div className="flex gap-4">
              <button 
                onClick={() => setDeleteConfirmId(null)}
                className="flex-1 btn-secondary"
              >
                Cancelar
              </button>
              <button 
                onClick={() => deleteConfirmId && handleDelete(deleteConfirmId)}
                className="flex-1 bg-red-500 hover:bg-red-600 text-white font-bold py-3 rounded-xl transition-colors"
              >
                Excluir
              </button>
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
              Tem certeza que deseja excluir as <strong>{selectedIncomeIds.length}</strong> entradas selecionadas? Esta ação não pode ser desfeita.
            </p>
            <div className="flex gap-4">
              <button onClick={() => setIsBulkDeleteConfirmOpen(false)} className="flex-1 btn-secondary">Cancelar</button>
              <button onClick={handleBulkDelete} className="flex-1 bg-red-500 hover:bg-red-600 text-white font-bold py-3 rounded-xl transition-colors">Excluir Todas</button>
            </div>
          </div>
        </Modal>

        {selectedIncomeIds.length > 0 && (
          <div className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 glass !bg-panel/90 px-5 py-3 rounded-full flex items-center gap-5 shadow-2xl animate-fade-in-up">
            <span className="text-sm font-semibold text-text">
              {selectedIncomeIds.length} {selectedIncomeIds.length === 1 ? 'item selecionado' : 'itens selecionados'}
            </span>
            <div className="flex gap-2">
              <button 
                onClick={handleBulkMarkReceived}
                className="h-9 px-4 bg-accent text-on-accent font-semibold rounded-full text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" /> Recebido
              </button>
              <button 
                onClick={() => setIsBulkDeleteConfirmOpen(true)}
                className="h-9 px-4 bg-danger/15 hover:bg-danger/25 text-danger font-semibold rounded-full text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Excluir
              </button>
              <button 
                onClick={() => setSelectedIncomeIds([])}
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
          title={editingItem ? 'Editar Entrada' : 'Nova Entrada'}
        >
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">Descrição</label>
              <input {...register('description')} className="input-field" required />
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Valor</label>
                <input type="number" step="0.01" {...register('amount')} className="input-field" required />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Data</label>
                <input type="date" {...register('date')} className="input-field" required />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Status</label>
                <select {...register('status')} className="input-field" required defaultValue="paid">
                  <option value="paid">Recebido</option>
                  <option value="pending">Pendente</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Categoria</label>
                <select {...register('category_id')} className="input-field" required>
                  <option value="">Selecione...</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Pessoa</label>
                <select {...register('person_id')} className="input-field" required>
                  <option value="">Selecione...</option>
                  {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Banco (Opcional)</label>
              <select {...register('bank_id')} className="input-field">
                <option value="">Selecione...</option>
                {banks.map(b => <option key={b.id} value={b.id}>{b.name}{b.people?.name ? ` (${b.people.name})` : ''}</option>)}
              </select>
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
      </div>
    </SidebarLayout>
  );
}
