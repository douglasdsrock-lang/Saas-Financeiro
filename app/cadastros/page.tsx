'use client';

import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { handleSupabaseError } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import Modal from '@/components/ui/modal';
import { 
  Plus, 
  Edit2, 
  Trash2, 
  Users, 
  Building2, 
  CreditCard, 
  Tags, 
  Repeat, 
  CheckCircle2, 
  AlertCircle,
  TrendingUp,
  TrendingDown,
  Wallet,
  RefreshCcw,
  Sparkles
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import SidebarLayout from '@/components/sidebar-layout';
import { cn } from '@/lib/utils';
import { BRAZIL_BANKS, findBrazilBank, bankColor } from '@/lib/banks';
import BankLogo from '@/components/bank-logo';
import { toast } from '@/components/toast';

type TabType = 'people' | 'banks' | 'credit_cards' | 'categories' | 'recurring_bills' | 'recurring_incomes';

// Mesma paleta categórica das outras telas (cor pela ordem dentro do tipo)
const CAT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const CAT_OTHER = '#5D6168';

export default function CadastrosPage() {
  const [activeTab, setActiveTab] = useState<TabType>('people');
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Helper data for forms
  const [people, setPeople] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [banks, setBanks] = useState<any[]>([]);
  const [creditCards, setCreditCards] = useState<any[]>([]);
  const [recurringBills, setRecurringBills] = useState<any[]>([]);
  const [recurringIncomes, setRecurringIncomes] = useState<any[]>([]);

  const { register, handleSubmit, reset, setValue, watch } = useForm();
  const paymentMethod = watch('payment_method');
  const categoryType = watch('type');
  const bankNameValue = watch('name');
  const bankColorValue = watch('color');
  const pickedBank = activeTab === 'banks' ? findBrazilBank(bankNameValue) : undefined;
  const [categoryBudgets, setCategoryBudgets] = useState<Record<string, number>>({});
  // Sugestão de limites pela média de gasto dos últimos 3 meses
  type BudgetSuggestion = { id: string; name: string; avg: number; current: number; value: string; checked: boolean };
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestSaving, setSuggestSaving] = useState(false);
  const [suggestions, setSuggestions] = useState<BudgetSuggestion[]>([]);
  const [suggestMonths, setSuggestMonths] = useState(3);

  const tabs = [
    { id: 'people', name: 'Pessoas', icon: Users },
    { id: 'banks', name: 'Bancos', icon: Building2 },
    { id: 'credit_cards', name: 'Cartões', icon: CreditCard },
    { id: 'categories', name: 'Categorias', icon: Tags },
    { id: 'recurring_bills', name: 'Contas Fixas', icon: Repeat },
    { id: 'recurring_incomes', name: 'Receitas Fixas', icon: Repeat },
  ];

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

      const [p, c, b, cc, budgetsData, rb, ri] = await Promise.all([
        fetchTable('people', supabase.from('people').select('*').eq('user_id', user.id)),
        fetchTable('categories', supabase.from('categories').select('*').eq('user_id', user.id)),
        fetchTable('banks', supabase.from('banks').select('*, people:person_id(name)').eq('user_id', user.id)),
        fetchTable('credit_cards', supabase.from('credit_cards').select('*').eq('user_id', user.id)),
        fetchTable('category_budgets', supabase.from('category_budgets').select('*').eq('user_id', user.id)),
        fetchTable('recurring_bills', supabase.from('recurring_bills').select('id, amount, active').eq('user_id', user.id)),
        fetchTable('recurring_incomes', supabase.from('recurring_incomes').select('id, amount, active').eq('user_id', user.id))
      ]);
      setPeople(p);
      setCategories(c);
      setBanks(b);
      setCreditCards(cc);
      setRecurringBills(rb);
      setRecurringIncomes(ri);

      const budgetsMap: Record<string, number> = {};
      budgetsData.forEach((item: any) => {
        budgetsMap[item.category_id] = Number(item.limit_amount);
      });
      setCategoryBudgets(budgetsMap);
    } catch (e) {
      console.error('Error fetching helpers:', e);
    }
  }, []);

  const fetchData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) return;

      let query = supabase.from(activeTab).select('*').eq('user_id', user.id);
      
      if (activeTab === 'recurring_bills') {
        query = supabase.from(activeTab).select('*, categories:category_id(name), people:responsible_id(name)').eq('user_id', user.id);
      } else if (activeTab === 'banks') {
        query = supabase.from(activeTab).select('*, people:person_id(name)').eq('user_id', user.id);
      } else if (activeTab === 'recurring_incomes') {
        query = supabase.from(activeTab).select('*, categories:category_id(name), people:person_id(name)').eq('user_id', user.id);
      }

      const { data: result, error: fetchError } = await query.order('created_at', { ascending: false });
      if (fetchError) throw fetchError;
      setData(result || []);
    } catch (error: any) {
      setError(handleSupabaseError(error, `Erro ao carregar dados de ${activeTab}.`));
    } finally {
      setLoading(false);
    }
  }, [activeTab]);

  useEffect(() => {
    fetchData();
    fetchHelpers();
    setEditingItem(null);
    reset({}); // Clear form when switching tabs
  }, [activeTab, fetchData, fetchHelpers, reset]);

  const onSubmit = async (formData: any) => {
    setError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;


      // Define allowed fields for each table to avoid schema pollution
      const allowedFieldsMap: Record<string, string[]> = {
        people: ['name', 'color'],
        categories: ['name', 'type', 'color'],
        banks: ['name', 'color', 'person_id'],
        credit_cards: ['name', 'bank_id', 'holder_id', 'closing_day', 'due_day', 'limit_amount', 'active'],
        recurring_bills: ['name', 'amount', 'due_day', 'category_id', 'responsible_id', 'payment_method', 'credit_card_id', 'active'],
        recurring_incomes: ['name', 'amount', 'due_day', 'category_id', 'person_id', 'bank_id', 'active']
      };

      const allowedFields = allowedFieldsMap[activeTab] || [];
      const payload: any = {};
      
      allowedFields.forEach(field => {
        if (formData[field] !== undefined) {
          payload[field] = formData[field];
        }
      });

      if (activeTab === 'credit_cards') {
        const selectedBank = banks.find(b => b.id === formData.bank_id);
        payload.bank = selectedBank ? selectedBank.name : '';
      }

      // Conversions
      if (payload.amount !== undefined) payload.amount = Number(payload.amount);
      if (payload.due_day !== undefined) payload.due_day = Number(payload.due_day);
      if (payload.closing_day !== undefined) payload.closing_day = Number(payload.closing_day);
      if (payload.limit_amount !== undefined) payload.limit_amount = Number(payload.limit_amount);
      if (payload.active !== undefined) payload.active = !!payload.active;

      const finalPayload = { ...payload, user_id: user.id };


      let insertedId = editingItem?.id;

      if (editingItem) {
        const { error } = await supabase.from(activeTab).update(finalPayload).eq('id', editingItem.id);
        if (error) throw error;
      } else {
        const { data: insertedData, error } = await supabase.from(activeTab).insert([finalPayload]).select();
        if (error) throw error;
        if (insertedData && insertedData.length > 0) {
          insertedId = insertedData[0].id;
        }
      }

      if (activeTab === 'categories' && insertedId) {
        try {
          if (formData.limit_amount && formData.type === 'expense' && Number(formData.limit_amount) > 0) {
            const { error: budgetError } = await supabase
              .from('category_budgets')
              .upsert({
                category_id: insertedId,
                limit_amount: Number(formData.limit_amount),
                user_id: user.id
              }, { onConflict: 'user_id,category_id' });
            if (budgetError) throw budgetError;
          } else {
            const { error: deleteError } = await supabase
              .from('category_budgets')
              .delete()
              .eq('category_id', insertedId)
              .eq('user_id', user.id);
            if (deleteError) throw deleteError;
          }
        } catch (e) {
          console.error('Error saving category budget limit:', e);
        }
      }

      setIsModalOpen(false);
      setEditingItem(null);
      reset({});
      fetchData();
      fetchHelpers();
    } catch (error: any) {
      console.error('Error saving:', error);
      const msg = handleSupabaseError(error, 'Erro ao salvar registro. Verifique se todos os campos obrigatórios estão preenchidos.');
      setError(msg);
      toast.error(msg);
    }
  };

  const openEdit = (item: any) => {
    setEditingItem(item);
    if (activeTab === 'categories') {
      const limit = categoryBudgets[item.id] || '';
      reset({ ...item, limit_amount: limit });
    } else {
      reset(item);
    }
    setIsModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    try {
      const { error } = await supabase.from(activeTab).delete().eq('id', id);
      if (error) throw error;

      setDeleteConfirmId(null);
      fetchData();
      fetchHelpers();
    } catch (error: any) {
      toast.error(`Erro ao excluir: ${error.message}`);
    }
  };

  const renderFormFields = () => {
    switch (activeTab) {
      case 'people':
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">Nome</label>
              <input {...register('name')} className="input-field" placeholder="Ex: João Silva ou Banco do Brasil" required />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Cor (Hex)</label>
              <input {...register('color')} className="input-field" placeholder="#000000" />
            </div>
          </div>
        );
      case 'banks':
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-2">Escolha o banco</label>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {BRAZIL_BANKS.map(b => {
                  const selected = pickedBank?.id === b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => {
                        const currentName = (bankNameValue || '').trim();
                        const keepName = currentName && findBrazilBank(currentName)?.id === b.id;
                        setValue('name', keepName ? currentName : b.name);
                        setValue('color', b.color);
                      }}
                      aria-pressed={selected}
                      className={cn(
                        'flex flex-col items-center gap-1.5 p-2 rounded-[14px] border text-[11px] font-medium leading-tight text-center transition-colors cursor-pointer',
                        selected ? 'border-accent bg-accent/[0.08]' : 'border-white/[0.08] hover:border-white/[0.2] bg-white/[0.02]'
                      )}
                    >
                      <BankLogo name={b.name} size={34} />
                      <span className="truncate w-full">{b.name}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-text-secondary mt-2">Não achou? Digite o nome e escolha a cor abaixo.</p>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Nome</label>
              <input {...register('name')} className="input-field" placeholder="Ex: Nubank Ale" required />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Cor</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(bankColorValue || '') ? bankColorValue : bankColor(bankNameValue, null, '#5D6168')}
                    onChange={(e) => setValue('color', e.target.value.toUpperCase())}
                    className="w-11 h-11 shrink-0 rounded-[12px] border border-white/[0.12] bg-transparent cursor-pointer p-1"
                    aria-label="Escolher cor do banco"
                  />
                  <input {...register('color')} className="input-field min-w-0" placeholder="Automática" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Titular (Pessoa)</label>
                <select {...register('person_id')} className="input-field" required>
                  <option value="" className="bg-[#0c0c10] text-white">Selecione...</option>
                  {people.map(p => <option key={p.id} value={p.id} className="bg-[#0c0c10] text-white">{p.name}</option>)}
                </select>
              </div>
            </div>
          </div>
        );
      case 'credit_cards':
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">Nome do Cartão</label>
              <input {...register('name')} className="input-field" placeholder="Ex: Nubank Platinum" required />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Banco</label>
                <select {...register('bank_id')} className="input-field" required>
                  <option value="">Selecione...</option>
                  {banks.map(b => <option key={b.id} value={b.id}>{b.name}{b.people?.name ? ` (${b.people.name})` : ''}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Titular</label>
                <select {...register('holder_id')} className="input-field" required>
                  <option value="">Selecione...</option>
                  {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Fechamento</label>
                <input type="number" min="1" max="31" {...register('closing_day')} className="input-field" placeholder="Dia" required />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Vencimento</label>
                <input type="number" min="1" max="31" {...register('due_day')} className="input-field" placeholder="Dia" required />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Limite</label>
                <input type="number" step="0.01" {...register('limit_amount')} className="input-field" placeholder="R$" required />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" {...register('active')} id="card_active" defaultChecked className="w-4 h-4 rounded border-border bg-panel text-accent focus:ring-accent" />
              <label htmlFor="card_active" className="text-sm font-medium">Cartão Ativo</label>
            </div>
          </div>
        );
      case 'categories':
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">Nome</label>
              <input {...register('name')} className="input-field" required />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Tipo</label>
              <select {...register('type')} className="input-field" required>
                <option value="income">Entrada</option>
                <option value="expense">Saída</option>
                <option value="investment">Investimento</option>
              </select>
            </div>
            {categoryType === 'expense' && (
              <div>
                <label className="block text-sm font-medium mb-1">Limite de Orçamento Mensal (R$ - Opcional)</label>
                <input type="number" step="0.01" {...register('limit_amount')} className="input-field" placeholder="Ex: 500.00" />
              </div>
            )}
          </div>
        );
      case 'recurring_bills':
      case 'recurring_incomes':
        const isBill = activeTab === 'recurring_bills';
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">Nome / Descrição</label>
              <input {...register('name')} className="input-field" required />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Valor</label>
                <input type="number" step="0.01" {...register('amount')} className="input-field" required />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Dia do Vencimento</label>
                <input type="number" min="1" max="31" {...register('due_day')} className="input-field" required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Categoria</label>
                <select {...register('category_id')} className="input-field" required>
                  <option value="">Selecione...</option>
                  {categories.filter(c => c.type === (isBill ? 'expense' : 'income')).map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">{isBill ? 'Responsável' : 'Pessoa'}</label>
                <select {...register(isBill ? 'responsible_id' : 'person_id')} className="input-field" required>
                  <option value="">Selecione...</option>
                  {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            </div>
            {isBill && (
              <>
                <div>
                  <label className="block text-sm font-medium mb-1">Método de Pagamento</label>
                  <select {...register('payment_method')} className="input-field" required>
                    <option value="Dinheiro">Dinheiro</option>
                    <option value="Pix">Pix</option>
                    <option value="Cartão de Crédito">Cartão de Crédito</option>
                    <option value="Cartão de Débito">Cartão de Débito</option>
                    <option value="Boleto">Boleto</option>
                  </select>
                </div>
                {paymentMethod === 'Cartão de Crédito' && (
                  <div>
                    <label className="block text-sm font-medium mb-1">Cartão de Crédito</label>
                    <select {...register('credit_card_id')} className="input-field" required>
                      <option value="">Selecione...</option>
                      {creditCards.map(cc => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
                    </select>
                  </div>
                )}
              </>
            )}
            {!isBill && (
              <div>
                <label className="block text-sm font-medium mb-1">Banco de Recebimento</label>
                <select {...register('bank_id')} className="input-field" required>
                  <option value="">Selecione...</option>
                  {banks.map(b => <option key={b.id} value={b.id}>{b.name}{b.people?.name ? ` (${b.people.name})` : ''}</option>)}
                </select>
              </div>
            )}
            <div className="flex items-center gap-2">
              <input type="checkbox" {...register('active')} id="active" defaultChecked className="w-4 h-4 rounded border-border bg-panel text-accent focus:ring-accent" />
              <label htmlFor="active" className="text-sm font-medium">Ativo</label>
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  // Arredonda a sugestão para cima, com 10% de folga, num valor redondo
  const roundLimit = (avg: number) => {
    const target = avg * 1.1;
    const step = target >= 1000 ? 100 : target >= 200 ? 50 : 10;
    return Math.max(step, Math.ceil(target / step) * step);
  };

  const openBudgetSuggestions = async () => {
    setSuggestOpen(true);
    setSuggestLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const monthStart = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01T00:00:00`;
      const from = new Date(now.getFullYear(), now.getMonth() - 3, 1);
      const to = new Date(now.getFullYear(), now.getMonth(), 1);
      const { data: rows, error } = await supabase
        .from('expenses')
        .select('amount, category_id, date, description')
        .eq('user_id', user.id)
        .gte('date', monthStart(from))
        .lt('date', monthStart(to));
      if (error) throw error;

      // Pagamento de fatura não entra: as compras do cartão já estão contadas na categoria delas
      const valid = (rows || []).filter((r: any) => r.category_id && !String(r.description || '').startsWith('Pagamento Fatura'));
      const monthsWithData = new Set(valid.map((r: any) => String(r.date).slice(0, 7))).size;
      const months = Math.max(1, Math.min(3, monthsWithData));
      const totals: Record<string, number> = {};
      valid.forEach((r: any) => { totals[r.category_id] = (totals[r.category_id] || 0) + Number(r.amount || 0); });

      const expenseCats = data.filter(c => c.type === 'expense');
      const list: BudgetSuggestion[] = expenseCats
        .map(c => {
          const avg = (totals[c.id] || 0) / months;
          const current = categoryBudgets[c.id] || 0;
          const suggested = avg > 0 ? roundLimit(avg) : 0;
          return {
            id: c.id,
            name: c.name,
            avg,
            current,
            value: suggested ? String(suggested) : current ? String(current) : '',
            checked: avg > 0 && !current,
          };
        })
        .filter(x => x.avg > 0 || x.current > 0)
        .sort((a, b) => b.avg - a.avg);
      setSuggestMonths(months);
      setSuggestions(list);
    } catch (e: any) {
      toast.error(`Erro ao calcular sugestões: ${e.message}`);
      setSuggestOpen(false);
    } finally {
      setSuggestLoading(false);
    }
  };

  const applyBudgetSuggestions = async () => {
    const chosen = suggestions.filter(x => x.checked && Number(x.value.replace(',', '.')) > 0);
    if (chosen.length === 0) return;
    setSuggestSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const payload = chosen.map(x => ({ category_id: x.id, limit_amount: Number(x.value.replace(',', '.')), user_id: user.id }));
      const { error } = await supabase.from('category_budgets').upsert(payload, { onConflict: 'user_id,category_id' });
      if (error) throw error;
      setCategoryBudgets(prev => {
        const next = { ...prev };
        payload.forEach(p => { next[p.category_id] = p.limit_amount; });
        return next;
      });
      toast.success(`${chosen.length} ${chosen.length === 1 ? 'limite definido' : 'limites definidos'}.`);
      setSuggestOpen(false);
    } catch (e: any) {
      toast.error(`Erro ao salvar limites: ${e.message}`);
    } finally {
      setSuggestSaving(false);
    }
  };

  const brl = (n: number, decimals = 2) =>
    `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

  // ---------- Resumo para os blocos de cima ----------
  const helperCount: Record<TabType, number> = {
    people: people.length,
    banks: banks.length,
    credit_cards: creditCards.length,
    categories: categories.length,
    recurring_bills: recurringBills.length,
    recurring_incomes: recurringIncomes.length,
  };
  const countFor = (id: TabType) => (id === activeTab && !loading ? data.length : helperCount[id]);
  const monthlyOf = (rows: any[]) => rows.filter(r => r.active !== false).reduce((s, r) => s + Number(r.amount || 0), 0);
  const billsList = activeTab === 'recurring_bills' && !loading ? data : recurringBills;
  const incomesList = activeTab === 'recurring_incomes' && !loading ? data : recurringIncomes;
  const tabHint: Record<TabType, string> = {
    people: 'Quem participa das finanças',
    banks: 'Contas e titulares',
    credit_cards: 'Fechamento, vencimento e limite',
    categories: 'Entradas, saídas e investimentos',
    recurring_bills: `${brl(monthlyOf(billsList), 0)} por mês`,
    recurring_incomes: `${brl(monthlyOf(incomesList), 0)} por mês`,
  };
  const tabDescription: Record<TabType, string> = {
    people: 'As pessoas que aparecem como responsáveis por gastos, titulares de contas e de cartões.',
    banks: 'Bancos e contas usados nas entradas, investimentos e pagamentos de fatura.',
    credit_cards: 'Os dias de fechamento e vencimento definem em qual fatura cada compra cai.',
    categories: 'Organizam entradas, saídas e investimentos. Categorias de saída podem ter limite de orçamento mensal.',
    recurring_bills: 'Contas que se repetem todo mês e entram na agenda e na projeção da Visão geral.',
    recurring_incomes: 'Receitas que se repetem todo mês e entram na projeção da Visão geral.',
  };

  const personName = (id?: string) => people.find(p => p.id === id)?.name;
  const bankById = (id?: string) => banks.find(b => b.id === id);
  const swatch = (color?: string, fallback = CAT_OTHER) => (color && /^#?[0-9a-fA-F]{3,8}$/.test(color) ? (color.startsWith('#') ? color : `#${color}`) : fallback);

  const openNew = () => { setEditingItem(null); reset({ active: true }); setIsModalOpen(true); };

  const ItemActions = ({ item }: { item: any }) => (
    <div className="flex items-center gap-1 opacity-60 group-hover:opacity-100 transition-opacity shrink-0">
      <button onClick={() => openEdit(item)} className="w-8 h-8 rounded-full hover:bg-white/[0.08] text-text-secondary hover:text-foreground flex items-center justify-center transition-colors cursor-pointer" title="Editar" aria-label={`Editar ${item.name}`}>
        <Edit2 className="w-4 h-4" />
      </button>
      <button onClick={() => setDeleteConfirmId(item.id)} className="w-8 h-8 rounded-full hover:bg-danger/10 text-danger flex items-center justify-center transition-colors cursor-pointer" title="Excluir" aria-label={`Excluir ${item.name}`}>
        <Trash2 className="w-4 h-4" />
      </button>
    </div>
  );

  const Avatar = ({ name, color }: { name?: string; color?: string }) => (
    <span
      className="w-10 h-10 rounded-full flex items-center justify-center font-semibold text-sm shrink-0 text-white"
      style={{ backgroundColor: swatch(color, '#338ced') }}
    >
      {(name || '?').trim().charAt(0).toUpperCase()}
    </span>
  );

  const TypePill = ({ type }: { type?: string }) => {
    const map: Record<string, { label: string; cls: string; dot: string }> = {
      income: { label: 'Entrada', cls: 'bg-accent/[0.14] text-accent', dot: 'bg-accent' },
      expense: { label: 'Saída', cls: 'bg-danger/[0.12] text-danger', dot: 'bg-danger' },
      investment: { label: 'Investimento', cls: 'bg-invest/[0.14] text-invest-text', dot: 'bg-invest' },
    };
    const t = map[type || ''] || map.investment;
    return (
      <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap', t.cls)}>
        <span className={cn('w-1.5 h-1.5 rounded-full', t.dot)} />
        {t.label}
      </span>
    );
  };

  const renderContent = () => {
    if (loading) {
      return (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-text-secondary">
          <RefreshCcw className="w-6 h-6 text-accent animate-spin" />
          <p className="font-medium text-sm">Carregando...</p>
        </div>
      );
    }
    if (data.length === 0) {
      return (
        <div className="py-16 flex flex-col items-center gap-4 text-center">
          <p className="text-sm text-text-secondary">Nenhum registro encontrado.</p>
          <button onClick={openNew} className="btn-primary !py-0 h-10 inline-flex items-center gap-1.5 text-sm">
            <Plus className="w-4 h-4" /> Cadastrar o primeiro
          </button>
        </div>
      );
    }

    switch (activeTab) {
      case 'people':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
            {data.map(item => {
              const nBanks = banks.filter(b => b.person_id === item.id).length;
              const nCards = creditCards.filter(c => c.holder_id === item.id).length;
              return (
                <div key={item.id} className="group flex items-center gap-3 p-4 rounded-[18px] bg-white/[0.03] border border-white/[0.07] hover:border-white/[0.14] transition-colors">
                  <Avatar name={item.name} color={item.color} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold truncate">{item.name}</p>
                    <p className="text-xs text-text-secondary mt-0.5">
                      {nBanks} {nBanks === 1 ? 'banco' : 'bancos'} · {nCards} {nCards === 1 ? 'cartão' : 'cartões'}
                    </p>
                  </div>
                  <ItemActions item={item} />
                </div>
              );
            })}
          </div>
        );

      case 'banks':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
            {data.map(item => {
              const nCards = creditCards.filter(c => c.bank_id === item.id).length;
              return (
                <div key={item.id} className="group flex items-center gap-3 p-4 rounded-[18px] bg-white/[0.03] border border-white/[0.07] hover:border-white/[0.14] transition-colors">
                  <BankLogo name={item.name} color={item.color} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold truncate">{item.name}</p>
                    <p className="text-xs text-text-secondary mt-0.5 truncate">
                      {item.people?.name ? `Titular: ${item.people.name}` : 'Sem titular'}{nCards > 0 ? ` · ${nCards} ${nCards === 1 ? 'cartão' : 'cartões'}` : ''}
                    </p>
                  </div>
                  <ItemActions item={item} />
                </div>
              );
            })}
          </div>
        );

      case 'credit_cards':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
            {data.map(item => {
              const bank = bankById(item.bank_id);
              const color = bankColor(findBrazilBank(bank?.name || item.bank) ? (bank?.name || item.bank) : item.name, bank?.color, '#338ced');
              return (
                <div key={item.id} className={cn('group relative flex flex-col gap-5 p-5 rounded-[22px] border border-white/[0.10] overflow-hidden', item.active === false && 'opacity-55')}>
                  <div className="absolute inset-0 pointer-events-none" style={{ background: `linear-gradient(135deg, ${color}38 0%, ${color}0d 55%, transparent 100%)` }} />
                  <div className="relative flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-base truncate">{item.name}</p>
                      <p className="text-xs text-text-secondary mt-0.5 truncate">
                        {bank?.name || item.bank || 'Sem banco'}{personName(item.holder_id) ? ` · ${personName(item.holder_id)}` : ''}
                      </p>
                    </div>
                    <BankLogo name={findBrazilBank(bank?.name || item.bank) ? (bank?.name || item.bank) : item.name} color={bank?.color} size={34} />
                  </div>
                  <div className="relative">
                    <p className="tag-mono !text-[10px]">Limite</p>
                    <p className="font-display font-semibold text-[22px] leading-tight tracking-tight">{brl(Number(item.limit_amount || 0))}</p>
                  </div>
                  <div className="relative flex items-end justify-between gap-2">
                    <div className="flex gap-5 text-sm">
                      <div>
                        <p className="tag-mono !text-[10px]">Fecha</p>
                        <p className="font-semibold">Dia {item.closing_day}</p>
                      </div>
                      <div>
                        <p className="tag-mono !text-[10px]">Vence</p>
                        <p className="font-semibold">Dia {item.due_day}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      {item.active === false && <span className="text-[11px] font-semibold text-text-secondary mr-1">Inativo</span>}
                      <ItemActions item={item} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        );

      case 'categories': {
        const groups = [
          { type: 'expense', title: 'Saídas' },
          { type: 'income', title: 'Entradas' },
          { type: 'investment', title: 'Investimentos' },
        ];
        return (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {groups.map(g => {
              const rows = data.filter(c => (g.type === 'investment' ? !['income', 'expense'].includes(c.type) : c.type === g.type));
              return (
                <div key={g.type} className="flex flex-col gap-2 p-4 rounded-[18px] bg-white/[0.03] border border-white/[0.07]">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <TypePill type={g.type} />
                    <span className="text-xs text-text-secondary">{rows.length} {rows.length === 1 ? 'categoria' : 'categorias'}</span>
                  </div>
                  {g.type === 'expense' && rows.length > 0 && (
                    <button
                      onClick={openBudgetSuggestions}
                      className="self-start inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold bg-accent/15 text-accent hover:bg-accent/25 transition-colors cursor-pointer mb-1"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Sugerir limites pela média
                    </button>
                  )}
                  {rows.length === 0 ? (
                    <p className="text-sm text-text-secondary py-2">Nenhuma ainda.</p>
                  ) : rows.map((item, idx) => (
                    <div key={item.id} className="group flex items-center gap-3 py-2 border-b border-white/[0.06] last:border-0">
                      <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: idx < CAT_COLORS.length ? CAT_COLORS[idx] : CAT_OTHER }} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{item.name}</p>
                        {g.type === 'expense' && (
                          <p className="text-xs text-text-secondary mt-0.5">
                            {categoryBudgets[item.id] ? <>Limite <span className="text-foreground font-semibold">{brl(categoryBudgets[item.id], 0)}</span>/mês</> : 'Sem limite'}
                          </p>
                        )}
                      </div>
                      <ItemActions item={item} />
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        );
      }

      case 'recurring_bills':
      case 'recurring_incomes': {
        const isBill = activeTab === 'recurring_bills';
        const sorted = [...data].sort((a, b) => Number(a.due_day) - Number(b.due_day));
        const activeTotal = monthlyOf(data);
        return (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <span className="text-text-secondary">Total ativo por mês: <span className={cn('font-semibold', isBill ? 'text-danger' : 'text-accent')}>{brl(activeTotal)}</span></span>
              <span className="text-text-secondary">{data.filter(r => r.active !== false).length} ativas de {data.length}</span>
            </div>
            {/* Desktop */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-white/[0.08]">
                    {['Dia', 'Nome', 'Categoria', isBill ? 'Responsável' : 'Pessoa', 'Status'].map(h => (
                      <th key={h} className="py-3 pr-4 tag-mono !text-[11px] font-normal">{h}</th>
                    ))}
                    <th className="py-3 pr-4 tag-mono !text-[11px] font-normal text-right">Valor</th>
                    <th className="py-3 tag-mono !text-[11px] font-normal text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map(item => (
                    <tr key={item.id} className={cn('group border-b border-white/[0.06] last:border-0 hover:bg-white/[0.03] transition-colors', item.active === false && 'opacity-55')}>
                      <td className="py-3 pr-4">
                        <span className="inline-flex flex-col items-center justify-center w-11 h-11 rounded-[12px] bg-white/[0.05] leading-none">
                          <span className="text-[9px] font-mono text-text-secondary">DIA</span>
                          <span className="text-base font-semibold">{item.due_day}</span>
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-sm font-medium">{item.name}</td>
                      <td className="py-3 pr-4 text-sm text-text-secondary">{item.categories?.name || '—'}</td>
                      <td className="py-3 pr-4 text-sm text-text-secondary">{item.people?.name || '—'}</td>
                      <td className="py-3 pr-4">
                        <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold', item.active ? 'bg-accent/[0.14] text-accent' : 'bg-white/[0.06] text-text-secondary')}>
                          <span className={cn('w-1.5 h-1.5 rounded-full', item.active ? 'bg-accent' : 'bg-text-secondary')} />
                          {item.active ? 'Ativo' : 'Inativo'}
                        </span>
                      </td>
                      <td className={cn('py-3 pr-4 text-right text-sm font-semibold whitespace-nowrap', isBill ? '' : 'text-accent')}>{isBill ? '− ' : '+ '}{brl(Number(item.amount))}</td>
                      <td className="py-3"><div className="flex justify-end"><ItemActions item={item} /></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Celular */}
            <div className="md:hidden flex flex-col">
              {sorted.map(item => (
                <div key={item.id} className={cn('group flex items-center gap-3 py-3 border-b border-white/[0.06] last:border-0', item.active === false && 'opacity-55')}>
                  <span className="inline-flex flex-col items-center justify-center w-11 h-11 rounded-[12px] bg-white/[0.05] leading-none shrink-0">
                    <span className="text-[9px] font-mono text-text-secondary">DIA</span>
                    <span className="text-base font-semibold">{item.due_day}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate">{item.name}</p>
                    <p className="text-xs text-text-secondary truncate mt-0.5">
                      {[item.categories?.name, item.people?.name, item.active ? null : 'Inativo'].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className={cn('text-sm font-semibold whitespace-nowrap', isBill ? '' : 'text-accent')}>{isBill ? '− ' : '+ '}{brl(Number(item.amount))}</span>
                    <ItemActions item={item} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      }
      default:
        return null;
    }
  };

  const activeTabInfo = tabs.find(t => t.id === activeTab);

  return (
    <SidebarLayout>
      <div className="flex flex-col gap-4">
        {/* Cabeçalho */}
        <header className="flex flex-col gap-2">
          <span className="self-start inline-flex items-center gap-2 font-mono text-xs uppercase text-text-secondary border border-white/[0.16] rounded-full px-3 py-1">
            <span className="w-[7px] h-[7px] bg-accent rounded-[2px]" />
            Cadastros
          </span>
          <h1 className="font-display font-semibold text-[30px] sm:text-[40px] leading-[1.04]">
            A base de tudo, <span className="text-accent font-extrabold">organizada.</span>
          </h1>
          <p className="text-text-secondary text-sm">Gerencie as entidades base do seu sistema</p>
        </header>

        {/* Abas como blocos com contagem */}
        <section className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-6 gap-3">
          {tabs.map(tab => {
            const id = tab.id as TabType;
            const active = activeTab === id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(id)}
                aria-pressed={active}
                className={cn(
                  'card !p-4 text-left flex flex-col gap-3 transition-all cursor-pointer',
                  active ? '!border-accent/70 ring-1 ring-accent/40' : 'hover:!border-white/[0.18]'
                )}
              >
                <span className="flex items-center justify-between">
                  <span className={cn('w-9 h-9 rounded-[11px] flex items-center justify-center', active ? 'bg-accent text-on-accent' : 'bg-white/[0.06] text-text-secondary')}>
                    <tab.icon className="w-4 h-4" />
                  </span>
                  <span className="font-display font-semibold text-[24px] leading-none">{countFor(id)}</span>
                </span>
                <span>
                  <span className="block font-semibold text-sm">{tab.name}</span>
                  <span className="block text-xs text-text-secondary mt-0.5 truncate">{tabHint[id]}</span>
                </span>
              </button>
            );
          })}
        </section>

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

        {/* Conteúdo da aba */}
        <div className="card !p-5 sm:!p-6 flex flex-col gap-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 max-w-[640px]">
              <h2 className="font-semibold text-[22px] flex items-center gap-2.5">
                {activeTabInfo && <activeTabInfo.icon className="w-5 h-5 text-accent" />}
                {activeTabInfo?.name}
              </h2>
              <p className="text-sm text-text-secondary mt-1">{tabDescription[activeTab]}</p>
            </div>
            <button onClick={openNew} className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm">
              <Plus className="w-4 h-4" /> Novo registro
            </button>
          </div>
          {renderContent()}
        </div>

        {/* Sugestão de limites de orçamento */}
        <Modal
          isOpen={suggestOpen}
          onClose={() => !suggestSaving && setSuggestOpen(false)}
          title="Sugerir limites"
          maxWidth="max-w-lg"
        >
          {suggestLoading ? (
            <div className="py-10 flex flex-col items-center gap-3 text-text-secondary">
              <RefreshCcw className="w-6 h-6 text-accent animate-spin" />
              <p className="text-sm">Calculando a média dos seus gastos…</p>
            </div>
          ) : suggestions.length === 0 ? (
            <div className="py-6 flex flex-col gap-4 text-center">
              <p className="text-sm text-text-secondary">Ainda não há gastos nos últimos 3 meses para calcular uma média.</p>
              <button onClick={() => setSuggestOpen(false)} className="btn-secondary">Fechar</button>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-text-secondary">
                Média de gasto por mês {suggestMonths === 1 ? 'do último mês fechado' : `dos últimos ${suggestMonths} meses fechados`}, com 10% de folga e arredondada.
                Ajuste os valores e escolha quais aplicar.
              </p>
              <div className="flex flex-col">
                {suggestions.map((x, i) => (
                  <label key={x.id} className="flex items-center gap-3 py-2.5 border-t border-white/[0.08] cursor-pointer">
                    <input
                      type="checkbox"
                      className="checkbox-custom shrink-0"
                      checked={x.checked}
                      onChange={e => setSuggestions(prev => prev.map((p, j) => (j === i ? { ...p, checked: e.target.checked } : p)))}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{x.name}</div>
                      <div className="text-xs text-text-secondary">
                        Média {brl(x.avg, 0)}/mês{x.current ? <> · limite atual {brl(x.current, 0)}</> : ' · sem limite'}
                      </div>
                    </div>
                    <div className="relative w-28 shrink-0">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-secondary">R$</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={x.value}
                        aria-label={`Limite para ${x.name}`}
                        onChange={e => setSuggestions(prev => prev.map((p, j) => (j === i ? { ...p, value: e.target.value, checked: true } : p)))}
                        className="w-full h-9 bg-white/[0.04] border border-white/[0.10] rounded-xl pl-9 pr-2 text-sm text-right focus:outline-none focus:border-accent/60"
                      />
                    </div>
                  </label>
                ))}
              </div>
              <div className="flex gap-3 pt-1">
                <button type="button" onClick={() => setSuggestOpen(false)} disabled={suggestSaving} className="btn-secondary flex-1">Cancelar</button>
                <button
                  type="button"
                  onClick={applyBudgetSuggestions}
                  disabled={suggestSaving || !suggestions.some(x => x.checked)}
                  className="btn-primary flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {suggestSaving ? 'Salvando…' : `Aplicar ${suggestions.filter(x => x.checked).length || ''}`.trim()}
                </button>
              </div>
            </div>
          )}
        </Modal>

        {/* Delete Confirmation Modal */}
        <Modal 
          isOpen={!!deleteConfirmId} 
          onClose={() => setDeleteConfirmId(null)} 
          title="Confirmar Exclusão"
        >
          <div className="space-y-6">
            <p className="text-text-secondary text-center">
              Tem certeza que deseja excluir este registro? Isso pode afetar lançamentos vinculados.
            </p>
            <div className="flex gap-4">
              <button onClick={() => setDeleteConfirmId(null)} className="flex-1 btn-secondary">Cancelar</button>
              <button onClick={() => deleteConfirmId && handleDelete(deleteConfirmId)} className="flex-1 bg-red-500 hover:bg-red-600 text-white font-bold py-3 rounded-xl">Excluir</button>
            </div>
          </div>
        </Modal>

        <Modal 
          isOpen={isModalOpen} 
          onClose={() => setIsModalOpen(false)} 
          title={editingItem ? 'Editar Registro' : 'Novo Registro'}
        >
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {renderFormFields()}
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
