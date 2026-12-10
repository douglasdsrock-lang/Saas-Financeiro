'use client';

import React, { useEffect, useState, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { handleSupabaseError, formatDate, cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import Modal from '@/components/ui/modal';
import { Plus, Edit2, Trash2, Search, Filter, Calendar as CalendarIcon, AlertCircle, RefreshCcw, CreditCard, Upload, Check, AlertTriangle, Info, TrendingDown, Wallet, ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { findBrazilBank } from '@/lib/banks';
import BankLogo from '@/components/bank-logo';
import { useForm } from 'react-hook-form';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import { getBillCycle, splitIntoInstallments, installmentDate } from '@/lib/finance';
import SidebarLayout from '@/components/sidebar-layout';
import { toast } from '@/components/toast';

// Mesma paleta categórica do dashboard (validada no fundo escuro); vermelho fica reservado para alerta
const CAT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const CAT_OTHER = '#5D6168';

export default function SaidasPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'credit_card' | 'other'>('credit_card');
  const refMonthRef = useRef<HTMLInputElement>(null);
  const [filters, setFilters] = useState({
    startDate: format(new Date(new Date().getFullYear(), new Date().getMonth(), 1), 'yyyy-MM-dd'),
    endDate: format(new Date(), 'yyyy-MM-dd'),
    category: '',
    search: '',
    payment_method: '',
    credit_card_id: ''
  });
  
  const [people, setPeople] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [creditCards, setCreditCards] = useState<any[]>([]);

  // Reference month for credit card cycles (defaults to current month: YYYY-MM)
  const [referenceMonth, setReferenceMonth] = useState(format(new Date(), 'yyyy-MM'));
  // "Todos os cartões": ver pelas faturas do mês (cada cartão com o seu fechamento) ou por um período de datas
  const [allCardsBy, setAllCardsBy] = useState<'fatura' | 'periodo'>('fatura');

  // Bulk Selection States
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<string[]>([]);
  const [isBulkDeleteConfirmOpen, setIsBulkDeleteConfirmOpen] = useState(false);

  // Budget calculations state
  const [monthlyExpenses, setMonthlyExpenses] = useState<any[]>([]);
  const [categoryBudgets, setCategoryBudgets] = useState<Record<string, number>>({});

  // OFX Import States
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importStep, setImportStep] = useState<'upload' | 'preview'>('upload');
  const [parsedTransactions, setParsedTransactions] = useState<any[]>([]);
  const [importConfig, setImportConfig] = useState({
    payment_method: 'Pix',
    credit_card_id: '',
    default_person_id: ''
  });
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const { register, handleSubmit, reset, setValue, watch } = useForm();
  const paymentMethod = watch('payment_method');

  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const getCardCycle = (card: any, refMonthStr: string) => {
    if (!card) return { start: '', end: '', due: '' };
    
    let year = new Date().getFullYear();
    let month = new Date().getMonth(); // 0-indexed
    
    const safeRefMonth = refMonthStr || format(new Date(), 'yyyy-MM');
    if (safeRefMonth && safeRefMonth.includes('-')) {
      const [yearStr, monthStr] = safeRefMonth.split('-');
      const parsedYear = parseInt(yearStr);
      const parsedMonth = parseInt(monthStr) - 1;
      if (!isNaN(parsedYear) && !isNaN(parsedMonth)) {
        year = parsedYear;
        month = parsedMonth;
      }
    }
    
    const dueDay = Number(card.due_day) || 10;
    const closingDay = Number(card.closing_day) || (dueDay > 7 ? dueDay - 7 : 1);
    
    try {
      return getBillCycle(year, month, closingDay, dueDay);
    } catch (e) {
      console.error('Error formatting cycle dates:', e);
      const fallbackStart = startOfMonth(new Date(year, month, 1));
      const fallbackEnd = endOfMonth(new Date(year, month, 1));
      return {
        start: format(fallbackStart, 'yyyy-MM-dd'),
        end: format(fallbackEnd, 'yyyy-MM-dd'),
        due: format(fallbackEnd, 'yyyy-MM-dd')
      };
    }
  };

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

      const [p, c, cc, budgetsData] = await Promise.all([
        fetchTable('people', supabase.from('people').select('*').eq('user_id', user.id)),
        fetchTable('categories', supabase.from('categories').select('*').eq('type', 'expense').eq('user_id', user.id)),
        fetchTable('credit_cards', supabase.from('credit_cards').select('*').eq('user_id', user.id)),
        fetchTable('category_budgets', supabase.from('category_budgets').select('*').eq('user_id', user.id))
      ]);

      setPeople(p);
      setCategories(c);
      setCreditCards(cc);

      const budgetsMap: Record<string, number> = {};
      budgetsData.forEach((item: any) => {
        budgetsMap[item.category_id] = Number(item.limit_amount);
      });
      setCategoryBudgets(budgetsMap);
    } catch (error) {
      console.error('Error fetching helpers:', error);
    }
  }, []);

  const fetchData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setSelectedExpenseIds([]);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) return;

      let query = supabase
        .from('expenses')
        .select(`
          *,
          people:person_id(name),
          categories:category_id(name),
          credit_cards:credit_card_id(name)
        `)
        .eq('user_id', user.id);
      
      if (filters.category) query = query.eq('category_id', filters.category);
      if (filters.payment_method) query = query.eq('payment_method', filters.payment_method);
      if (filters.credit_card_id) query = query.eq('credit_card_id', filters.credit_card_id);
      
      let startQueryDate = filters.startDate;
      let endQueryDate = filters.endDate;

      if (activeTab === 'credit_card' && filters.credit_card_id) {
        const selectedCard = creditCards.find(cc => cc.id === filters.credit_card_id);
        if (selectedCard) {
          const cycle = getCardCycle(selectedCard, referenceMonth);
          startQueryDate = cycle.start;
          endQueryDate = cycle.end;
        }
      }

      if (activeTab === 'credit_card' && !filters.credit_card_id && allCardsBy === 'fatura' && creditCards.length > 0) {
        // Faturas do mês de todos os cartões: cada cartão com o seu período de compras
        const [y, m] = referenceMonth.split('-').map(Number);
        const monthStart = format(new Date(y, m - 1, 1), 'yyyy-MM-dd');
        const monthEnd = format(new Date(y, m, 0), 'yyyy-MM-dd');
        const parts = creditCards.map(cc => {
          const cy = getCardCycle(cc, referenceMonth);
          return `and(credit_card_id.eq.${cc.id},date.gte.${cy.start},date.lte.${cy.end})`;
        });
        parts.push(`and(credit_card_id.is.null,date.gte.${monthStart},date.lte.${monthEnd})`);
        query = query.or(parts.join(','));
      } else if (startQueryDate && endQueryDate) {
        query = query.gte('date', startQueryDate).lte('date', endQueryDate);
      }
      
      if (activeTab === 'credit_card') {
        query = query.eq('payment_method', 'Cartão de Crédito');
      } else {
        query = query.neq('payment_method', 'Cartão de Crédito');
      }
      if (filters.search) {
        query = query.ilike('description', `%${filters.search}%`);
      }

      const { data: result, error: fetchError } = await query.order('date', { ascending: false });
      if (fetchError) throw fetchError;
      setData(result || []);
    } catch (error: any) {
      setError(handleSupabaseError(error, 'Erro ao carregar dados de saídas.'));
    } finally {
      setLoading(false);
    }
  }, [filters, activeTab, referenceMonth, creditCards, allCardsBy]);

  const fetchMonthlyExpenses = React.useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const now = new Date();
      const startOfMonth = format(new Date(now.getFullYear(), now.getMonth(), 1), 'yyyy-MM-dd') + 'T00:00:00';
      const endOfMonth = format(new Date(now.getFullYear(), now.getMonth() + 1, 0), 'yyyy-MM-dd') + 'T23:59:59';

      const { data, error } = await supabase
        .from('expenses')
        .select('amount, category_id')
        .eq('user_id', user.id)
        .gte('date', startOfMonth)
        .lte('date', endOfMonth);

      if (error) throw error;
      setMonthlyExpenses(data || []);
    } catch (e) {
      console.error('Error fetching monthly expenses for budget:', e);
    }
  }, []);

  const handleBulkMarkPaid = async () => {
    try {
      const { error } = await supabase
        .from('expenses')
        .update({ status: 'paid' })
        .in('id', selectedExpenseIds);
      if (error) throw error;
      setSelectedExpenseIds([]);
      await fetchData();
      toast.success('Despesas marcadas como pagas com sucesso!');
    } catch (err: any) {
      console.error('Error bulk updating expenses:', err);
      toast.error(`Erro ao atualizar despesas: ${err.message}`);
    }
  };

  const handleBulkDelete = async () => {
    try {
      const { error } = await supabase
        .from('expenses')
        .delete()
        .in('id', selectedExpenseIds);
      if (error) throw error;
      setSelectedExpenseIds([]);
      setIsBulkDeleteConfirmOpen(false);
      await fetchData();
      toast.success('Despesas excluídas com sucesso!');
    } catch (err: any) {
      console.error('Error bulk deleting expenses:', err);
      toast.error(`Erro ao excluir despesas: ${err.message}`);
    }
  };

  useEffect(() => {
    fetchHelpers();
  }, [fetchHelpers]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    fetchMonthlyExpenses();
  }, [data, fetchMonthlyExpenses]);



  const parseOFX = (text: string) => {
    const transactions: any[] = [];
    const blocks = text.split(/<STMTTRN>/i);
    
    for (let i = 1; i < blocks.length; i++) {
      const block = blocks[i].split(/<\/STMTTRN>/i)[0];
      
      const trnamt = block.match(/<TRNAMT>([^<\r\n]+)/i)?.[1]?.trim();
      const dtposted = block.match(/<DTPOSTED>([^<\r\n]+)/i)?.[1]?.trim();
      const fitid = block.match(/<FITID>([^<\r\n]+)/i)?.[1]?.trim() || '';
      const memo = block.match(/<MEMO>([^<\r\n]+)/i)?.[1]?.trim() || '';
      const name = block.match(/<NAME>([^<\r\n]+)/i)?.[1]?.trim() || '';
      
      const description = memo || name || 'Despesa OFX';
      const amountVal = parseFloat(trnamt || '0');
      
      // In OFX, debits are negative. We import only debits.
      if (amountVal < 0) {
        const amount = Math.abs(amountVal);
        let dateStr = format(new Date(), 'yyyy-MM-dd');
        if (dtposted && dtposted.length >= 8) {
          const year = dtposted.substring(0, 4);
          const month = dtposted.substring(4, 6);
          const day = dtposted.substring(6, 8);
          dateStr = `${year}-${month}-${day}`;
        }
        
        transactions.push({
          fitid,
          description,
          amount,
          date: dateStr
        });
      }
    }
    return transactions;
  };

  const processImportFile = async (file: File) => {
    setImportError(null);
    setImporting(true);
    try {
      let parsed: any[] = [];
      const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
      const isOfx = file.name.toLowerCase().endsWith('.ofx');

      if (!isPdf && !isOfx) {
        throw new Error('Por favor, envie um arquivo com extensão .ofx ou fatura em .pdf');
      }

      if (isPdf) {
        const formData = new FormData();
        formData.append('file', file);

        const response = await fetch('/api/upload-fatura', {
          method: 'POST',
          body: formData,
        });

        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Erro ao processar fatura em PDF.');
        }

        if (!data.transactions || data.transactions.length === 0) {
          throw new Error('Nenhuma transação encontrada no arquivo PDF.');
        }

        parsed = data.transactions.map((t: any) => ({
          fitid: '',
          description: t.description,
          amount: Number(t.value),
          date: t.isoDate || format(new Date(), 'yyyy-MM-dd'),
          importSource: 'PDF Inter'
        }));
      } else {
        const text = await file.text();
        const ofxParsed = parseOFX(text);
        if (ofxParsed.length === 0) {
          throw new Error('Nenhuma transação de saída (débito) encontrada no arquivo OFX.');
        }
        parsed = ofxParsed.map((t: any) => ({
          ...t,
          importSource: 'OFX'
        }));
      }
      
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) throw new Error('Usuário não autenticado.');
      
      const dates = parsed.map(t => t.date);
      const minDate = dates.reduce((a, b) => a < b ? a : b);
      const maxDate = dates.reduce((a, b) => a > b ? a : b);
      
      // Fetch existing expenses in date range
      const { data: existingExpenses, error: existingError } = await supabase
        .from('expenses')
        .select('date, amount, description')
        .eq('user_id', user.id)
        .gte('date', `${minDate}T00:00:00`)
        .lte('date', `${maxDate}T23:59:59`);
        
      if (existingError) throw existingError;
      
      // Fetch last 100 expenses for category suggestions
      const { data: lastExpenses } = await supabase
        .from('expenses')
        .select('description, category_id')
        .eq('user_id', user.id)
        .order('date', { ascending: false })
        .limit(100);
        
      // Map check status, duplicates, and category suggestions
      const enriched = parsed.map(trx => {
        const isDuplicate = (existingExpenses || []).some((exp: any) => {
          const expDateStr = exp.date.split('T')[0];
          const sameDate = expDateStr === trx.date;
          const sameAmount = Math.abs(Number(exp.amount) - trx.amount) < 0.01;
          const sameDesc = exp.description.toLowerCase().includes(trx.description.toLowerCase()) || 
                           trx.description.toLowerCase().includes(exp.description.toLowerCase());
          return sameDate && sameAmount && sameDesc;
        });
        
        const matchedExpense = lastExpenses?.find((exp: any) => 
          exp.description.toLowerCase().includes(trx.description.toLowerCase()) ||
          trx.description.toLowerCase().includes(exp.description.toLowerCase())
        );
        const category_id = matchedExpense ? matchedExpense.category_id : '';
        
        return {
          ...trx,
          checked: !isDuplicate,
          isDuplicate,
          category_id,
          person_id: people[0]?.id || ''
        };
      });
      
      setParsedTransactions(enriched);
      setImportStep('preview');
      
      setImportConfig({
        payment_method: (activeTab === 'credit_card' || isPdf) ? 'Cartão de Crédito' : 'Pix',
        credit_card_id: filters.credit_card_id || (creditCards[0]?.id || ''),
        default_person_id: people[0]?.id || ''
      });
    } catch (err: any) {
      console.error('Error processing import file:', err);
      setImportError(err.message || 'Erro ao processar o arquivo.');
    } finally {
      setImporting(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processImportFile(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processImportFile(file);
    }
  };

  const handleConfirmImport = async () => {
    const itemsToImport = parsedTransactions.filter(t => t.checked);
    if (itemsToImport.length === 0) {
      toast.info('Nenhuma transação selecionada para importação.');
      return;
    }
    
    const missingCategory = itemsToImport.some(t => !t.category_id);
    if (missingCategory) {
      toast.info('Por favor, selecione a categoria para todas as transações marcadas.');
      return;
    }
    
    setImporting(true);
    setImportError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado.');
      
      const payloads = itemsToImport.map(t => ({
        description: t.description,
        amount: Number(t.amount),
        date: `${t.date}T12:00:00`,
        category_id: t.category_id,
        person_id: t.person_id || importConfig.default_person_id,
        payment_method: importConfig.payment_method,
        credit_card_id: importConfig.payment_method === 'Cartão de Crédito' ? importConfig.credit_card_id : null,
        is_fixed: false,
        status: 'paid' as 'paid',
        notes: t.importSource === 'PDF Inter' ? '[Fatura Inter PDF]' : `[OFX Import]${t.fitid ? ' FITID: ' + t.fitid : ''}`,
        user_id: user.id
      }));
      
      const { error } = await supabase.from('expenses').insert(payloads);
      if (error) throw error;
      
      setIsImportModalOpen(false);
      setParsedTransactions([]);
      setImportStep('upload');
      await fetchData();
      toast.success(`${payloads.length} transações importadas com sucesso!`);
    } catch (err: any) {
      console.error('Error importing:', err);
      setImportError(err.message || 'Erro ao realizar a importação no banco de dados.');
    } finally {
      setImporting(false);
    }
  };

  const onSubmit = async (formData: any) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const installmentsCount = Number(formData.installments_count) || 1;
      const installmentAmounts = splitIntoInstallments(Number(formData.amount), installmentsCount);
      // Normalize date to 12:00:00 to avoid timezone shifts
      const dateOnly = formData.date.split('T')[0];
      const baseDate = new Date(dateOnly + 'T12:00:00');

      if (editingItem) {
        const payload = {
          description: formData.description,
          amount: Number(formData.amount),
          date: `${dateOnly}T12:00:00`,
          category_id: formData.category_id,
          person_id: formData.person_id,
          payment_method: formData.payment_method,
          credit_card_id: formData.payment_method === 'Cartão de Crédito' ? formData.credit_card_id : null,
          is_fixed: formData.is_fixed || false,
          status: formData.status || 'paid',
          notes: formData.notes || null,
          user_id: user.id
        };
        const { error } = await supabase.from('expenses').update(payload).eq('id', editingItem.id);
        if (error) throw error;
      } else {
        // Create multiple expenses if it's an installment purchase
        const payloads = [];
        let recurringBillId = null;

        // If it's a fixed expense, create a recurring_bill template first
        if (formData.is_fixed) {
          const { data: rbData, error: rbError } = await supabase.from('recurring_bills').insert([{
            name: formData.description,
            amount: installmentAmounts[0],
            due_day: baseDate.getDate(),
            category_id: formData.category_id,
            responsible_id: formData.person_id,
            payment_method: formData.payment_method,
            credit_card_id: formData.payment_method === 'Cartão de Crédito' ? formData.credit_card_id : null,
            active: true,
            user_id: user.id
          }]).select();

          if (rbError) {
            console.error('Error creating recurring bill:', rbError);
          } else if (rbData && rbData[0]) {
            recurringBillId = rbData[0].id;
          }
        }

        for (let i = 0; i < installmentsCount; i++) {
          const finalDate = `${installmentDate(baseDate, i)}T12:00:00`;

          payloads.push({
            description: installmentsCount > 1 ? `${formData.description} (${i + 1}/${installmentsCount})` : formData.description,
            amount: installmentAmounts[i],
            date: finalDate,
            category_id: formData.category_id,
            person_id: formData.person_id,
            payment_method: formData.payment_method,
            credit_card_id: formData.payment_method === 'Cartão de Crédito' ? formData.credit_card_id : null,
            is_fixed: formData.is_fixed || false,
            recurring_bill_id: recurringBillId,
            status: formData.status || 'paid',
            notes: formData.notes || null,
            user_id: user.id
          });
        }
        const { error } = await supabase.from('expenses').insert(payloads);
        if (error) throw error;
      }

      setIsModalOpen(false);
      setEditingItem(null);
      reset();
      fetchData();
    } catch (error: any) {
      console.error('Error saving expense:', error);
      setError(handleSupabaseError(error, 'Erro ao salvar saída.'));
    }
  };

  const handleConfirmExpensePayment = async (expenseId: string) => {
    try {
      const { error } = await supabase
        .from('expenses')
        .update({ status: 'paid', date: new Date().toISOString() })
        .eq('id', expenseId);
      if (error) throw error;
      fetchData();
    } catch (error: any) {
      setError(handleSupabaseError(error, 'Erro ao confirmar pagamento.'));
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
      const { error } = await supabase.from('expenses').delete().eq('id', id);
      if (error) throw error;
      setDeleteConfirmId(null);
      await fetchData();
    } catch (error: any) {
      console.error('Error deleting expense:', error);
    }
  };

  const total = data.reduce((sum, item) => sum + Number(item.amount), 0);

  const activeBudgets = categories
    .filter(c => categoryBudgets[c.id] !== undefined)
    .map(c => {
      const limit = categoryBudgets[c.id];
      const spent = monthlyExpenses
        .filter(e => e.category_id === c.id)
        .reduce((sum, e) => sum + Number(e.amount), 0);
      const percent = limit > 0 ? (spent / limit) * 100 : 0;
      
      return {
        id: c.id,
        name: c.name,
        limit,
        spent,
        percent
      };
    });

  const brl = (n: number, decimals = 2) =>
    `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

  // ---------- Dados derivados da lista filtrada ----------
  const isCardTab = activeTab === 'credit_card';
  const paidTotal = data.filter(i => i.status !== 'pending').reduce((s, i) => s + Number(i.amount), 0);
  const pendingItems = data.filter(i => i.status === 'pending');
  const pendingTotal = pendingItems.reduce((s, i) => s + Number(i.amount), 0);
  const biggest = data.reduce((m: any, i) => (!m || Number(i.amount) > Number(m.amount) ? i : m), null as any);
  const installmentsCount = data.filter(i => /\(\d+\/\d+\)\s*$/.test(i.description || '')).length;

  // Cor fixa por categoria (ordem do cadastro), para a mesma categoria ter sempre a mesma cor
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
  const byPerson = groupBy(i => i.people?.name || 'Sem responsável');
  const maxCat = Math.max(1, ...byCategory.map(c => c.value));
  const maxPerson = Math.max(1, ...byPerson.map(c => c.value));

  const selectedCard = isCardTab && filters.credit_card_id ? creditCards.find(cc => cc.id === filters.credit_card_id) : null;
  const cycle = selectedCard ? getCardCycle(selectedCard, referenceMonth || format(new Date(), 'yyyy-MM')) : null;
  const refDate = (() => {
    const [y, m] = (referenceMonth || format(new Date(), 'yyyy-MM')).split('-').map(Number);
    return new Date(y || new Date().getFullYear(), (m || new Date().getMonth() + 1) - 1, 1);
  })();
  const refLabel = refDate.toLocaleString('pt-BR', { month: 'long', year: 'numeric' });
  const shiftRefMonth = (delta: number) => {
    const d = new Date(refDate.getFullYear(), refDate.getMonth() + delta, 1);
    setReferenceMonth(format(d, 'yyyy-MM'));
  };
  const allCardsMode = isCardTab && !filters.credit_card_id && allCardsBy === 'fatura' && creditCards.length > 0;
  const allCardsBills = allCardsMode ? creditCards.map((cc, idx) => ({
    card: cc, idx, cycle: getCardCycle(cc, referenceMonth || format(new Date(), 'yyyy-MM')),
    total: data.filter(i => i.credit_card_id === cc.id).reduce((s, i) => s + Number(i.amount), 0),
  })) : [];
  const noCardTotal = allCardsMode ? data.filter(i => !i.credit_card_id).reduce((s, i) => s + Number(i.amount), 0) : 0;
  const cardUsedPct = selectedCard && Number(selectedCard.limit_amount) > 0
    ? Math.min(100, Math.round((total / Number(selectedCard.limit_amount)) * 100))
    : null;

  const fieldClass = 'h-10 bg-white/[0.04] border border-white/[0.10] rounded-full px-4 text-sm text-foreground focus:outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20 transition-all cursor-pointer';
  const optionClass = 'bg-[#0c0c10] text-white';

  const toggleSelect = (id: string, checked: boolean) =>
    setSelectedExpenseIds(prev => (checked ? [...prev, id] : prev.filter(x => x !== id)));

  const StatusPill = ({ pending }: { pending: boolean }) => (
    <span className={cn(
      'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap',
      pending ? 'bg-amber-500/[0.12] text-amber-500' : 'bg-accent/[0.14] text-accent'
    )}>
      <span className={cn('w-1.5 h-1.5 rounded-full', pending ? 'bg-amber-500' : 'bg-accent')} />
      {pending ? 'Pendente' : 'Pago'}
    </span>
  );

  const CategoryPill = ({ name }: { name?: string }) => (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.05] text-[12px] font-medium whitespace-nowrap max-w-[180px]">
      <span className="w-2 h-2 rounded-[3px] shrink-0" style={{ backgroundColor: catColor(name) }} />
      <span className="truncate">{name || 'Sem categoria'}</span>
    </span>
  );

  // Primeira carga: mostra barras piscando em vez de "R$ 0"
  const firstLoad = loading && data.length === 0;

  return (
    <SidebarLayout>
      <div className="flex flex-col gap-4">
        {/* Cabeçalho */}
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex flex-col gap-2 min-w-0">
            <span className="self-start inline-flex items-center gap-2 font-mono text-xs uppercase text-text-secondary border border-white/[0.16] rounded-full px-3 py-1">
              <span className="w-[7px] h-[7px] bg-danger rounded-[2px]" />
              Saídas
            </span>
            <h1 className="font-display font-semibold text-[30px] sm:text-[40px] leading-[1.04]">
              {data.length === 0 && !loading ? 'Nenhum gasto no período.' : firstLoad ? (
                <span className="skeleton inline-block align-middle w-[min(320px,70vw)] h-[0.85em] rounded-[12px]" aria-label="Carregando" />
              ) : (
                <>
                  <span className="font-extrabold">{brl(total, 0)}</span>
                  {selectedCard ? ` na fatura ${selectedCard.name}.` : allCardsMode ? ` nas faturas de ${refDate.toLocaleString('pt-BR', { month: 'long' })}.` : isCardTab ? ' no cartão.' : ' em outros gastos.'}
                </>
              )}
            </h1>
            <p className="text-text-secondary text-sm">Gestão de gastos, despesas e pagamentos</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => {
                setImportStep('upload');
                setParsedTransactions([]);
                setImportError(null);
                setIsImportModalOpen(true);
              }}
              className="btn-secondary !py-0 h-11 inline-flex items-center gap-2 text-sm"
            >
              <Upload className="w-4 h-4" /> Importar OFX / Fatura PDF
            </button>
            <button
              onClick={() => { setEditingItem(null); reset(); setIsModalOpen(true); }}
              className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm"
            >
              <Plus className="w-4 h-4" /> Nova saída
            </button>
          </div>
        </header>

        {/* Abas */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex glass rounded-full p-1">
            {([['credit_card', 'Cartão de crédito', CreditCard], ['other', 'Outros gastos', Wallet]] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                onClick={() => setActiveTab(key)}
                className={cn(
                  'h-9 px-4 rounded-full text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer',
                  activeTab === key ? 'bg-accent text-on-accent font-semibold' : 'text-text-secondary hover:text-foreground'
                )}
              >
                <Icon className="w-4 h-4" /> {label}
              </button>
            ))}
          </div>

          {isCardTab && creditCards.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setFilters({ ...filters, credit_card_id: '' })}
                className={cn(
                  'h-9 px-4 rounded-full text-sm border transition-colors cursor-pointer',
                  !filters.credit_card_id ? 'border-foreground/60 text-foreground font-semibold' : 'border-white/[0.12] text-text-secondary hover:text-foreground'
                )}
              >
                Todos os cartões
              </button>
              {creditCards.map((cc, idx) => (
                <button
                  key={cc.id}
                  onClick={() => setFilters({ ...filters, credit_card_id: cc.id })}
                  className={cn(
                    'h-9 px-4 rounded-full text-sm border inline-flex items-center gap-2 transition-colors cursor-pointer',
                    filters.credit_card_id === cc.id ? 'border-foreground/60 text-foreground font-semibold bg-white/[0.05]' : 'border-white/[0.12] text-text-secondary hover:text-foreground'
                  )}
                >
                  <BankLogo name={findBrazilBank(cc.bank) ? cc.bank : cc.name} color={findBrazilBank(cc.bank) || findBrazilBank(cc.name) ? null : CAT_COLORS[idx % CAT_COLORS.length]} size={20} className="-ml-1.5" />
                  {cc.name}
                </button>
              ))}
            </div>
          )}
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

        {/* Fatura do cartão escolhido */}
        {selectedCard && cycle && (
          <section className="card !p-5 grid grid-cols-1 md:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] gap-5 items-center">
            <div className="flex items-center gap-4 min-w-0">
              {findBrazilBank(selectedCard.bank) || findBrazilBank(selectedCard.name) ? (
                <BankLogo name={findBrazilBank(selectedCard.bank) ? selectedCard.bank : selectedCard.name} size={48} />
              ) : (
                <div className="w-12 h-12 rounded-[14px] bg-accent text-on-accent flex items-center justify-center shrink-0">
                  <CreditCard className="w-6 h-6" />
                </div>
              )}
              <div className="min-w-0">
                <h2 className="font-semibold text-xl truncate">{selectedCard.name}</h2>
                <div className="flex items-center gap-1 mt-1">
                  <button onClick={() => shiftRefMonth(-1)} className="w-7 h-7 rounded-full hover:bg-white/[0.06] flex items-center justify-center text-text-secondary hover:text-foreground cursor-pointer" aria-label="Fatura anterior">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-sm text-text-secondary min-w-[120px] text-center">Fatura de {refLabel}</span>
                  <button onClick={() => shiftRefMonth(1)} className="w-7 h-7 rounded-full hover:bg-white/[0.06] flex items-center justify-center text-text-secondary hover:text-foreground cursor-pointer" aria-label="Próxima fatura">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
            <div>
              <div className="tag-mono !text-[10px]">Período de compras</div>
              <div className="text-sm font-medium mt-1">{formatDate(cycle.start)} a {formatDate(cycle.end)}</div>
            </div>
            <div>
              <div className="tag-mono !text-[10px]">Vencimento</div>
              <div className="text-sm font-semibold mt-1">{formatDate(cycle.due)}</div>
            </div>
            <div>
              <div className="tag-mono !text-[10px]">Total da fatura</div>
              <div className="font-display font-semibold text-2xl text-danger mt-0.5">{brl(total)}</div>
              {cardUsedPct !== null && (
                <div className="mt-1.5">
                  <div className="h-1.5 rounded-full bg-white/[0.07]">
                    <div className={cn('h-full rounded-full', cardUsedPct >= 90 ? 'bg-danger' : 'bg-accent')} style={{ width: `${cardUsedPct}%` }} />
                  </div>
                  <div className="text-[11px] text-text-secondary mt-1">{cardUsedPct}% de {brl(Number(selectedCard.limit_amount), 0)} do limite</div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Faturas do mês de todos os cartões */}
        {allCardsMode && (
          <section className="card !p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                <button onClick={() => shiftRefMonth(-1)} className="w-8 h-8 rounded-full hover:bg-white/[0.06] flex items-center justify-center text-text-secondary hover:text-foreground cursor-pointer" aria-label="Faturas do mês anterior">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <h2 className="font-semibold text-lg min-w-[220px] text-center">Faturas de {refLabel}</h2>
                <button onClick={() => shiftRefMonth(1)} className="w-8 h-8 rounded-full hover:bg-white/[0.06] flex items-center justify-center text-text-secondary hover:text-foreground cursor-pointer" aria-label="Faturas do próximo mês">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <button onClick={() => setAllCardsBy('periodo')} className="text-sm text-text-secondary hover:text-foreground underline-offset-4 hover:underline cursor-pointer">
                Filtrar por datas
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {allCardsBills.map(({ card, idx, cycle: cy, total: t }) => (
                <button
                  key={card.id}
                  onClick={() => setFilters({ ...filters, credit_card_id: card.id })}
                  className="flex items-center gap-3 rounded-2xl border border-white/[0.08] hover:bg-white/[0.03] px-3.5 py-3 text-left cursor-pointer min-w-0"
                  title={`Compras de ${formatDate(cy.start)} a ${formatDate(cy.end)}`}
                >
                  <BankLogo name={findBrazilBank(card.bank) ? card.bank : card.name} color={findBrazilBank(card.bank) || findBrazilBank(card.name) ? null : CAT_COLORS[idx % CAT_COLORS.length]} size={36} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium truncate">{card.name}</span>
                    <span className="block text-xs text-text-secondary">vence {formatDate(cy.due)}</span>
                  </span>
                  <span className={cn('font-display font-semibold whitespace-nowrap', t > 0 ? 'text-danger' : 'text-text-secondary')}>{firstLoad ? '…' : brl(t)}</span>
                </button>
              ))}
            </div>
            {noCardTotal > 0 && (
              <p className="text-xs text-text-secondary">+ {brl(noCardTotal)} em compras no cartão sem cartão escolhido (contadas pelo mês de {refDate.toLocaleString('pt-BR', { month: 'long' })}).</p>
            )}
          </section>
        )}

        {/* Números do período */}
        <section className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><TrendingDown className="w-3.5 h-3.5 text-danger" />Total</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(total)}</>}</span>
            <span className="text-xs text-text-secondary">{data.length} {data.length === 1 ? 'lançamento' : 'lançamentos'}{installmentsCount > 0 ? ` · ${installmentsCount} parcela${installmentsCount > 1 ? 's' : ''}` : ''}</span>
          </div>
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-accent" />Pago</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(paidTotal)}</>}</span>
            <div className="h-1.5 rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-accent" style={{ width: `${total > 0 ? (paidTotal / total) * 100 : 0}%` }} />
            </div>
          </div>
          <div className="card !p-5 flex flex-col gap-2">
            <span className="tag-mono flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-amber-500" />Pendente</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{brl(pendingTotal)}</>}</span>
            <span className="text-xs text-text-secondary">
              {pendingItems.length > 0 ? `${pendingItems.length} a confirmar` : 'Nada pendente'}
            </span>
          </div>
          <div className="card !p-5 flex flex-col gap-2 min-w-0">
            <span className="tag-mono">Maior gasto</span>
            <span className="font-display font-semibold text-[21px] sm:text-[26px] leading-none tracking-tight whitespace-nowrap">{firstLoad ? <span className="skeleton inline-block w-28 h-[0.9em] rounded-lg align-middle" /> : <>{biggest ? brl(Number(biggest.amount)) : '—'}</>}</span>
            <span className="text-xs text-text-secondary truncate">{biggest ? biggest.description : 'Sem lançamentos'}</span>
          </div>
        </section>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          <div className="xl:col-span-9 flex flex-col gap-4 min-w-0">
            {/* Filtros */}
            <div className="card !p-3 flex flex-wrap gap-2.5 items-center">
              {isCardTab && !filters.credit_card_id && allCardsBy === 'periodo' && creditCards.length > 0 && (
                <button onClick={() => setAllCardsBy('fatura')} className={cn(fieldClass, 'inline-flex items-center gap-2')}>
                  <CreditCard className="w-4 h-4" /> Ver por fatura
                </button>
              )}
              {(!isCardTab || (!filters.credit_card_id && !allCardsMode)) && (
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
              )}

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

              {!isCardTab && (
                <select
                  value={filters.payment_method}
                  onChange={(e) => setFilters({ ...filters, payment_method: e.target.value })}
                  className={cn(fieldClass, 'min-w-[150px]')}
                >
                  <option value="" className={optionClass}>Todos os métodos</option>
                  <option value="Dinheiro" className={optionClass}>Dinheiro</option>
                  <option value="Pix" className={optionClass}>Pix</option>
                  <option value="Cartão de Débito" className={optionClass}>Cartão de Débito</option>
                  <option value="Boleto" className={optionClass}>Boleto</option>
                </select>
              )}

              <button
                onClick={() => {
                  setFilters({
                    startDate: format(new Date(new Date().getFullYear(), new Date().getMonth(), 1), 'yyyy-MM-dd'),
                    endDate: format(new Date(), 'yyyy-MM-dd'),
                    category: '',
                    search: '',
                    payment_method: '',
                    credit_card_id: creditCards[0]?.id || ''
                  });
                  setReferenceMonth(format(new Date(), 'yyyy-MM'));
                }}
                className="h-10 px-3 text-sm text-text-secondary hover:text-foreground font-medium transition-colors cursor-pointer"
              >
                Limpar
              </button>
            </div>

            {/* Lista */}
            <div className="card !p-0 relative overflow-hidden">
              {loading && data.length > 0 && (
                <div className="absolute top-0 left-0 right-0 h-[2px] bg-accent/20 overflow-hidden z-20">
                  <div className="h-full bg-accent animate-pulse w-full" />
                </div>
              )}

              {loading && data.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-text-secondary">
                  <RefreshCcw className="w-6 h-6 text-accent animate-spin" />
                  <p className="font-medium text-sm">Carregando despesas...</p>
                </div>
              ) : data.length === 0 ? (
                <div className="py-16 text-center text-text-secondary text-sm">Nenhum registro encontrado.</div>
              ) : (
                <>
                  {/* Desktop */}
                  <div className="hidden md:block overflow-x-auto relative">
                    {loading && (
                      <div className="absolute inset-0 bg-background/25 backdrop-blur-[1px] flex items-center justify-center z-10">
                        <div className="glass p-3 rounded-full flex items-center gap-2 px-4">
                          <RefreshCcw className="w-4 h-4 text-accent animate-spin" />
                          <span className="text-xs text-text-secondary font-medium">Atualizando...</span>
                        </div>
                      </div>
                    )}
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/[0.08]">
                          <th className="pl-5 py-3.5 w-10">
                            <input
                              type="checkbox"
                              checked={data.length > 0 && selectedExpenseIds.length === data.length}
                              onChange={(e) => setSelectedExpenseIds(e.target.checked ? data.map(item => item.id) : [])}
                              className="checkbox-custom"
                              aria-label="Selecionar todos"
                            />
                          </th>
                          {['Data', 'Descrição', 'Categoria', 'Método', 'Responsável', 'Status'].map(h => (
                            <th key={h} className="py-3.5 pr-4 tag-mono !text-[11px] font-normal">{h}</th>
                          ))}
                          <th className="py-3.5 pr-4 tag-mono !text-[11px] font-normal text-right">Valor</th>
                          <th className="py-3.5 pr-5 tag-mono !text-[11px] font-normal text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.map((item) => {
                          const selected = selectedExpenseIds.includes(item.id);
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
                              <td className="py-3 pr-4">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-sm font-medium truncate max-w-[320px]">{item.description}</span>
                                  {item.is_fixed && <span className="font-mono text-[10px] uppercase text-text-secondary border border-white/[0.14] px-1.5 py-0.5 rounded-full">Fixo</span>}
                                </div>
                              </td>
                              <td className="py-3 pr-4"><CategoryPill name={item.categories?.name} /></td>
                              <td className="py-3 pr-4 text-sm text-text-secondary whitespace-nowrap">
                                <span className="inline-flex items-center gap-1.5">
                                  {item.payment_method === 'Cartão de Crédito' && <CreditCard className="w-3.5 h-3.5" />}
                                  {item.credit_cards?.name || item.payment_method}
                                </span>
                              </td>
                              <td className="py-3 pr-4 text-sm text-text-secondary whitespace-nowrap">{item.people?.name || '—'}</td>
                              <td className="py-3 pr-4"><StatusPill pending={item.status === 'pending'} /></td>
                              <td className="py-3 pr-4 text-right text-sm font-semibold whitespace-nowrap">− {brl(Number(item.amount))}</td>
                              <td className="py-3 pr-5">
                                <div className="flex items-center justify-end gap-1 opacity-60 group-hover:opacity-100 transition-opacity">
                                  {item.status === 'pending' && (
                                    <button
                                      onClick={() => handleConfirmExpensePayment(item.id)}
                                      className="w-8 h-8 rounded-full hover:bg-accent hover:text-on-accent text-accent flex items-center justify-center transition-colors cursor-pointer"
                                      title="Confirmar pagamento"
                                      aria-label="Confirmar pagamento"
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
                  <div className="md:hidden flex flex-col relative">
                    {loading && (
                      <div className="absolute inset-x-0 top-2 flex items-center justify-center z-10">
                        <div className="glass p-2.5 px-4 rounded-full flex items-center gap-2">
                          <RefreshCcw className="w-3.5 h-3.5 text-accent animate-spin" />
                          <span className="text-[11px] text-text-secondary font-medium">Atualizando...</span>
                        </div>
                      </div>
                    )}
                    {data.map((item) => (
                      <div key={item.id} className="p-4 border-b border-white/[0.06] last:border-0 flex flex-col gap-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={selectedExpenseIds.includes(item.id)}
                              onChange={(e) => toggleSelect(item.id, e.target.checked)}
                              className="checkbox-custom shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="font-semibold text-sm truncate">{item.description}</p>
                                {item.is_fixed && <span className="font-mono text-[9px] uppercase text-text-secondary border border-white/[0.14] px-1.5 rounded-full">Fixo</span>}
                              </div>
                              <p className="text-xs text-text-secondary mt-0.5">{formatDate(item.date)} · {item.credit_cards?.name || item.payment_method}</p>
                            </div>
                          </div>
                          <div className="text-right flex flex-col items-end gap-1 shrink-0">
                            <p className="font-semibold text-sm whitespace-nowrap">− {brl(Number(item.amount))}</p>
                            <StatusPill pending={item.status === 'pending'} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <CategoryPill name={item.categories?.name} />
                          <div className="flex items-center gap-1">
                            {item.status === 'pending' && (
                              <button onClick={() => handleConfirmExpensePayment(item.id)} className="w-9 h-9 rounded-full text-accent hover:bg-accent hover:text-on-accent flex items-center justify-center cursor-pointer" title="Confirmar pagamento">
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
                    <span className="font-semibold">Total: <span className="text-danger">{brl(total)}</span></span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Coluna lateral */}
          <aside className="xl:col-span-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-1 gap-4">
            <div className="card !p-5 flex flex-col gap-4">
              <div>
                <h3 className="font-semibold text-lg">Por categoria</h3>
                <p className="text-xs text-text-secondary mt-0.5">Da lista filtrada</p>
              </div>
              {byCategory.length === 0 ? (
                <p className="text-sm text-text-secondary">Sem gastos no período.</p>
              ) : byCategory.slice(0, 8).map(c => (
                <div key={c.name} className="flex flex-col gap-1.5">
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: catColor(c.name) }} />
                      <span className="truncate">{c.name}</span>
                    </span>
                    <span className="font-semibold whitespace-nowrap">{brl(c.value, 0)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${(c.value / maxCat) * 100}%`, backgroundColor: catColor(c.name) }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="card !p-5 flex flex-col gap-4">
              <div>
                <h3 className="font-semibold text-lg">Orçamentos do mês</h3>
                <p className="text-xs text-text-secondary mt-0.5">Consumo do orçamento no mês atual</p>
              </div>
              {activeBudgets.length === 0 ? (
                <p className="text-sm text-text-secondary leading-relaxed">
                  Nenhum limite configurado. Defina limites por categoria em <Link href="/cadastros" className="text-accent hover:underline">Cadastros</Link>.
                </p>
              ) : activeBudgets.map((b) => {
                const tone = b.percent >= 100 ? 'bg-danger' : b.percent >= 80 ? 'bg-amber-500' : 'bg-accent';
                return (
                  <div key={b.id} className="flex flex-col gap-1.5">
                    <div className="flex justify-between text-sm">
                      <span className="font-medium">{b.name}</span>
                      <span className={cn('font-semibold', b.percent >= 100 ? 'text-danger' : b.percent >= 80 ? 'text-amber-500' : '')}>{b.percent.toFixed(0)}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                      <div className={cn('h-full rounded-full transition-all duration-500', tone)} style={{ width: `${Math.min(b.percent, 100)}%` }} />
                    </div>
                    <div className="flex justify-between text-[11px] text-text-secondary">
                      <span>{brl(b.spent)}</span>
                      <span>Limite {brl(b.limit)}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="card !p-5 flex flex-col gap-4">
              <div>
                <h3 className="font-semibold text-lg">Por responsável</h3>
                <p className="text-xs text-text-secondary mt-0.5">Quem gastou, na lista filtrada</p>
              </div>
              {byPerson.length === 0 ? (
                <p className="text-sm text-text-secondary">Sem gastos no período.</p>
              ) : byPerson.map(p => (
                <div key={p.name} className="flex flex-col gap-1.5">
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="truncate">{p.name}</span>
                    <span className="font-semibold whitespace-nowrap">{brl(p.value, 0)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                    <div className="h-full rounded-full bg-foreground/70" style={{ width: `${(p.value / maxPerson) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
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
              Tem certeza que deseja excluir esta despesa?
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
              Tem certeza que deseja excluir as <strong>{selectedExpenseIds.length}</strong> despesas selecionadas? Esta ação não pode ser desfeita.
            </p>
            <div className="flex gap-4">
              <button onClick={() => setIsBulkDeleteConfirmOpen(false)} className="flex-1 btn-secondary">Cancelar</button>
              <button onClick={handleBulkDelete} className="flex-1 bg-red-500 hover:bg-red-600 text-white font-bold py-3 rounded-xl">Excluir Todas</button>
            </div>
          </div>
        </Modal>

        {selectedExpenseIds.length > 0 && (
          <div className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 glass !bg-panel/90 px-5 py-3 rounded-full flex items-center gap-5 shadow-2xl animate-fade-in-up">
            <span className="text-sm font-semibold text-text">
              {selectedExpenseIds.length} {selectedExpenseIds.length === 1 ? 'item selecionado' : 'itens selecionados'}
            </span>
            <div className="flex gap-2">
              <button 
                onClick={handleBulkMarkPaid}
                className="h-9 px-4 bg-accent text-on-accent font-semibold rounded-full text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" /> Marcar Pago
              </button>
              <button 
                onClick={() => setIsBulkDeleteConfirmOpen(true)}
                className="h-9 px-4 bg-danger/15 hover:bg-danger/25 text-danger font-semibold rounded-full text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Excluir
              </button>
              <button 
                onClick={() => setSelectedExpenseIds([])}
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
          title={editingItem ? 'Editar Saída' : 'Nova Saída'}
        >
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">Descrição</label>
              <input {...register('description')} className="input-field" required />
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
                  <option value="">Selecione...</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Pessoa Responsável</label>
                <select {...register('person_id')} className="input-field" required>
                  <option value="">Selecione...</option>
                  {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Método de Pagamento</label>
                <select {...register('payment_method')} className="input-field" required>
                  <option value="">Selecione...</option>
                  <option value="Dinheiro">Dinheiro</option>
                  <option value="Pix">Pix</option>
                  <option value="Cartão de Crédito">Cartão de Crédito</option>
                  <option value="Cartão de Débito">Cartão de Débito</option>
                  <option value="Boleto">Boleto</option>
                </select>
              </div>
              {paymentMethod !== '' && (
                <div>
                  <label className="block text-sm font-medium mb-1">Já foi pago?</label>
                  <select {...register('status')} className="input-field" defaultValue="paid">
                    <option value="paid">Sim (Pago)</option>
                    <option value="pending">Não (Pendente)</option>
                  </select>
                </div>
              )}
              {paymentMethod === 'Cartão de Crédito' && (
                <>
                  <div>
                    <label className="block text-sm font-medium mb-1">Cartão de Crédito</label>
                    <select {...register('credit_card_id')} className="input-field" required>
                      <option value="">Selecione...</option>
                      {creditCards.map(cc => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
                    </select>
                  </div>
                  {!editingItem && (
                    <div>
                      <label className="block text-sm font-medium mb-1">Parcelas</label>
                      <select {...register('installments_count')} className="input-field">
                        {[1,2,3,4,5,6,7,8,9,10,11,12,18,24,36,48].map(n => (
                          <option key={n} value={n}>{n === 1 ? 'À vista' : `${n}x`}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" {...register('is_fixed')} id="is_fixed" className="w-4 h-4 rounded border-border bg-panel text-accent focus:ring-accent" />
              <label htmlFor="is_fixed" className="text-sm font-medium">Despesa Fixa / Recorrente</label>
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

        {/* OFX & PDF Import Modal */}
        <Modal 
          isOpen={isImportModalOpen} 
          onClose={() => setIsImportModalOpen(false)} 
          title="Importar Extrato OFX ou Fatura PDF"
          maxWidth="max-w-4xl"
        >
          {importStep === 'upload' && (
            <div className="space-y-6">
              <div 
                onDragOver={handleDragOver}
                onDrop={handleDrop}
                className="border border-dashed border-white/[0.08] hover:border-accent/40 rounded-3xl p-12 text-center transition-all duration-300 cursor-pointer relative group bg-panel/10 hover:bg-accent/[0.01]"
              >
                <input 
                  type="file" 
                  accept=".ofx, .pdf, application/pdf" 
                  onChange={handleFileChange}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                />
                <div className="flex flex-col items-center gap-4">
                  <div className="p-4 bg-white/[0.02] border border-white/[0.04] rounded-2xl group-hover:bg-accent/10 group-hover:border-accent/20 group-hover:text-accent transition-all duration-300">
                    <Upload className="w-8 h-8 text-text-secondary group-hover:text-accent transition-transform group-hover:-translate-y-0.5 duration-300" />
                  </div>
                  <div>
                    <p className="font-semibold text-text text-base">Arraste seu arquivo .ofx ou fatura .pdf aqui</p>
                    <p className="text-xs text-text-secondary mt-1">Compatível com extratos bancários .ofx e faturas em .pdf do Banco Inter</p>
                  </div>
                </div>
              </div>
              
              {importError && (
                <div className="bg-red-500/10 border border-red-500/20 p-4 rounded-2xl flex items-center gap-3 text-red-400 text-sm">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <p>{importError}</p>
                </div>
              )}
              
              {importing && (
                <div className="text-center py-4 text-sm text-text-secondary flex items-center justify-center gap-2">
                  <span className="w-4 h-4 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                  Processando arquivo...
                </div>
              )}
            </div>
          )}

          {importStep === 'preview' && (() => {
            const selectedTransactions = parsedTransactions.filter(t => t.checked);
            const selectedTotal = selectedTransactions.reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
            const allTotal = parsedTransactions.reduce((acc, t) => acc + (Number(t.amount) || 0), 0);

            return (
              <div className="space-y-6">
                {/* Total Invoice & Selected Summary Banner */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 p-4 rounded-2xl bg-gradient-to-r from-red-500/[0.08] via-panel/30 to-panel/20 border border-red-500/20">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 shrink-0">
                      <TrendingDown className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[11px] font-medium text-text-secondary uppercase tracking-wider block">
                        Valor Total da Fatura (Marcadas para Importar)
                      </span>
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="text-xl font-bold text-red-400">
                          R$ {selectedTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                        {selectedTransactions.length !== parsedTransactions.length && (
                          <span className="text-xs text-text-secondary">
                            (Total no arquivo: R$ {allTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-2 self-start sm:self-auto px-3 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.04]">
                    <span className="text-xs text-text-secondary">
                      <strong className="text-white">{selectedTransactions.length}</strong> de <strong className="text-white">{parsedTransactions.length}</strong> selecionadas
                    </span>
                  </div>
                </div>

                {/* Configuration panel */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-panel/20 border border-white/[0.04] p-5 rounded-2xl">
                  <div>
                    <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">Método Padrão</label>
                    <select 
                      value={importConfig.payment_method}
                      onChange={(e) => setImportConfig({ ...importConfig, payment_method: e.target.value })}
                      className="bg-panel/30 border border-white/[0.04] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-accent/40 transition-all cursor-pointer h-9 w-full"
                    >
                      <option value="Dinheiro" className="bg-[#0c0c10] text-white">Dinheiro</option>
                      <option value="Pix" className="bg-[#0c0c10] text-white">Pix</option>
                      <option value="Cartão de Crédito" className="bg-[#0c0c10] text-white">Cartão de Crédito</option>
                      <option value="Cartão de Débito" className="bg-[#0c0c10] text-white">Cartão de Débito</option>
                      <option value="Boleto" className="bg-[#0c0c10] text-white">Boleto</option>
                    </select>
                  </div>
                  
                  {importConfig.payment_method === 'Cartão de Crédito' && (
                    <div>
                      <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">Cartão de Crédito</label>
                      <select 
                        value={importConfig.credit_card_id}
                        onChange={(e) => setImportConfig({ ...importConfig, credit_card_id: e.target.value })}
                        className="bg-panel/30 border border-white/[0.04] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-accent/40 transition-all cursor-pointer h-9 w-full"
                      >
                        <option value="" className="bg-[#0c0c10] text-white">Selecione...</option>
                        {creditCards.map(cc => <option key={cc.id} value={cc.id} className="bg-[#0c0c10] text-white">{cc.name}</option>)}
                      </select>
                    </div>
                  )}
                  
                  <div>
                    <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">Pessoa Padrão</label>
                    <select 
                      value={importConfig.default_person_id}
                      onChange={(e) => setImportConfig({ ...importConfig, default_person_id: e.target.value })}
                      className="bg-panel/30 border border-white/[0.04] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-accent/40 transition-all cursor-pointer h-9 w-full"
                    >
                      <option value="" className="bg-[#0c0c10] text-white">Selecione...</option>
                      {people.map(p => <option key={p.id} value={p.id} className="bg-[#0c0c10] text-white">{p.name}</option>)}
                    </select>
                  </div>
                </div>

                {/* Transactions Preview Table */}
                <div className="max-h-[350px] overflow-y-auto border border-white/[0.04] rounded-2xl bg-panel/10 backdrop-blur-md">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-panel/90 backdrop-blur-md border-b border-white/[0.04] z-10">
                      <tr className="text-text-secondary font-bold">
                        <th className="p-4 w-8">
                          <input 
                            type="checkbox"
                            checked={parsedTransactions.length > 0 && parsedTransactions.every(t => t.checked)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setParsedTransactions(parsedTransactions.map(t => ({ ...t, checked })));
                            }}
                            className="checkbox-custom"
                          />
                        </th>
                        <th className="p-4 w-20">Data</th>
                        <th className="p-4">Descrição</th>
                        <th className="p-4 w-28 font-bold text-right">Valor</th>
                        <th className="p-4 w-40">Categoria</th>
                        <th className="p-4 w-32">Pessoa</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.02]">
                      {parsedTransactions.map((trx, index) => (
                        <tr 
                          key={index} 
                          className={`hover:bg-white/[0.01] transition-colors border-b border-white/[0.02] last:border-0 ${
                            trx.isDuplicate ? 'bg-amber-500/[0.03] border-l-2 border-l-amber-500/50' : ''
                          }`}
                        >
                          <td className="p-4">
                            <input 
                              type="checkbox"
                              checked={trx.checked}
                              onChange={(e) => {
                                const updated = [...parsedTransactions];
                                updated[index].checked = e.target.checked;
                                setParsedTransactions(updated);
                              }}
                              className="checkbox-custom"
                            />
                          </td>
                          <td className="p-4 text-text-secondary whitespace-nowrap">
                            {formatDate(trx.date)}
                          </td>
                          <td className="p-4">
                            <div className="flex flex-col gap-0.5">
                              <span className="font-medium text-white">{trx.description}</span>
                              {trx.isDuplicate && (
                                <span className="inline-flex items-center gap-1 text-[9px] text-amber-400 font-black uppercase tracking-wider mt-0.5">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> Já Importado / Duplicado
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-4 text-right font-semibold text-red-500 whitespace-nowrap">
                            R$ {trx.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="p-4">
                            <select 
                              value={trx.category_id}
                              onChange={(e) => {
                                const updated = [...parsedTransactions];
                                updated[index].category_id = e.target.value;
                                setParsedTransactions(updated);
                              }}
                              className="bg-panel/30 border border-white/[0.04] rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent/40 transition-all cursor-pointer w-full"
                            >
                              <option value="" className="bg-[#0c0c10] text-white">Selecione...</option>
                              {categories.map(c => <option key={c.id} value={c.id} className="bg-[#0c0c10] text-white">{c.name}</option>)}
                            </select>
                          </td>
                          <td className="p-4">
                            <select 
                              value={trx.person_id}
                              onChange={(e) => {
                                const updated = [...parsedTransactions];
                                updated[index].person_id = e.target.value;
                                setParsedTransactions(updated);
                              }}
                              className="bg-panel/30 border border-white/[0.04] rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent/40 transition-all cursor-pointer w-full"
                            >
                              <option value="" className="bg-[#0c0c10] text-white">Selecione...</option>
                              {people.map(p => <option key={p.id} value={p.id} className="bg-[#0c0c10] text-white">{p.name}</option>)}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    {parsedTransactions.length > 0 && (
                      <tfoot className="sticky bottom-0 bg-panel/95 backdrop-blur-md border-t border-white/[0.06] font-semibold text-xs">
                        <tr>
                          <td colSpan={3} className="p-4 text-text-secondary text-right">
                            Total Selecionado ({selectedTransactions.length} itens):
                          </td>
                          <td className="p-4 text-right font-bold text-red-400 whitespace-nowrap">
                            R$ {selectedTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td colSpan={2}></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>

                {importError && (
                  <div className="bg-red-500/10 border border-red-500/20 p-4 rounded-2xl flex items-center gap-3 text-red-400 text-sm">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <p>{importError}</p>
                  </div>
                )}
                
                <div className="flex gap-4 pt-4 border-t border-white/[0.04]">
                  <button 
                    onClick={() => setImportStep('upload')}
                    className="btn-secondary flex-1"
                    disabled={importing}
                  >
                    Voltar
                  </button>
                  <button 
                    onClick={handleConfirmImport}
                    className="btn-primary flex-1 flex items-center justify-center gap-2"
                    disabled={importing || selectedTransactions.length === 0}
                  >
                    {importing ? (
                      <>
                        <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        Importando...
                      </>
                    ) : (
                      `Importar ${selectedTransactions.length} transação(ões) • R$ ${selectedTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    )}
                  </button>
                </div>
              </div>
            );
          })()}
        </Modal>
      </div>
    </SidebarLayout>
  );
}
