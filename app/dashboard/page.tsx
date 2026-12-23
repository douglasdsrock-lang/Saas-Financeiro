'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import SidebarLayout from '@/components/sidebar-layout';
import {
  AlertCircle,
  BellRing,
  Check,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileText,
  X,
  Plus,
  RefreshCcw,
  TrendingDown,
  TrendingUp
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { supabase, getHouseholdUser } from '@/lib/supabase';
import { handleSupabaseError } from '@/lib/utils';
import { format, startOfMonth, endOfMonth, subMonths, addMonths, subDays, addDays, isSameMonth, differenceInCalendarDays, parseISO } from 'date-fns';
import { getBillCycle, clampedDate, isFoodCashCategory } from '@/lib/finance';
import BankLogo from '@/components/bank-logo';
import { useChartColors } from '@/components/theme-provider';
import { ptBR } from 'date-fns/locale';
import { toast } from '@/components/toast';
import Modal from '@/components/ui/modal';
import FoodCashCard from '@/components/food-cash-card';

// Data e valor informados ao dar baixa (pagamento ou recebimento)
type PayOpts = { date: string; amount: number };

// Paleta categórica validada no fundo escuro (dataviz validate_palette: todas as checagens passam).
// Vermelho fica fora: é reservado para alerta.
const CHART_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const CHART_OTHER = '#5D6168';

const brl = (n: number, decimals = 2) =>
  `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

const compactBRL = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '+';
  if (abs < 1000) return `${sign}${Math.round(abs)}`;
  return `${sign}${(abs / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`;
};

export default function DashboardPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentDate, setCurrentDate] = useState(new Date());
  const cc = useChartColors();

  // DashboardPage: Rendering...
  
  const [stats, setStats] = useState({
    totalIncome: 0,
    totalExpense: 0,
    totalInvested: 0,
    currentMonthInvested: 0,
    balance: 0,
    cardSpending: 0,
    predictedIncome: 0,
    predictedExpense: 0,
    predictedBalance: 0,
    totalContributed: 0,
    totalYield: 0,
    currentMonthYield: 0
  });
  const [investSummary, setInvestSummary] = useState<{ allocation: any[]; topAssets: any[]; evolution: any[] }>({
    allocation: [], topAssets: [], evolution: []
  });
  const [historyData, setHistoryData] = useState<any[]>([]);

  const [chartData, setChartData] = useState<any[]>([]);
  const [projectionData, setProjectionData] = useState<any[]>([]);
  const [categoryData, setCategoryData] = useState<any[]>([]);
  const [cardBreakdown, setCardBreakdown] = useState<any[]>([]);
  const [cardDebtData, setCardDebtData] = useState<any[]>([]);
  const [pendingExpenses, setPendingExpenses] = useState<any[]>([]);
  const [pendingIncomes, setPendingIncomes] = useState<any[]>([]);
  const [recurringBillsReminders, setRecurringBillsReminders] = useState<any[]>([]);
  const [recurringIncomesReminders, setRecurringIncomesReminders] = useState<any[]>([]);
  const [cardBillReminders, setCardBillReminders] = useState<any[]>([]);
  // Virada do mês: contas do mês seguinte que vencem nos próximos 7 dias
  const [nextMonthDue, setNextMonthDue] = useState<any[]>([]);
  const [activeBudgets, setActiveBudgets] = useState<any[]>([]);
  const [cardsOverview, setCardsOverview] = useState<any[]>([]);
  const [showAllCategories, setShowAllCategories] = useState(false);
  // Aviso de vencimento dispensado: guarda qual conjunto de contas foi dispensado (volta no dia seguinte ou se surgir conta nova)
  // Janela de baixa: pergunta data e valor antes de lançar
  const [payConfirm, setPayConfirm] = useState<any>(null);
  const [payDateValue, setPayDateValue] = useState('');
  const [payAmountValue, setPayAmountValue] = useState('');
  const [paySaving, setPaySaving] = useState(false);
  const [hiddenDueKey, setHiddenDueKey] = useState<string | null>(() =>
    typeof window !== 'undefined' ? window.localStorage.getItem('due-alert-hidden') : null
  );

  const fetchDashboardData = React.useCallback(async (isBackground = false) => {
    if (!supabase) {
      console.error('fetchDashboardData: Supabase not initialized');
      setError('Supabase não inicializado. Verifique as configurações.');
      setLoading(false);
      return;
    }
    if (!isBackground) setLoading(true);
    setError(null);
    try {
      const { data: authData, error: authError } = await getHouseholdUser();
      if (authError) {
        console.error('fetchDashboardData: Auth error', authError);
        throw authError;
      }
      const user = authData?.user;
      if (!user) {
        console.warn('fetchDashboardData: No user found');
        setLoading(false);
        return;
      }

      const start = startOfMonth(currentDate);
      const end = endOfMonth(currentDate);
      const startStr = format(start, 'yyyy-MM-dd');
      const endStr = format(end, 'yyyy-MM-dd');

      const prevMonth = subMonths(currentDate, 1);
      const prevStart = startOfMonth(prevMonth);
      const prevEnd = endOfMonth(prevMonth);
      const prevStartStr = format(prevStart, 'yyyy-MM-dd');
      const prevEndStr = format(prevEnd, 'yyyy-MM-dd');
      
      // Histórico: 12 meses até o mês exibido
      const histStart = startOfMonth(subMonths(currentDate, 11));
      const histStartStr = format(histStart, 'yyyy-MM-dd');

      // Fetch expenses from the previous month to cover credit card cycles
      const extendedStartStr = format(subDays(start, 45), 'yyyy-MM-dd');

      const fetchTable = async (tableName: string, query: any) => {
        const { data, error } = await query;
        if (error) {
          if (error.code === '42P01') {
            console.error(`Table ${tableName} does not exist in Supabase.`);
            return [];
          }
          console.warn(`Error fetching ${tableName}:`, error);
          return [];
        }
        return data || [];
      };

      let [
        incomes,
        allPaidExpenses,
        pendingExpenses,
        investments,
        recurringBills,
        recurringIncomes,
        creditCards,
        banks,
        pendingInstallments,
        allCardPurchases,
        categories,
        budgetsData,
        prevIncomes,
        prevExpenses,
        histIncomes,
        histExpenses
      ] = await Promise.all([
        fetchTable('incomes', supabase.from('incomes').select('*').eq('user_id', user.id).gte('date', startStr).lte('date', endStr)),
        fetchTable('paid_expenses', supabase.from('expenses').select('*, categories(name)').eq('user_id', user.id).eq('status', 'paid').gte('date', extendedStartStr)),
        fetchTable('pending_expenses', supabase.from('expenses').select('*, categories(name)').eq('user_id', user.id).eq('status', 'pending')),
        fetchTable('investments', supabase.from('investments').select('*, categories(name)').eq('user_id', user.id)),
        fetchTable('recurring_bills', supabase.from('recurring_bills').select('*, categories(name)').eq('user_id', user.id).eq('active', true)),
        fetchTable('recurring_incomes', supabase.from('recurring_incomes').select('*, categories(name)').eq('user_id', user.id).eq('active', true)),
        fetchTable('credit_cards', supabase.from('credit_cards').select('*').eq('user_id', user.id)),
        fetchTable('banks', supabase.from('banks').select('*, people:person_id(name)').eq('user_id', user.id)),
        fetchTable('installments', supabase.from('installments').select('*').eq('user_id', user.id).eq('status', 'pending')),
        fetchTable('card_purchases_all', supabase.from('card_purchases').select('*').eq('user_id', user.id)),
        fetchTable('categories', supabase.from('categories').select('*').eq('type', 'expense').eq('user_id', user.id)),
        fetchTable('category_budgets', supabase.from('category_budgets').select('*').eq('user_id', user.id)),
        fetchTable('prev_incomes', supabase.from('incomes').select('amount, status').eq('user_id', user.id).gte('date', prevStartStr).lte('date', prevEndStr)),
        fetchTable('prev_expenses', supabase.from('expenses').select('amount, payment_method, credit_card_id').eq('user_id', user.id).eq('status', 'paid').gte('date', prevStartStr).lte('date', prevEndStr)),
        fetchTable('hist_incomes', supabase.from('incomes').select('amount, date, status').eq('user_id', user.id).gte('date', histStartStr).lte('date', endStr)),
        fetchTable('hist_expenses', supabase.from('expenses').select('amount, date, payment_method').eq('user_id', user.id).eq('status', 'paid').gte('date', histStartStr).lte('date', endStr))
      ]);

      // Auto-migration from localStorage to Supabase
      if (typeof window !== 'undefined') {
        const localBudgetsStr = localStorage.getItem('category_budgets');
        if (localBudgetsStr) {
          try {
            const localBudgets = JSON.parse(localBudgetsStr);
            const budgetKeys = Object.keys(localBudgets);
            // Filter to only include category IDs that actually exist in the DB categories list
            const validBudgetKeys = budgetKeys.filter(catId => categories.some((c: any) => c.id === catId));
            
            if (validBudgetKeys.length > 0) {
              const upsertPayloads = validBudgetKeys.map(catId => ({
                category_id: catId,
                limit_amount: Number(localBudgets[catId]),
                user_id: user.id
              }));
              const { error: upsertError } = await supabase
                .from('category_budgets')
                .upsert(upsertPayloads, { onConflict: 'user_id,category_id' });
              if (upsertError) {
                console.error('Auto-migration error:', upsertError.message, upsertError.details, upsertError.code);
              } else {
                localStorage.removeItem('category_budgets');
                const { data: updatedBudgets, error: reFetchError } = await supabase
                  .from('category_budgets')
                  .select('*')
                  .eq('user_id', user.id);
                if (!reFetchError && updatedBudgets) {
                  budgetsData = updatedBudgets;
                }
              }
            } else {
              localStorage.removeItem('category_budgets');
            }
          } catch (e) {
            console.error('Auto-migration parse error:', e);
          }
        }
      }


      if (!incomes || !allPaidExpenses || !pendingExpenses || !investments) {
        console.error('fetchDashboardData: Critical data missing');
        throw new Error('Dados críticos não foram carregados corretamente.');
      }

      const isStatementPayment = (e: any) => 
        e.credit_card_id !== null && 
        e.payment_method !== 'Cartão de Crédito' && 
        e.payment_method !== 'Cartão de crédito';

      const isCardBillPaid = (cardId: string) => {
        return allPaidExpenses.some((e: any) => {
          const expenseDateStr = e.date.split('T')[0];
          return e.credit_card_id === cardId && 
                 e.payment_method !== 'Cartão de Crédito' && 
                 e.payment_method !== 'Cartão de crédito' &&
                 expenseDateStr >= startStr && expenseDateStr <= endStr;
        });
      };

      // Filter paid expenses for the calendar month stats (excluding statement payments)
      const paidExpenses = allPaidExpenses.filter((e: any) => {
        const expenseDateStr = e.date.split('T')[0];
        return expenseDateStr >= startStr && expenseDateStr <= endStr && !isStatementPayment(e);
      });


      // Calculate Card Spending and Bills for the current month
      const cardBills: any[] = [];
      let pendingCardTotal = 0;
      let totalCardSpending = 0;
      let paidCardExpensesInCycle = 0;
      const breakdown: any[] = [];
      const currentBillExpenses: any[] = [];
      const cardsOv: any[] = [];

      // Faturas que o banco já fechou (Open Finance): valor exato da fatura que vence no mês exibido
      const { data: bankBills } = await supabase.from('card_bills').select('credit_card_id, due_date, total')
        .eq('user_id', user.id).gte('due_date', startStr).lte('due_date', endStr);
      const isCardMethod = (e: any) => e.payment_method === 'Cartão de Crédito' || e.payment_method === 'Cartão de crédito';
      
      const allPaidCardExpenses = allPaidExpenses.filter((e: any) => 
        e.payment_method === 'Cartão de Crédito' || e.payment_method === 'Cartão de crédito'
      );
      
      const pendingCardExpenses = pendingExpenses.filter((e: any) => 
        e.payment_method === 'Cartão de Crédito' || e.payment_method === 'Cartão de crédito'
      );

      creditCards.forEach((card: any) => {
        // Bill Cycle Logic
        // The bill due in Month M (currentDate)
        // Closing day is CD. Cycle ends on CD-1 of Month M.
        const dueDay = card.due_day || 10;
        const closingDay = card.closing_day || (dueDay > 7 ? dueDay - 7 : 1);
        const year = currentDate.getFullYear();
        const month = currentDate.getMonth();
        
        // Cycle Logic: If closing day is 20, cycle is from 21st of previous month to 20th of current month
        // Example: March 21 to April 20
        const { start: cycleStartStr, end: cycleEndStr } = getBillCycle(year, month, closingDay, dueDay);


        // 1. Find expenses (paid and pending) that belong to this bill cycle
        const cyclePaidExpenses = allPaidCardExpenses.filter((e: any) => {
          const expenseDateStr = e.date.split('T')[0];
          return e.credit_card_id === card.id && expenseDateStr >= cycleStartStr && expenseDateStr <= cycleEndStr;
        });

        // For pending, we include only expenses for this card that fall within the cycle
        const cyclePendingExpenses = pendingCardExpenses.filter((e: any) => {
          const expenseDateStr = e.date.split('T')[0];
          return e.credit_card_id === card.id && expenseDateStr >= cycleStartStr && expenseDateStr <= cycleEndStr;
        });
        
        // 2. Find installments due in the cycle of the bill
        const installmentItems = pendingInstallments.filter((inst: any) => {
          const purchase = allCardPurchases.find((p: any) => p.id === inst.purchase_id);
          const dueDateStr = inst.due_date; // Assuming YYYY-MM-DD format
          return purchase && purchase.card_id === card.id && dueDateStr >= cycleStartStr && dueDateStr <= cycleEndStr;
        });

        // 3. Find RECURRING bills set to this card for this cycle
        const recurringItems = recurringBills.filter((rb: any) => {
          if (rb.payment_method !== 'Cartão de Crédito' || rb.credit_card_id !== card.id) return false;
          
          // Check if already created as expense in this SPECIFIC cycle
          const hasPaid = allPaidExpenses.some((exp: any) => {
            const expDateStr = exp.date.split('T')[0];
            return exp.recurring_bill_id === rb.id && expDateStr >= cycleStartStr && expDateStr <= cycleEndStr;
          });
          const hasPending = pendingExpenses.some((exp: any) => {
            const expDateStr = exp.date.split('T')[0];
            return exp.recurring_bill_id === rb.id && expDateStr >= cycleStartStr && expDateStr <= cycleEndStr;
          });
          return !hasPaid && !hasPending;
        });

        const paidTotal = cyclePaidExpenses.reduce((sum: number, i: any) => sum + Number(i.amount), 0);
        const pendingTotal = cyclePendingExpenses.reduce((sum: number, i: any) => sum + Number(i.amount), 0);
        
        // Fatura fechada no banco: vale o valor do banco (o dia de fechamento do cadastro é só uma estimativa)
        const bankBill = (bankBills ?? []).filter((b: any) => b.credit_card_id === card.id)
          .sort((a: any, b: any) => String(b.due_date).localeCompare(String(a.due_date)))[0];
        const totalBillAmount = bankBill ? Number(bankBill.total) : paidTotal + pendingTotal;
        const totalSpentInCycle = totalBillAmount;

        // Fatura aberta: o que já foi gasto depois do fechamento (vence no mês seguinte)
        const next = getBillCycle(year, month + 1, closingDay, dueDay);
        const openTotal = [...allPaidCardExpenses, ...pendingCardExpenses].filter((e: any) => {
          const d = e.date.split('T')[0];
          return e.credit_card_id === card.id && d > cycleEndStr && d <= next.end;
        }).reduce((sum: number, e: any) => sum + Number(e.amount), 0);
        
        const isPaid = isCardBillPaid(card.id);

        cardsOv.push({
          id: card.id,
          name: card.name,
          closingDay,
          dueDay,
          bill: totalBillAmount,
          fromBank: !!bankBill,
          dueDate: bankBill?.due_date ?? null,
          open: openTotal,
          openDue: next.due,
          openStart: format(addDays(parseISO(cycleEndStr), 1), 'yyyy-MM-dd'),
          isPaid,
          limit: Number(card.limit_amount) || 0
        });
        
        // Generate a bill for EVERY card as requested
        cardBills.push({
          id: `bill-${card.id}-${format(currentDate, 'yyyy-MM')}`,
          cardId: card.id,
          name: `Fatura ${card.name}`,
          cardName: card.name,
          holderId: card.holder_id,
          amount: totalBillAmount,
          due_day: dueDay,
          isCardBill: true,
          expenseIds: [...cyclePaidExpenses.map((i: any) => i.id), ...cyclePendingExpenses.map((i: any) => i.id)],
          installmentIds: [],
          isPaid: isPaid
        });
        
        if (!isPaid) {
          pendingCardTotal += totalBillAmount;
          paidCardExpensesInCycle += cyclePaidExpenses.filter((e: any) => {
            const expenseDateStr = e.date.split('T')[0];
            return expenseDateStr >= startStr && expenseDateStr <= endStr;
          }).reduce((sum: number, i: any) => sum + Number(i.amount), 0);
        }
        
        // Use totalBillAmount for totalCardSpending to match the breakdown
        totalCardSpending += totalBillAmount;
        
        // Add to breakdown for chart (Focus on what's currently owed/pending for the current bill)
        if (totalBillAmount > 0) {
          const bank = banks.find((b: any) => b.id === card.bank_id);
          let color = bank?.color || '#3b82f6';
          const bankName = bank?.name?.toLowerCase() || '';
          if (!bank?.color) {
            if (bankName.includes('nubank')) color = '#8A05BE';
            else if (bankName.includes('inter')) color = '#FF7A00';
            else if (bankName.includes('itau') || bankName.includes('itaú')) color = '#EC7000';
            else if (bankName.includes('santander')) color = '#CC0000';
            else if (bankName.includes('bradesco')) color = '#ED1C24';
          }

          breakdown.push({
            name: card.name,
            value: totalBillAmount,
            color: color
          });
        }

        // Add to currentBillExpenses for category chart
        currentBillExpenses.push(...cyclePaidExpenses, ...cyclePendingExpenses);
        recurringItems.forEach((rb: any) => {
          currentBillExpenses.push({
            ...rb,
            amount: rb.amount,
            categories: rb.categories || { name: 'Outros' },
            payment_method: 'Cartão de Crédito'
          });
        });
        installmentItems.forEach((inst: any) => {
          const purchase = allCardPurchases.find((p: any) => p.id === inst.purchase_id);
          currentBillExpenses.push({
            ...inst,
            amount: inst.amount,
            category_id: purchase?.category_id,
            categories: { name: 'Parcelamento' },
            payment_method: 'Cartão de Crédito'
          });
        });
      });

      // Also add paid card expenses of the current month to total spending and category chart
      const currentMonthPaidCard = allPaidCardExpenses.filter((e: any) => {
        const expenseDateStr = e.date.split('T')[0];
        return expenseDateStr >= startStr && expenseDateStr <= endStr;
      });
      
      // totalCardSpending was already calculated as sum of all bills (which include paid expenses).
      // We don't need to add currentMonthPaidCard again.
      currentBillExpenses.push(...currentMonthPaidCard);

      setCardBreakdown(breakdown.sort((a, b) => b.value - a.value));
      setCardBillReminders(cardBills.filter(bill => !bill.isPaid && bill.amount > 0));

      // Separate pending non-card expenses
      const pendingNonCardExpenses = pendingExpenses.filter((e: any) => 
        e.payment_method !== 'Cartão de Crédito' && e.payment_method !== 'Cartão de crédito'
      );
      const currentPendingNonCard = pendingNonCardExpenses.filter((e: any) => {
        const expenseDateStr = e.date.split('T')[0];
        return expenseDateStr <= endStr;
      });
      setPendingExpenses(currentPendingNonCard);

      // Virada do mês: o que vence no começo do mês seguinte, dentro dos próximos 7 dias
      const todayD = new Date();
      const windowEndStr = format(addDays(todayD, 7), 'yyyy-MM-dd');
      const nextStartD = startOfMonth(addMonths(currentDate, 1));
      const nextStartStr = format(nextStartD, 'yyyy-MM-dd');
      const upcomingNext: any[] = [];
      if (isSameMonth(currentDate, todayD) && windowEndStr >= nextStartStr) {
        pendingNonCardExpenses
          .filter((e: any) => { const d = e.date.split('T')[0]; return d >= nextStartStr && d <= windowEndStr; })
          .forEach((e: any) => upcomingNext.push({ kind: 'expense', item: e, date: e.date.split('T')[0] }));
        recurringBills
          .filter((b: any) => b.payment_method !== 'Cartão de Crédito')
          .forEach((b: any) => {
            const d = format(clampedDate(nextStartD.getFullYear(), nextStartD.getMonth(), Number(b.due_day) || 1), 'yyyy-MM-dd');
            if (d <= windowEndStr) upcomingNext.push({ kind: 'bill', item: b, date: d });
          });
      }
      setNextMonthDue(upcomingNext);

      // Check for unpaid recurring items
      const unpaidRecurringBills = recurringBills.filter((bill: any) => {
        const hasPaid = paidExpenses.some((exp: any) => exp.recurring_bill_id === bill.id);
        const hasPending = pendingExpenses.some((exp: any) => exp.recurring_bill_id === bill.id);
        return !hasPaid && !hasPending;
      });
      setRecurringBillsReminders(unpaidRecurringBills);

      const unpaidRecurringIncomes = recurringIncomes.filter((inc: any) => {
        return !incomes.some((income: any) => income.recurring_income_id === inc.id);
      });
      setRecurringIncomesReminders(unpaidRecurringIncomes);

      // Separate incomes by status
      const paidIncomes = incomes.filter((i: any) => i.status !== 'pending');
      const currentPendingIncomes = incomes.filter((i: any) => i.status === 'pending');
      setPendingIncomes(currentPendingIncomes);

      const totalIncome = paidIncomes.reduce((sum: number, i: any) => sum + Number(i.amount), 0);
      
      // Total Expense (Regime de Caixa): Pagamentos em dinheiro/pix/débito + Pagamentos de Fatura de Cartão
      // Exclui compras individuais no cartão de crédito, pois elas só afetam o caixa no pagamento da fatura
      const cashBasisExpenses = allPaidExpenses.filter((e: any) => {
        const expenseDateStr = e.date.split('T')[0];
        const isCreditCardPurchase = e.payment_method === 'Cartão de Crédito' || e.payment_method === 'Cartão de crédito';
        return expenseDateStr >= startStr && expenseDateStr <= endStr && !isCreditCardPurchase;
      });
      const totalPaidExpense = cashBasisExpenses.reduce((sum: number, i: any) => sum + Number(i.amount), 0);
      
      // Investimentos: aporte entra, resgate sai, rendimento só aumenta o patrimônio (não mexe no caixa)
      const invCash = (i: any) =>
        i.type === 'resgate' ? -Number(i.amount) : i.type === 'rendimento' ? 0 : Number(i.amount);
      const invYield = (i: any) => (i.type === 'rendimento' ? Number(i.amount) : 0);
      const invDate = (i: any) => String(i.date || '').split('T')[0];
      const isCardPayment = (e: any) => e.payment_method === 'Cartão de Crédito' || e.payment_method === 'Cartão de crédito';

      const totalContributed = investments.reduce((sum: number, i: any) => sum + invCash(i), 0);
      const totalYield = investments.reduce((sum: number, i: any) => sum + invYield(i), 0);
      const totalInvestedAllTime = totalContributed + totalYield;
      const monthInvestments = investments.filter((i: any) => invDate(i) >= startStr && invDate(i) <= endStr);
      const currentMonthInvested = monthInvestments.reduce((sum: number, i: any) => sum + invCash(i), 0);
      const currentMonthYield = monthInvestments.reduce((sum: number, i: any) => sum + invYield(i), 0);

      // Alocação por categoria e maiores ativos (saldo = aportes − resgates + rendimentos)
      const byCategory: Record<string, number> = {};
      const byAsset: Record<string, { name: string; category: string; value: number }> = {};
      investments.forEach((i: any) => {
        const v = invCash(i) + invYield(i);
        const cat = i.categories?.name || 'Outros';
        byCategory[cat] = (byCategory[cat] || 0) + v;
        const asset = i.asset_name || 'Sem nome';
        if (!byAsset[asset]) byAsset[asset] = { name: asset, category: cat, value: 0 };
        byAsset[asset].value += v;
      });
      const allocation = Object.entries(byCategory)
        .map(([name, value]) => ({ name, value }))
        .filter(c => c.value > 0.005)
        .sort((a, b) => b.value - a.value);
      const topAssets = Object.values(byAsset)
        .filter(a => a.value > 0.005)
        .sort((a, b) => b.value - a.value)
        .slice(0, 5);

      // Evolução do patrimônio: até 12 meses, acumulado desde o primeiro lançamento
      const firstInvDate = investments.map(invDate).filter(Boolean).sort()[0];
      const evolution: any[] = [];
      if (firstInvDate) {
        const firstMonth = startOfMonth(new Date(firstInvDate + 'T12:00:00'));
        let m = firstMonth > histStart ? firstMonth : histStart;
        while (m <= start) {
          const mEnd = format(endOfMonth(m), 'yyyy-MM-dd');
          const upTo = investments.filter((i: any) => invDate(i) <= mEnd);
          evolution.push({
            name: format(m, 'MMM yy', { locale: ptBR }).replace('.', '').toUpperCase(),
            aportado: upTo.reduce((s: number, i: any) => s + invCash(i), 0),
            rendimentos: upTo.reduce((s: number, i: any) => s + invYield(i), 0)
          });
          m = addMonths(m, 1);
        }
      }
      setInvestSummary({ allocation, topAssets, evolution });

      // Histórico realizado dos últimos 12 meses (regime de caixa, igual ao saldo do mês)
      const history = Array.from({ length: 12 }, (_, k) => {
        const m = addMonths(histStart, k);
        const key = format(m, 'yyyy-MM');
        const entradas = histIncomes
          .filter((i: any) => i.status !== 'pending' && String(i.date).startsWith(key))
          .reduce((s: number, i: any) => s + Number(i.amount), 0);
        const saidas = histExpenses
          .filter((e: any) => String(e.date).startsWith(key) && !isCardPayment(e))
          .reduce((s: number, e: any) => s + Number(e.amount), 0);
        const investido = investments
          .filter((i: any) => invDate(i).startsWith(key))
          .reduce((s: number, i: any) => s + invCash(i), 0);
        return {
          name: format(m, 'MMM', { locale: ptBR }).replace('.', '').toUpperCase(),
          label: format(m, "MMMM 'de' yyyy", { locale: ptBR }),
          entradas, saidas, investido,
          sobra: entradas > 0 || saidas > 0 ? entradas - saidas : null,
          current: k === 11
        };
      });
      setHistoryData(history);
      const balance = totalIncome - totalPaidExpense - currentMonthInvested;

      // Predicted values:
      // totalPaidExpense is cash basis: it excludes credit-card purchases (they hit cash when the bill is paid).
      // pendingCardTotal includes ONLY unpaid card bills for the current cycle.
      // We need: totalPaidExpense + pendingCardTotal + unpaidBillsTotal + pendingNonCardTotal
      
      const unpaidBillsTotal = unpaidRecurringBills.reduce((sum: number, b: any) => sum + Number(b.amount), 0);
      const pendingNonCardTotal = currentPendingNonCard.reduce((sum: number, e: any) => sum + Number(e.amount), 0);
      const unpaidIncomesTotal = unpaidRecurringIncomes.reduce((sum: number, i: any) => sum + Number(i.amount), 0);
      const pendingIncomesTotal = currentPendingIncomes.reduce((sum: number, i: any) => sum + Number(i.amount), 0);

      const predictedIncome = totalIncome + unpaidIncomesTotal + pendingIncomesTotal;
      
      // totalPaidExpense já exclui compras no cartão (regime de caixa), então a fatura em aberto entra inteira.
      // Antes subtraía as compras "pagas" do ciclo e a fatura sumia da previsão.
      const predictedExpense = totalPaidExpense + pendingCardTotal + unpaidBillsTotal + pendingNonCardTotal;
      const predictedBalance = predictedIncome - predictedExpense - currentMonthInvested;


      setStats({
        totalIncome,
        totalExpense: totalPaidExpense,
        totalInvested: totalInvestedAllTime,
        currentMonthInvested,
        balance,
        cardSpending: totalCardSpending,
        predictedIncome,
        predictedExpense,
        predictedBalance,
        totalContributed,
        totalYield,
        currentMonthYield
      });

      // Process Chart Data (Daily) - Only paid expenses
      const daysInMonth = end.getDate();
      const dailyData = Array.from({ length: daysInMonth }, (_, i) => ({
        day: i + 1,
        entradas: 0,
        saidas: 0,
        investido: 0
      }));

      paidIncomes.forEach((i: any) => {
        const day = parseInt(i.date.split('T')[0].split('-')[2], 10);
        if (dailyData[day - 1]) dailyData[day - 1].entradas += Number(i.amount);
      });

      cashBasisExpenses.forEach((i: any) => {
        const day = parseInt(i.date.split('T')[0].split('-')[2], 10);
        if (dailyData[day - 1]) dailyData[day - 1].saidas += Number(i.amount);
      });

      monthInvestments.forEach((i: any) => {
        const day = parseInt(invDate(i).split('-')[2], 10);
        if (dailyData[day - 1]) dailyData[day - 1].investido += invCash(i);
      });

      setChartData(dailyData);

      // Process Category Data - Including Card Spending, Recurring Bills and Pending Expenses
      const catMap: Record<string, number> = {};
      
      // 1. Non-card PAID expenses of the calendar month
      paidExpenses
        .filter((e: any) => e.payment_method !== 'Cartão de Crédito')
        .forEach((e: any) => {
          const name = e.categories?.name || 'Outros';
          catMap[name] = (catMap[name] || 0) + Number(e.amount);
        });

      // 2. Card expenses belonging to the current bill cycle
      currentBillExpenses.forEach((e: any) => {
        const name = e.categories?.name || 'Outros';
        catMap[name] = (catMap[name] || 0) + Number(e.amount);
      });

      // 3. Unpaid recurring bills for the month (predicted)
      unpaidRecurringBills.forEach((bill: any) => {
        const name = bill.categories?.name || 'Outros';
        catMap[name] = (catMap[name] || 0) + Number(bill.amount);
      });

      // 4. Pending expenses for the month (predicted)
      pendingExpenses.forEach((e: any) => {
        const name = e.categories?.name || 'Outros';
        catMap[name] = (catMap[name] || 0) + Number(e.amount);
      });
      
      setCategoryData(Object.entries(catMap)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value)
      );

      // Process Projection Data (Previous + Current + 2 Months)
      const projection: any[] = [];
      const prevTotalIncome = prevIncomes.reduce((sum: number, i: any) => sum + Number(i.amount), 0);
      const prevCashBasisExpenses = prevExpenses.filter((e: any) => {
        const isCreditCardPurchase = e.payment_method === 'Cartão de Crédito' || e.payment_method === 'Cartão de crédito';
        return !isCreditCardPurchase;
      });
      const prevTotalExpense = prevCashBasisExpenses.reduce((sum: number, e: any) => sum + Number(e.amount), 0);

      for (let i = -1; i <= 4; i++) {
        const targetDate = addMonths(currentDate, i);
        const monthName = format(targetDate, 'MMM', { locale: ptBR }).replace('.', '').toUpperCase();
        
        if (i === -1) {
          // Previous Month: Actuals
          projection.push({
            name: monthName,
            past: true,
            entradas: prevTotalIncome,
            saidas: prevTotalExpense
          });
        } else if (i === 0) {
          // Current month: actual + pending
          projection.push({
            name: monthName,
            current: true,
            entradas: predictedIncome,
            saidas: predictedExpense
          });
        } else {
          // Meses futuros: receitas fixas + contas fixas + faturas de cartão já comprometidas
          // (parcelas lançadas) + outros gastos já lançados para aquele mês.
          const monthRecurringIncomes = recurringIncomes.reduce((sum: number, inc: any) => sum + Number(inc.amount), 0);
          const monthRecurringBills = recurringBills.reduce((sum: number, bill: any) => sum + Number(bill.amount), 0);

          // Contas fixas já são somadas acima; despesas ligadas a elas ficam de fora para não contar duas vezes
          const futureExpenses = [...allPaidExpenses, ...pendingExpenses].filter((e: any) => !e.recurring_bill_id);
          const tYear = targetDate.getFullYear();
          const tMonth = targetDate.getMonth();

          let monthCardBills = 0;
          creditCards.forEach((card: any) => {
            const dueDay = card.due_day || 10;
            const closingDay = card.closing_day || (dueDay > 7 ? dueDay - 7 : 1);
            const { start: cStart, end: cEnd } = getBillCycle(tYear, tMonth, closingDay, dueDay);
            monthCardBills += futureExpenses
              .filter((e: any) => {
                const d = e.date.split('T')[0];
                return isCardPayment(e) && e.credit_card_id === card.id && d >= cStart && d <= cEnd;
              })
              .reduce((sum: number, e: any) => sum + Number(e.amount), 0);
            // Parcelas no formato antigo (tabela installments)
            monthCardBills += pendingInstallments
              .filter((inst: any) => {
                const purchase = allCardPurchases.find((pp: any) => pp.id === inst.purchase_id);
                return purchase && purchase.card_id === card.id && inst.due_date >= cStart && inst.due_date <= cEnd;
              })
              .reduce((sum: number, inst: any) => sum + Number(inst.amount), 0);
          });

          const tKey = format(targetDate, 'yyyy-MM');
          const monthOtherExpenses = futureExpenses
            .filter((e: any) => !isCardPayment(e) && !isStatementPayment(e) && String(e.date).startsWith(tKey))
            .reduce((sum: number, e: any) => sum + Number(e.amount), 0);

          projection.push({
            name: monthName,
            entradas: monthRecurringIncomes,
            saidas: monthRecurringBills + monthCardBills + monthOtherExpenses,
            fixas: monthRecurringBills,
            cartao: monthCardBills,
            outras: monthOtherExpenses
          });
        }
      }
      setProjectionData(projection);

      // Process Card Debt (Future Installments + Future Card Expenses)
      const debtMap: Record<string, number> = {};
      
      // 1. Process from pendingInstallments (legacy/fallback)
      pendingInstallments.forEach((inst: any) => {
        const purchase = allCardPurchases.find((p: any) => p.id === inst.purchase_id);
        if (purchase) {
          const cardId = purchase.card_id;
          debtMap[cardId] = (debtMap[cardId] || 0) + Number(inst.amount);
        }
      });

      // 2. Process from future card expenses (from the expenses table)
      creditCards.forEach((card: any) => {
        const dueDay = card.due_day || 10;
        const closingDay = card.closing_day || (dueDay > 7 ? dueDay - 7 : 1);
        const { end: cardCycleEndStr } = getBillCycle(currentDate.getFullYear(), currentDate.getMonth(), closingDay, dueDay);

        // Filter paid and pending expenses for this card that fall after the current billing cycle
        const futurePaid = allPaidExpenses.filter((e: any) => {
          const expenseDateStr = e.date.split('T')[0];
          return e.credit_card_id === card.id && isCardMethod(e) && expenseDateStr > cardCycleEndStr;
        });

        const futurePending = pendingExpenses.filter((e: any) => {
          const expenseDateStr = e.date.split('T')[0];
          return e.credit_card_id === card.id && isCardMethod(e) && expenseDateStr > cardCycleEndStr;
        });

        const futureTotal = [...futurePaid, ...futurePending].reduce((sum: number, e: any) => sum + Number(e.amount), 0);
        debtMap[card.id] = (debtMap[card.id] || 0) + futureTotal;
      });

      const debtData = creditCards.map((card: any) => {
        const bank = banks.find((b: any) => b.id === card.bank_id);
        let color = bank?.color || '#3b82f6';
        const bankName = bank?.name?.toLowerCase() || '';
        if (!bank?.color) {
          if (bankName.includes('nubank')) color = '#8A05BE';
          else if (bankName.includes('inter')) color = '#FF7A00';
          else if (bankName.includes('itau') || bankName.includes('itaú')) color = '#EC7000';
          else if (bankName.includes('santander')) color = '#CC0000';
          else if (bankName.includes('bradesco')) color = '#ED1C24';
        }

        return {
          name: card.name,
          value: debtMap[card.id] || 0,
          color: color
        };
      }).sort((a: any, b: any) => b.value - a.value);
      
      setCardDebtData(debtData);
      setCardsOverview(cardsOv.map(c => ({ ...c, future: debtMap[c.id] || 0 })));

      setRecurringIncomesReminders(unpaidRecurringIncomes);

      // Calculate Category Budgets
      const budgets: Record<string, number> = {};
      budgetsData.forEach((item: any) => {
        budgets[item.category_id] = Number(item.limit_amount);
      });

      const budgetExpenses = [
        // 1. Non-card PAID expenses of the calendar month
        ...paidExpenses.filter((e: any) => e.payment_method !== 'Cartão de Crédito' && e.payment_method !== 'Cartão de crédito'),
        // 2. Card expenses of the current bill cycle
        ...currentBillExpenses,
        // 3. Pending non-card expenses of the calendar month
        ...currentPendingNonCard
      ];

      const activeBudgetsData = categories
        // Comida a Vista fica fora: segue o ciclo do dia 15 e tem quadro próprio no topo
        .filter((c: any) => budgets[c.id] !== undefined && !isFoodCashCategory(c.name))
        .map((c: any) => {
          const limit = budgets[c.id];
          const spent = budgetExpenses
            .filter((e: any) => e.category_id === c.id)
            .reduce((sum: number, e: any) => sum + Number(e.amount), 0);
          const percent = limit > 0 ? (spent / limit) * 100 : 0;
          
          return {
            id: c.id,
            name: c.name,
            limit,
            spent,
            percent
          };
        });

      setActiveBudgets(activeBudgetsData);

    } catch (error: any) {
      console.error('fetchDashboardData: Error', error);
      setError(handleSupabaseError(error, 'Erro ao carregar dados do dashboard.'));
    } finally {
      setLoading(false);
    }
  }, [currentDate]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // Saldo das contas: o que o banco informou na última busca do Open Finance (não depende do mês escolhido)
  const [accountBalances, setAccountBalances] = useState<any[]>([]);
  useEffect(() => {
    (async () => {
      const [{ data: links }, { data: bankRows }] = await Promise.all([
        supabase.from('bank_links').select('id, name, number, bank_id, person_id, balance, balance_at').eq('kind', 'BANK').eq('ignored', false).not('balance', 'is', null),
        supabase.from('banks').select('id, name, people:person_id(name)'),
      ]);
      // A mesma conta conectada duas vezes (mesmo banco e número) conta uma vez só: fica a atualizada por último
      const unique = new Map<string, any>();
      for (const l of links ?? []) {
        const k = `${l.bank_id}|${l.number ?? l.id}`;
        const prev = unique.get(k);
        if (!prev || String(l.balance_at ?? '') > String(prev.balance_at ?? '')) unique.set(k, l);
      }
      setAccountBalances(Array.from(unique.values()).map((l: any) => {
        const bank = (bankRows ?? []).find((b: any) => b.id === l.bank_id) as any;
        return { ...l, bankName: bank?.name ?? l.name, person: bank?.people?.name ?? null, balance: Number(l.balance) };
      }).sort((a: any, b: any) => b.balance - a.balance));
    })();
  }, []);
  const accountsTotal = accountBalances.reduce((s, a) => s + a.balance, 0);
  const balanceWhen = (iso: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    const days = differenceInCalendarDays(new Date(), d);
    const hm = format(d, 'HH:mm');
    return days === 0 ? `hoje às ${hm}` : days === 1 ? `ontem às ${hm}` : format(d, 'dd/MM');
  };

  const handlePayBill = async (bill: any, opts?: PayOpts): Promise<boolean> => {
    try {
      const { data: { user } } = await getHouseholdUser();
      if (!user) return false;

      const { error } = await supabase.from('expenses').insert([{
        description: `Pagamento: ${bill.name}`,
        amount: opts?.amount ?? bill.amount,
        date: `${opts?.date ?? format(new Date(), 'yyyy-MM-dd')}T12:00:00`,
        category_id: bill.category_id,
        person_id: bill.responsible_id,
        payment_method: bill.payment_method,
        credit_card_id: bill.credit_card_id,
        is_fixed: true,
        recurring_bill_id: bill.id,
        status: 'paid',
        user_id: user.id
      }]);

      if (error) throw error;
      fetchDashboardData(true);
      return true;
    } catch (error: any) {
      toast.error(`Erro ao pagar conta: ${error.message}`);
      return false;
    }
  };

  const handleReceiveIncome = async (income: any, opts?: PayOpts): Promise<boolean> => {
    try {
      const { data: { user } } = await getHouseholdUser();
      if (!user) return false;

      const { error } = await supabase.from('incomes').insert([{
        description: `Recebimento: ${income.name}`,
        amount: opts?.amount ?? income.amount,
        date: `${opts?.date ?? format(new Date(), 'yyyy-MM-dd')}T12:00:00`,
        category_id: income.category_id,
        person_id: income.person_id,
        bank_id: income.bank_id,
        recurring_income_id: income.id,
        user_id: user.id
      }]);

      if (error) throw error;
      fetchDashboardData(true);
      return true;
    } catch (error: any) {
      toast.error(`Erro ao receber receita: ${error.message}`);
      return false;
    }
  };

  const handleConfirmExpensePayment = async (expenseId: string, opts?: PayOpts): Promise<boolean> => {
    try {
      const { error } = await supabase
        .from('expenses')
        .update({ 
          status: 'paid',
          // Data informada no pagamento (ou hoje), para o saldo cair no dia certo
          date: `${opts?.date ?? format(new Date(), 'yyyy-MM-dd')}T12:00:00`,
          ...(opts ? { amount: opts.amount } : {})
        })
        .eq('id', expenseId);

      if (error) throw error;
      fetchDashboardData(true);
      return true;
    } catch (error: any) {
      toast.error(`Erro ao confirmar pagamento: ${error.message}`);
      return false;
    }
  };

  const handleConfirmIncomeReceipt = async (incomeId: string, opts?: PayOpts): Promise<boolean> => {
    try {
      const { error } = await supabase
        .from('incomes')
        .update({ 
          status: 'paid',
          date: `${opts?.date ?? format(new Date(), 'yyyy-MM-dd')}T12:00:00`,
          ...(opts ? { amount: opts.amount } : {})
        })
        .eq('id', incomeId);

      if (error) throw error;
      fetchDashboardData(true);
      return true;
    } catch (error: any) {
      toast.error(`Erro ao confirmar recebimento: ${error.message}`);
      return false;
    }
  };

  const handlePayCardBill = async (bill: any, opts?: PayOpts): Promise<boolean> => {
    if (bill.amount <= 0) {
      toast.info('Esta fatura não possui gastos pendentes para pagar.');
      return false;
    }

    try {
      const { data: { user } } = await getHouseholdUser();
      if (!user) return false;

      // 1. Fetch categories to find a suitable one (e.g. "Outros" or "Cartão de Crédito")
      const { data: categories } = await supabase
        .from('categories')
        .select('id, name')
        .eq('user_id', user.id)
        .eq('type', 'expense');
      
      const categoryId = categories?.find((c: any) => c.name.toLowerCase().includes('outros'))?.id ||
                         categories?.find((c: any) => c.name.toLowerCase().includes('cartão'))?.id ||
                         categories?.[0]?.id;

      // 2. Insert card statement payment expense
      const { error: insertError } = await supabase.from('expenses').insert([{
        description: `Pagamento Fatura ${bill.cardName}`,
        amount: opts?.amount ?? bill.amount,
        date: `${opts?.date ?? format(new Date(), 'yyyy-MM-dd')}T12:00:00`,
        category_id: categoryId,
        person_id: bill.holderId,
        payment_method: 'Pix',
        credit_card_id: bill.cardId,
        is_fixed: false,
        status: 'paid',
        user_id: user.id
      }]);
      if (insertError) throw insertError;

      // 3. Update individual expenses under this bill to 'paid' (KEEPING original dates!)
      if (bill.expenseIds && bill.expenseIds.length > 0) {
        const { error: expError } = await supabase
          .from('expenses')
          .update({ 
            status: 'paid'
          })
          .in('id', bill.expenseIds);
        if (expError) throw expError;
      }

      // 4. Update installments table
      if (bill.installmentIds && bill.installmentIds.length > 0) {
        const { error: instError } = await supabase
          .from('installments')
          .update({ status: 'paid' })
          .in('id', bill.installmentIds);
        if (instError) throw instError;
      }

      fetchDashboardData(true);
      return true;
    } catch (error: any) {
      toast.error(`Erro ao pagar fatura: ${error.message}`);
      return false;
    }
  };

  if (error) {
    return (
      <SidebarLayout>
        <div className="min-h-[60vh] flex flex-col items-center justify-center text-center gap-6">
          <div className="w-16 h-16 bg-danger/10 rounded-full flex items-center justify-center text-danger">
            <AlertCircle className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold">Não deu para carregar</h2>
            <p className="text-text-secondary max-w-md">{error}</p>
          </div>
          <button onClick={() => fetchDashboardData()} className="btn-primary flex items-center gap-2">
            <RefreshCcw className="w-4 h-4" />
            Tentar de novo
          </button>
        </div>
      </SidebarLayout>
    );
  }

  if (loading) {
    return (
      <SidebarLayout>
        <div className="min-h-[60vh] flex items-center justify-center">
          <div className="flex flex-col items-center gap-4">
            <RefreshCcw className="w-7 h-7 text-accent animate-spin" />
            <p className="tag-mono animate-pulse">Carregando seus números…</p>
          </div>
        </div>
      </SidebarLayout>
    );
  }

  // ---------- Dados derivados para a tela ----------
  const isThisMonth = isSameMonth(currentDate, new Date());
  const monthLabel = format(currentDate, 'MMMM yyyy', { locale: ptBR });
  const todayStr = format(new Date(), 'yyyy-MM-dd');

  const usedPct = stats.predictedIncome > 0
    ? Math.round((stats.predictedExpense / stats.predictedIncome) * 100)
    : 0;
  const investPct = stats.predictedIncome > 0
    ? Math.round((stats.currentMonthInvested / stats.predictedIncome) * 100)
    : 0;

  // Categorias (rosca + lista): top 6 + "Outras"
  const categoryTotal = categoryData.reduce((s: number, c: any) => s + c.value, 0);
  const topCategories = categoryData.slice(0, 6).map((c: any, i: number) => ({ ...c, color: CHART_COLORS[i] }));
  const restCategories = categoryData.slice(6);
  const donutCategories = restCategories.length
    ? [...topCategories, { name: 'Outras', value: restCategories.reduce((s: number, c: any) => s + c.value, 0), color: CHART_OTHER }]
    : topCategories;
  const listCategories = showAllCategories
    ? categoryData.map((c: any, i: number) => ({ ...c, color: i < 6 ? CHART_COLORS[i] : CHART_OTHER }))
    : donutCategories;
  const budgetByName = new Map(activeBudgets.map((b: any) => [b.name, b]));
  const overBudget = activeBudgets.filter((b: any) => b.limit > 0 && b.spent > b.limit);

  // Cartões: cor fixa por cartão (ordem do cadastro), igual em todos os blocos
  const cardColor = (name: string) => {
    const i = cardsOverview.findIndex(c => c.name === name);
    return i >= 0 ? CHART_COLORS[i % CHART_COLORS.length] : CHART_OTHER;
  };
  const totalDebt = cardDebtData.reduce((s: number, c: any) => s + c.value, 0);
  const maxDebt = Math.max(1, ...cardDebtData.map((c: any) => c.value));
  const cardsToPay = cardBillReminders.reduce((s: number, b: any) => s + b.amount, 0);

  // Agenda: tudo que falta pagar ou receber no mês, em ordem de data
  const dateFromDay = (day: number) =>
    format(clampedDate(currentDate.getFullYear(), currentDate.getMonth(), Number(day) || 1), 'yyyy-MM-dd');
  const agenda = [
    ...cardBillReminders.map((b: any) => ({
      key: b.id, date: dateFromDay(b.due_day), name: b.name, kind: 'Fatura', receive: false,
      amount: b.amount, onDone: (o?: PayOpts) => handlePayCardBill(b, o), doneLabel: 'Pagar fatura'
    })),
    ...pendingExpenses.map((e: any) => ({
      key: e.id, date: e.date.split('T')[0], name: e.description, kind: 'Avulsa', receive: false,
      amount: Number(e.amount), onDone: (o?: PayOpts) => handleConfirmExpensePayment(e.id, o), doneLabel: 'Confirmar pagamento'
    })),
    ...recurringBillsReminders.map((b: any) => ({
      key: b.id, date: dateFromDay(b.due_day), name: b.name, kind: 'Conta fixa', receive: false,
      amount: Number(b.amount), onDone: (o?: PayOpts) => handlePayBill(b, o), doneLabel: 'Marcar como pago'
    })),
    ...pendingIncomes.map((i: any) => ({
      key: i.id, date: i.date.split('T')[0], name: i.description, kind: 'Receita', receive: true,
      amount: Number(i.amount), onDone: (o?: PayOpts) => handleConfirmIncomeReceipt(i.id, o), doneLabel: 'Confirmar recebimento'
    })),
    ...recurringIncomesReminders.map((i: any) => ({
      key: i.id, date: dateFromDay(i.due_day), name: i.name, kind: 'Receita fixa', receive: true,
      amount: Number(i.amount), onDone: (o?: PayOpts) => handleReceiveIncome(i, o), doneLabel: 'Marcar como recebido'
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const toPay = agenda.filter(a => !a.receive).reduce((s, a) => s + a.amount, 0);

  // Aviso de vencimento: contas vencidas ou que vencem nos próximos 7 dias (só no mês atual)
  const DUE_WINDOW = 7;
  const dueLimitStr = format(addDays(new Date(), DUE_WINDOW), 'yyyy-MM-dd');
  // Contas do mês seguinte: avulsas podem ser pagas aqui; contas fixas só avisam
  // (a baixa da conta fixa do mês seguinte é feita quando o mês virar, para não contar como paga no mês atual)
  const nextMonthItems = nextMonthDue.map((n: any) => n.kind === 'expense'
    ? { key: n.item.id, date: n.date, name: n.item.description, kind: 'Avulsa', receive: false, amount: Number(n.item.amount),
        onDone: (o?: PayOpts) => handleConfirmExpensePayment(n.item.id, o), doneLabel: 'Confirmar pagamento', infoOnly: false }
    : { key: `next-${n.item.id}`, date: n.date, name: n.item.name, kind: 'Conta fixa', receive: false, amount: Number(n.item.amount),
        onDone: async () => false, doneLabel: '', infoOnly: true });
  const dueSoon: any[] = isThisMonth
    ? [...agenda.filter(a => !a.receive && a.date <= dueLimitStr), ...nextMonthItems].sort((a, b) => a.date.localeCompare(b.date))
    : [];
  const overdueCount = dueSoon.filter(a => a.date < todayStr).length;
  const upcomingCount = dueSoon.length - overdueCount;
  const dueSoonTotal = dueSoon.reduce((s, a) => s + a.amount, 0);
  const dueAlertKey = `${todayStr}|${dueSoon.map(a => a.key).join(',')}`;
  const showDueAlert = dueSoon.length > 0 && hiddenDueKey !== dueAlertKey;
  const hideDueAlert = () => {
    window.localStorage.setItem('due-alert-hidden', dueAlertKey);
    setHiddenDueKey(dueAlertKey);
  };
  const openPayConfirm = (item: any) => {
    setPayConfirm(item);
    // Já venceu: sugere a data do vencimento (quem entra dias depois costuma ter pago no dia); senão, hoje
    setPayDateValue(item.date < todayStr ? item.date : todayStr);
    setPayAmountValue(Number(item.amount).toFixed(2).replace('.', ','));
  };
  const parseMoney = (v: string) => {
    const clean = v.replace(/[^\d,.-]/g, '');
    // "1.500" é mil e quinhentos (ponto de milhar), não 1,5
    const thousands = /^-?\d{1,3}(\.\d{3})+$/.test(clean);
    const n = clean.includes(',') || thousands ? Number(clean.replace(/\./g, '').replace(',', '.')) : Number(clean);
    return Number.isFinite(n) ? n : NaN;
  };
  const payAmountNumber = parseMoney(payAmountValue);
  const payFormValid = !!payDateValue && payDateValue <= todayStr && payAmountNumber > 0;
  const submitPayConfirm = async () => {
    if (!payConfirm || !payFormValid || paySaving) return;
    setPaySaving(true);
    const ok = await payConfirm.onDone({ date: payDateValue, amount: Math.round(payAmountNumber * 100) / 100 });
    setPaySaving(false);
    if (ok) {
      const [y, m, d] = payDateValue.split('-');
      toast.success(`${payConfirm.name}: ${payConfirm.receive ? 'recebido' : 'pago'} em ${d}/${m}/${y}.`);
      setPayConfirm(null);
    }
  };
  const dueLabel = (date: string) => {
    const diff = differenceInCalendarDays(parseISO(date), parseISO(todayStr));
    if (diff < 0) return diff === -1 ? 'venceu ontem' : `venceu há ${-diff} dias`;
    if (diff === 0) return 'vence hoje';
    if (diff === 1) return 'vence amanhã';
    return `vence em ${diff} dias`;
  };
  const toReceive = agenda.filter(a => a.receive).reduce((s, a) => s + a.amount, 0);

  const balanceForecast = stats.predictedBalance;
  const when = isThisMonth ? 'este mês' : `em ${format(currentDate, 'MMMM', { locale: ptBR })}`;

  // Fluxo do mês: o que já entrou/saiu + o que está agendado, acumulado dia a dia
  const daysInView = chartData.length;
  const monthKey = format(currentDate, 'yyyy-MM');
  const nowKey = format(new Date(), 'yyyy-MM');
  const todayDay = isThisMonth ? new Date().getDate() : monthKey < nowKey ? daysInView : 0;
  const scheduled = new Array(daysInView).fill(0);
  agenda.forEach(a => {
    if (!daysInView) return;
    const key = a.date.slice(0, 7);
    let idx = key < monthKey ? 0 : key > monthKey ? daysInView - 1 : Number(a.date.slice(8, 10)) - 1;
    // Pendência atrasada no mês atual: entra a partir de amanhã
    if (isThisMonth) idx = Math.min(daysInView - 1, Math.max(idx, todayDay));
    scheduled[idx] += a.receive ? a.amount : -a.amount;
  });
  let realAcc = 0;
  let totalAcc = 0;
  const flowData = chartData.map((d: any, i: number) => {
    const day = i + 1;
    const realDelta = d.entradas - d.saidas - (d.investido || 0);
    realAcc += realDelta;
    totalAcc += realDelta + scheduled[i];
    return {
      day,
      realizado: day <= todayDay ? realAcc : null,
      previsto: day > todayDay ? totalAcc : day === todayDay ? realAcc : null,
      saldo: day <= todayDay ? realAcc : totalAcc
    };
  });
  const flowEnd = flowData.length ? flowData[flowData.length - 1].saldo : 0;
  const flowMin = flowData
    .filter((d: any) => d.day >= Math.max(1, todayDay))
    .reduce((m: any, d: any) => (m === null || d.saldo < m.saldo ? d : m), null as any);
  const flowTicks = flowData.filter((d: any) => d.day === 1 || d.day % 5 === 0).map((d: any) => d.day);

  // Investimentos
  const yieldPct = stats.totalContributed > 0 ? (stats.totalYield / stats.totalContributed) * 100 : 0;
  const allocTop = investSummary.allocation.slice(0, 6).map((c: any, i: number) => ({ ...c, color: CHART_COLORS[i] }));
  const allocRest = investSummary.allocation.slice(6);
  const allocation = allocRest.length
    ? [...allocTop, { name: 'Outros', value: allocRest.reduce((s: number, c: any) => s + c.value, 0), color: CHART_OTHER }]
    : allocTop;
  const allocTotal = allocation.reduce((s: number, c: any) => s + c.value, 0);
  const maxAsset = Math.max(1, ...investSummary.topAssets.map((a: any) => a.value));

  // Histórico 12 meses
  const histWithData = historyData.filter((h: any) => h.entradas > 0 || h.saidas > 0);
  const avg = (k: string) => (histWithData.length ? histWithData.reduce((s: number, h: any) => s + (h[k] || 0), 0) / histWithData.length : 0);

  const tooltipStyle = {
    contentStyle: { backgroundColor: cc.tooltipBg, border: `1px solid ${cc.tooltipBorder}`, borderRadius: 12, fontSize: 12 },
    itemStyle: { color: cc.text },
    labelStyle: { color: cc.textSecondary, marginBottom: 4 },
    formatter: (value: any) => brl(Number(value)),
  };

  const ProjectionTooltip = ({ active, payload }: any) => {
    if (!active || !payload?.length) return null;
    const p = payload[0].payload;
    const row = (label: string, value: number, strong = false) => (
      <div className="flex justify-between gap-6">
        <span style={{ color: cc.textSecondary }}>{label}</span>
        <span style={{ color: cc.text, fontWeight: strong ? 600 : 400 }}>{brl(value)}</span>
      </div>
    );
    return (
      <div style={{ ...tooltipStyle.contentStyle, padding: '10px 12px', minWidth: 210 }} className="flex flex-col gap-1">
        <div style={{ color: cc.textSecondary }} className="mb-1">
          {p.name}{p.past ? ' · realizado' : p.current ? ' · previsto' : ' · projeção'}
        </div>
        {row('Entradas', p.entradas, true)}
        {row('Saídas', p.saidas, true)}
        {p.fixas !== undefined && (
          <div className="flex flex-col gap-0.5 pl-3 text-[11px]">
            {row('Contas fixas', p.fixas)}
            {row('Faturas de cartão', p.cartao)}
            {p.outras > 0 && row('Outros lançados', p.outras)}
          </div>
        )}
        <div className="mt-1 pt-1" style={{ borderTop: `1px solid ${cc.tooltipBorder}` }}>
          {row(p.entradas - p.saidas >= 0 ? 'Sobra' : 'Falta', Math.abs(p.entradas - p.saidas), true)}
        </div>
      </div>
    );
  };

  const ProjectionTick = ({ x, y, payload }: any) => {
    const p = projectionData.find((d: any) => d.name === payload.value);
    const left = p ? p.entradas - p.saidas : 0;
    return (
      <g transform={`translate(${x},${y})`}>
        <text dy={14} textAnchor="middle" fill={p?.current ? cc.text : cc.textSecondary} fontSize={11} fontFamily="var(--font-geist-mono)">
          {payload.value}{p?.current ? ' · ATUAL' : ''}
        </text>
        <text dy={30} textAnchor="middle" fill={left >= 0 ? cc.accent : cc.danger} fontSize={12} fontWeight={600}>
          {compactBRL(left)}
        </text>
      </g>
    );
  };

  return (
    <SidebarLayout>
      <div className="flex flex-col gap-4">
        {/* Cabeçalho */}
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex flex-col gap-2 min-w-0">
            <span className="self-start inline-flex items-center gap-2 font-mono text-xs uppercase text-text-secondary border border-white/[0.16] rounded-full px-3 py-1">
              <span className="w-[7px] h-[7px] bg-accent rounded-[2px]" />
              {monthLabel}
            </span>
            <h1 className="font-display font-semibold text-[30px] sm:text-[40px] leading-[1.04]">
              {balanceForecast >= 0 ? 'Sobram ' : 'Faltam '}
              <span className={balanceForecast >= 0 ? 'text-accent font-extrabold' : 'text-danger font-extrabold'}>
                {brl(Math.abs(balanceForecast), 0)}
              </span>
              {` ${when}.`}
            </h1>
            <p className="text-text-secondary text-sm">
              {stats.predictedIncome > 0
                ? `${usedPct}% do que entra já está comprometido.`
                : 'Nenhuma entrada prevista para o mês.'}
              {overBudget.length > 0 && (
                <span className="text-danger">
                  {' '}{overBudget.map((b: any) => b.name).join(', ')} {overBudget.length > 1 ? 'passaram' : 'passou'} do orçamento.
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center glass rounded-full">
              <button
                onClick={() => setCurrentDate(subMonths(currentDate, 1))}
                className="w-11 h-11 flex items-center justify-center text-text-secondary hover:text-foreground cursor-pointer"
                aria-label="Mês anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-sm font-semibold px-1 min-w-[78px] text-center capitalize">
                {format(currentDate, 'MMM yyyy', { locale: ptBR }).replace('.', '')}
              </span>
              <button
                onClick={() => setCurrentDate(addMonths(currentDate, 1))}
                className="w-11 h-11 flex items-center justify-center text-text-secondary hover:text-foreground cursor-pointer"
                aria-label="Próximo mês"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <Link href={`/relatorio?mes=${format(currentDate, 'yyyy-MM')}`} className="btn-secondary !py-0 h-11 inline-flex items-center gap-1.5 text-sm">
              <FileText className="w-4 h-4" /> Relatório
            </Link>
            <Link href="/saidas" className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm">
              <Plus className="w-4 h-4" /> Novo lançamento
            </Link>
          </div>
        </header>

        {/* Comida à vista: gasto e disponível no ciclo do dia 15 */}
        <FoodCashCard />

        {/* Aviso de vencimento */}
        {showDueAlert && (
          <section
            className={`card !p-4 sm:!p-5 flex flex-col gap-3 border ${overdueCount > 0 ? '!border-danger/40' : '!border-accent/30'}`}
            aria-label="Contas a vencer"
          >
            <div className="flex items-start gap-3">
              <span className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${overdueCount > 0 ? 'bg-danger/15 text-danger' : 'bg-accent/15 text-accent'}`}>
                <BellRing className="w-5 h-5" />
              </span>
              <div className="flex-1 min-w-0">
                <h2 className="font-semibold text-[17px] leading-snug">
                  {overdueCount > 0 && <span className="text-danger">{overdueCount} {overdueCount === 1 ? 'conta vencida' : 'contas vencidas'}</span>}
                  {overdueCount > 0 && upcomingCount > 0 && ' e '}
                  {upcomingCount > 0 && `${upcomingCount} ${upcomingCount === 1 ? 'vence' : 'vencem'} nos próximos ${DUE_WINDOW} dias`}
                </h2>
                <p className="text-sm text-text-secondary">Total de {brl(dueSoonTotal)}. Marque como pago aqui mesmo.</p>
              </div>
              <button
                onClick={hideDueAlert}
                className="w-9 h-9 -mr-1 -mt-1 rounded-full flex items-center justify-center text-text-secondary hover:text-foreground hover:bg-white/[0.08] shrink-0 cursor-pointer"
                aria-label="Dispensar aviso por hoje"
                title="Dispensar por hoje"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-2">
              {dueSoon.map(item => {
                const late = item.date < todayStr;
                return (
                  <div key={`due-${item.kind}-${item.key}`} className="flex items-center gap-3 rounded-[14px] bg-white/[0.04] px-3 py-2.5">
                    <div className="w-9 shrink-0 text-center">
                      <div className={`font-display font-extrabold text-lg leading-none ${late ? 'text-danger' : ''}`}>{item.date.slice(8, 10)}</div>
                      <div className="font-mono text-[10px] text-text-secondary uppercase">
                        {format(parseISO(item.date), 'MMM', { locale: ptBR }).replace('.', '')}
                      </div>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{item.name}</div>
                      <div className={`text-xs ${late ? 'text-danger' : 'text-text-secondary'}`}>
                        {item.kind} · {dueLabel(item.date)}
                      </div>
                    </div>
                    <span className="text-sm font-semibold whitespace-nowrap">{brl(item.amount)}</span>
                    {item.infoOnly ? (
                      <span className="w-9 h-9 shrink-0 rounded-full border border-dashed border-white/[0.16] text-text-secondary flex items-center justify-center" title="Conta do mês que vem: dá baixa quando o mês virar">
                        <BellRing className="w-3.5 h-3.5" />
                      </span>
                    ) : (
                    <button
                      onClick={() => openPayConfirm(item)}
                      className="w-9 h-9 shrink-0 rounded-full border border-white/[0.16] text-accent hover:bg-accent hover:text-on-accent hover:border-accent flex items-center justify-center transition-colors cursor-pointer"
                      aria-label={`${item.doneLabel}: ${item.name}`}
                      title={item.doneLabel}
                    >
                      <Check className="w-4 h-4" strokeWidth={2.4} />
                    </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Números do mês */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-4">
          <div className="bg-accent text-on-accent rounded-[18px] p-5 flex flex-col gap-2.5">
            <span className="font-mono text-xs">SALDO DO MÊS</span>
            <span className="font-display font-extrabold text-[30px] leading-none tracking-tight">{brl(stats.balance)}</span>
            <div className="h-2 rounded-full bg-on-accent/15">
              <div className="h-full rounded-full bg-on-accent" style={{ width: `${Math.min(100, usedPct)}%` }} />
            </div>
            <span className="text-[13px] font-medium">Previsto no fim do mês: {brl(balanceForecast)}</span>
          </div>

          <div className="card !p-5 flex flex-col gap-2.5">
            <span className="tag-mono flex items-center gap-2"><TrendingUp className="w-3.5 h-3.5 text-accent" />Entradas</span>
            <span className="font-display font-semibold text-[28px] leading-none tracking-tight">{brl(stats.totalIncome)}</span>
            <span className="text-[13px] text-text-secondary">Previsto: <span className="text-accent font-medium">{brl(stats.predictedIncome)}</span></span>
            <span className="text-xs text-text-secondary">{brl(toReceive)} ainda a receber</span>
          </div>

          <div className="card !p-5 flex flex-col gap-2.5">
            <span className="tag-mono flex items-center gap-2"><TrendingDown className="w-3.5 h-3.5 text-danger" />Saídas</span>
            <span className="font-display font-semibold text-[28px] leading-none tracking-tight">{brl(stats.totalExpense)}</span>
            <span className="text-[13px] text-text-secondary">Previsto: <span className="text-foreground font-medium">{brl(stats.predictedExpense)}</span></span>
            <span className="text-xs text-text-secondary">{brl(toPay)} ainda a pagar</span>
          </div>

          <div className="card !p-5 flex flex-col gap-2.5">
            <span className="tag-mono flex items-center gap-2"><CreditCard className="w-3.5 h-3.5" />Faturas de cartão</span>
            <span className="font-display font-semibold text-[28px] leading-none tracking-tight">{brl(stats.cardSpending)}</span>
            <span className="text-[13px] text-text-secondary">
              {cardBillReminders.length > 0
                ? <>{cardBillReminders.length} {cardBillReminders.length > 1 ? 'faturas' : 'fatura'} a pagar: <span className="text-foreground font-medium">{brl(cardsToPay)}</span></>
                : 'Nenhuma fatura em aberto'}
            </span>
            <span className="text-xs text-text-secondary">{brl(totalDebt)} parcelado nos próximos meses</span>
          </div>

          <div className="card !p-5 flex flex-col gap-2.5 sm:col-span-2 lg:col-span-1">
            <span className="tag-mono flex items-center gap-2"><span className="w-2 h-2 rounded-[2px] bg-invest" />Investido no mês</span>
            <span className="font-display font-semibold text-[28px] leading-none tracking-tight text-invest-text">{brl(stats.currentMonthInvested)}</span>
            <div className="h-1.5 rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-invest" style={{ width: `${Math.min(100, investPct)}%` }} />
            </div>
            <span className="text-xs text-text-secondary">
              {investPct}% da renda{stats.currentMonthYield > 0 ? ` · rendeu ${brl(stats.currentMonthYield)}` : ''} · patrimônio {brl(stats.totalInvested, 0)}
            </span>
          </div>
        </section>

        <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Fluxo do mês */}
          <div className="card xl:col-span-7 2xl:col-span-8 flex flex-col gap-4">
            <div className="flex flex-wrap justify-between items-start gap-4">
              <div>
                <h2 className="font-semibold text-[22px]">Fluxo do mês</h2>
                <p className="text-xs text-text-secondary mt-1">Saldo acumulado dia a dia: o que já aconteceu + o que está agendado</p>
                <div className="flex gap-4 text-xs text-text-secondary mt-2.5">
                  <span className="flex items-center gap-1.5"><span className="w-4 h-0.5 bg-accent" />Realizado</span>
                  <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-accent" />Agendado</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-5">
                {flowMin && (
                  <div className="text-right">
                    <div className="tag-mono !text-[10px]">{isThisMonth ? 'Dia mais apertado daqui pra frente' : 'Dia mais apertado'}</div>
                    <div className={`text-sm font-semibold ${flowMin.saldo < 0 ? 'text-danger' : ''}`}>
                      Dia {flowMin.day}: {brl(flowMin.saldo)}
                    </div>
                  </div>
                )}
                <div className="text-right">
                  <div className="tag-mono !text-[10px]">Fim do mês</div>
                  <div className={`text-sm font-semibold ${flowEnd < 0 ? 'text-danger' : 'text-accent'}`}>{brl(flowEnd)}</div>
                </div>
              </div>
            </div>
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={flowData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="flowFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={cc.accent} stopOpacity={0.28} />
                      <stop offset="100%" stopColor={cc.accent} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke={cc.grid} />
                  <XAxis
                    dataKey="day" axisLine={false} tickLine={false} ticks={flowTicks}
                    tick={{ fill: cc.textSecondary, fontSize: 11 }}
                  />
                  <YAxis
                    axisLine={false} tickLine={false} width={60}
                    tick={{ fill: cc.textSecondary, fontSize: 11 }}
                    tickFormatter={(v) => (Math.abs(v) >= 1000 ? `R$ ${Math.round(v / 1000)}k` : `R$ ${Math.round(v)}`)}
                  />
                  <ReferenceLine y={0} stroke={cc.refLine} />
                  {isThisMonth && (
                    <ReferenceLine
                      x={todayDay} stroke={cc.refLine} strokeDasharray="3 3"
                      label={{ value: 'HOJE', position: 'insideTopRight', fill: cc.textSecondary, fontSize: 10 }}
                    />
                  )}
                  <Tooltip
                    {...tooltipStyle}
                    labelFormatter={(l: any) => `Dia ${l}`}
                    cursor={{ stroke: cc.refLine }}
                  />
                  <Area
                    type="stepAfter" dataKey="realizado" name="Realizado" stroke={cc.accentLine} strokeWidth={2}
                    fill="url(#flowFill)" connectNulls={false} dot={false} activeDot={{ r: 4 }}
                  />
                  <Area
                    type="stepAfter" dataKey="previsto" name="Agendado" stroke={cc.accentLine} strokeWidth={2}
                    strokeDasharray="6 4" fill={cc.accent} fillOpacity={0.06} connectNulls={false} dot={false} activeDot={{ r: 4 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Projeção */}
          <div className="card xl:col-span-7 2xl:col-span-8 flex flex-col gap-4">
            <div className="flex flex-wrap justify-between items-start gap-3">
              <div>
                <h2 className="font-semibold text-[22px]">Projeção dos próximos meses</h2>
                <p className="text-xs text-text-secondary mt-1">Mês anterior realizado · mês atual com pendentes · seguintes com fixas + faturas já parceladas</p>
              </div>
              <div className="flex gap-4 text-xs text-text-secondary">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-accent" />Entradas</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-muted" />Saídas</span>
              </div>
            </div>
            <div className="h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={projectionData} margin={{ top: 10, right: 0, left: 0, bottom: 20 }} barGap={4}>
                  <CartesianGrid vertical={false} stroke={cc.grid} />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={<ProjectionTick />} interval={0} />
                  <YAxis
                    axisLine={false} tickLine={false} width={56}
                    tick={{ fill: cc.textSecondary, fontSize: 11 }}
                    tickFormatter={(v) => (v >= 1000 ? `R$ ${Math.round(v / 1000)}k` : `R$ ${v}`)}
                  />
                  <Tooltip content={<ProjectionTooltip />} cursor={{ fill: cc.cursor }} />
                  <Bar dataKey="entradas" name="Entradas" radius={[4, 4, 0, 0]} maxBarSize={36}>
                    {projectionData.map((p: any, i: number) => (
                      <Cell key={`in-${i}`} fill={cc.accent} fillOpacity={p.current ? 1 : 0.45} />
                    ))}
                  </Bar>
                  <Bar dataKey="saidas" name="Saídas" radius={[4, 4, 0, 0]} maxBarSize={36}>
                    {projectionData.map((p: any, i: number) => (
                      <Cell key={`out-${i}`} fill={p.current ? cc.mutedStrong : cc.muted} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* A pagar e receber */}
          <div className="card xl:col-span-5 xl:col-start-8 2xl:col-span-4 2xl:col-start-9 xl:row-span-3 xl:row-start-1 flex flex-col gap-3 xl:self-stretch">
            <div className="flex justify-between items-baseline gap-3">
              <h2 className="font-semibold text-[22px]">A pagar e receber</h2>
              <span className="text-xs text-text-secondary">{agenda.length} {agenda.length === 1 ? 'item' : 'itens'}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-white/[0.04] px-3 py-2">
                <div className="tag-mono !text-[10px]">A pagar</div>
                <div className="text-sm font-semibold">− {brl(toPay)}</div>
              </div>
              <div className="rounded-xl bg-white/[0.04] px-3 py-2">
                <div className="tag-mono !text-[10px]">A receber</div>
                <div className="text-sm font-semibold text-accent">+ {brl(toReceive)}</div>
              </div>
            </div>
            {agenda.length === 0 ? (
              <p className="text-sm text-text-secondary py-6">Tudo em dia neste mês.</p>
            ) : (
              <div className="relative flex-1 min-h-[420px]">
              <div className="absolute inset-0 flex flex-col overflow-y-auto -mr-2 pr-2">
                {agenda.map(item => {
                  const late = item.date < todayStr;
                  const [y, m, d] = item.date.split('-');
                  const itemMonth = format(new Date(Number(y), Number(m) - 1, 1), 'MMM', { locale: ptBR }).replace('.', '').toUpperCase();
                  return (
                    <div key={`${item.kind}-${item.key}`} className="flex items-center gap-3 py-2.5 border-t border-white/[0.08]">
                      <div className="w-11 shrink-0 text-center">
                        <div className={`font-display font-extrabold text-xl leading-none ${late ? 'text-danger' : ''}`}>{d}</div>
                        <div className="font-mono text-[10px] text-text-secondary">{itemMonth}</div>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">{item.name}</div>
                        <div className={`text-xs ${late ? 'text-danger' : 'text-text-secondary'}`}>
                          {item.kind} · {late ? (item.receive ? 'atrasada' : 'vencida') : item.receive ? 'a receber' : 'a pagar'}
                        </div>
                      </div>
                      <span className={`text-sm font-semibold whitespace-nowrap ${item.receive ? 'text-accent' : ''}`}>
                        {item.receive ? '+ ' : '− '}{brl(item.amount)}
                      </span>
                      <button
                        onClick={() => openPayConfirm(item)}
                        className="w-9 h-9 shrink-0 rounded-full border border-white/[0.16] text-accent hover:bg-accent hover:text-on-accent hover:border-accent flex items-center justify-center transition-colors cursor-pointer"
                        aria-label={item.doneLabel}
                        title={item.doneLabel}
                      >
                        <Check className="w-4 h-4" strokeWidth={2.4} />
                      </button>
                    </div>
                  );
                })}
              </div>
              </div>
            )}
          </div>

          {/* Gastos por categoria */}
          <div className="card xl:col-span-7 2xl:col-span-8 flex flex-col gap-5">
            <div className="flex flex-wrap justify-between items-baseline gap-3">
              <h2 className="font-semibold text-[22px]">Gastos por categoria</h2>
              <span className="tag-mono">Inclui faturas do ciclo e contas previstas</span>
            </div>
            {categoryData.length === 0 ? (
              <p className="text-sm text-text-secondary py-6">Nenhum gasto registrado neste mês.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-[240px_minmax(0,1fr)] gap-8 items-center">
                <div className="h-[240px] relative">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={donutCategories} innerRadius={78} outerRadius={110} paddingAngle={2} dataKey="value" stroke={cc.surface} strokeWidth={2}>
                        {donutCategories.map((c: any) => <Cell key={c.name} fill={c.color} />)}
                      </Pie>
                      <Tooltip {...tooltipStyle} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="tag-mono !text-[10px]">Total</span>
                    <span className="font-display font-semibold text-xl">{brl(categoryTotal, 0)}</span>
                  </div>
                </div>
                <div className="flex flex-col gap-3.5">
                  {listCategories.map((c: any) => {
                    const budget: any = budgetByName.get(c.name);
                    const pctOfTotal = categoryTotal > 0 ? (c.value / categoryTotal) * 100 : 0;
                    const over = budget && budget.limit > 0 && c.value > budget.limit;
                    return (
                      <div key={c.name} className="flex flex-col gap-1.5">
                        <div className="flex justify-between gap-3 text-sm">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: c.color }} />
                            <span className="font-medium truncate">{c.name}</span>
                            {over && <span className="font-mono text-[10px] text-on-accent bg-danger rounded-full px-2 py-0.5 shrink-0">PASSOU</span>}
                          </span>
                          <span className="text-text-secondary whitespace-nowrap">
                            <span className="text-foreground font-semibold">{brl(c.value, 0)}</span>
                            {budget ? ` / ${brl(budget.limit, 0)}` : ` · ${pctOfTotal.toFixed(0)}%`}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-[width] duration-700"
                            style={{
                              width: `${budget && budget.limit > 0 ? Math.min(100, (c.value / budget.limit) * 100) : pctOfTotal}%`,
                              backgroundColor: over ? cc.danger : c.color
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                  {restCategories.length > 0 && (
                    <button
                      onClick={() => setShowAllCategories(v => !v)}
                      className="self-start text-[13px] font-medium text-accent hover:text-foreground cursor-pointer"
                    >
                      {showAllCategories ? 'Agrupar as menores em "Outras"' : `Abrir "Outras" (${restCategories.length})`}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Patrimônio investido */}
          <div className="card xl:col-span-12 flex flex-col gap-5">
            <div className="flex flex-wrap justify-between items-baseline gap-3">
              <div>
                <h2 className="font-semibold text-[22px] flex items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-invest" />Patrimônio investido
                </h2>
                <p className="text-xs text-text-secondary mt-1">Aportes − resgates + rendimentos, em todos os ativos</p>
              </div>
              <Link href="/investimentos" className="text-[13px] font-medium text-invest-text hover:text-foreground">Ver investimentos</Link>
            </div>
            {investSummary.allocation.length === 0 ? (
              <p className="text-sm text-text-secondary py-4">
                Nenhum investimento registrado. Lance aportes em <Link href="/investimentos" className="text-invest-text hover:underline">Investimentos</Link> para acompanhar o patrimônio aqui.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-12 gap-6 xl:gap-8">
                {/* Números + alocação */}
                <div className="xl:col-span-4 flex flex-col gap-5">
                  <div>
                    <div className="tag-mono">Saldo bruto</div>
                    <div className="font-display font-semibold text-[38px] leading-tight tracking-tight text-invest-text">{brl(stats.totalInvested)}</div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-xl bg-white/[0.04] px-2.5 py-2 min-w-0">
                      <div className="tag-mono !text-[10px] truncate">Aportado</div>
                      <div className="text-[13px] font-semibold whitespace-nowrap">{brl(stats.totalContributed, 0)}</div>
                    </div>
                    <div className="rounded-xl bg-white/[0.04] px-2.5 py-2 min-w-0">
                      <div className="tag-mono !text-[10px] truncate">Rendimentos</div>
                      <div className="text-[13px] font-semibold whitespace-nowrap">{stats.totalYield >= 0 ? '+ ' : '− '}{brl(Math.abs(stats.totalYield), 0)}</div>
                    </div>
                    <div className="rounded-xl bg-white/[0.04] px-2.5 py-2 min-w-0">
                      <div className="tag-mono !text-[10px] truncate">Rentab.</div>
                      <div className={`text-[13px] font-semibold whitespace-nowrap ${yieldPct < 0 ? 'text-danger' : ''}`}>{yieldPct.toFixed(1).replace('.', ',')}%</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-[132px_minmax(0,1fr)] gap-4 items-center">
                    <div className="h-[132px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={allocation} innerRadius={42} outerRadius={62} paddingAngle={2} dataKey="value" stroke={cc.surface} strokeWidth={2}>
                            {allocation.map((c: any) => <Cell key={c.name} fill={c.color} />)}
                          </Pie>
                          <Tooltip {...tooltipStyle} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex flex-col gap-2">
                      {allocation.map((c: any) => (
                        <div key={c.name} className="flex justify-between gap-2 text-[13px]">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: c.color }} />
                            <span className="truncate">{c.name}</span>
                          </span>
                          <span className="text-text-secondary whitespace-nowrap">
                            {allocTotal > 0 ? `${((c.value / allocTotal) * 100).toFixed(0)}%` : '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Evolução */}
                <div className="xl:col-span-5 flex flex-col gap-3 lg:order-3 xl:order-none lg:col-span-2 xl:col-span-5">
                  <div className="flex flex-wrap justify-between items-baseline gap-3">
                    <span className="text-sm font-semibold">Evolução do patrimônio</span>
                    <div className="flex gap-4 text-xs text-text-secondary">
                      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-invest" />Aportado</span>
                      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: '#00a888' }} />Rendimentos</span>
                    </div>
                  </div>
                  <div className="h-[240px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={investSummary.evolution} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="investFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={cc.invest} stopOpacity={0.5} />
                        <stop offset="100%" stopColor={cc.invest} stopOpacity={0.06} />
                      </linearGradient>
                    </defs>
                        <CartesianGrid vertical={false} stroke={cc.grid} />
                        <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: cc.textSecondary, fontSize: 10 }} interval="preserveStartEnd" />
                        <YAxis
                          axisLine={false} tickLine={false} width={60}
                          tick={{ fill: cc.textSecondary, fontSize: 11 }}
                          tickFormatter={(v) => (Math.abs(v) >= 1000 ? `R$ ${Math.round(v / 1000)}k` : `R$ ${Math.round(v)}`)}
                        />
                        <Tooltip {...tooltipStyle} cursor={{ stroke: cc.refLine }} />
                        <Area type="monotone" dataKey="aportado" name="Aportado" stackId="p" stroke={cc.invest} strokeWidth={2} fill="url(#investFill)" fillOpacity={1} />
                        <Area type="monotone" dataKey="rendimentos" name="Rendimentos" stackId="p" stroke="#00a888" strokeWidth={2} fill="#00a888" fillOpacity={0.3} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Maiores ativos */}
                <div className="xl:col-span-3 flex flex-col gap-3">
                  <span className="text-sm font-semibold">Maiores ativos</span>
                  {investSummary.topAssets.map((a: any) => (
                    <div key={a.name} className="flex flex-col gap-1.5">
                      <div className="flex justify-between gap-2 text-[13px]">
                        <span className="min-w-0">
                          <span className="font-medium truncate block">{a.name}</span>
                          <span className="text-[11px] text-text-secondary">{a.category}</span>
                        </span>
                        <span className="font-semibold whitespace-nowrap">{brl(a.value, 0)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                        <div className="h-full rounded-full bg-invest" style={{ width: `${(a.value / maxAsset) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Histórico 12 meses */}
          <div className="card xl:col-span-12 flex flex-col gap-4">
            <div className="flex flex-wrap justify-between items-start gap-4">
              <div>
                <h2 className="font-semibold text-[22px]">Últimos 12 meses</h2>
                <p className="text-xs text-text-secondary mt-1">Só o que foi marcado como pago ou recebido</p>
              </div>
              {histWithData.length > 0 && (
                <div className="flex flex-wrap gap-5 text-right">
                  <div>
                    <div className="tag-mono !text-[10px]">Média entradas</div>
                    <div className="text-sm font-semibold text-accent">{brl(avg('entradas'), 0)}</div>
                  </div>
                  <div>
                    <div className="tag-mono !text-[10px]">Média saídas</div>
                    <div className="text-sm font-semibold">{brl(avg('saidas'), 0)}</div>
                  </div>
                  <div>
                    <div className="tag-mono !text-[10px]">Média sobra</div>
                    <div className={`text-sm font-semibold ${avg('sobra') < 0 ? 'text-danger' : ''}`}>{brl(avg('sobra'), 0)}</div>
                  </div>
                </div>
              )}
            </div>
            <div className="flex gap-4 text-xs text-text-secondary -mt-1">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-accent" />Entradas</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-muted" />Saídas</span>
              <span className="flex items-center gap-1.5"><span className="w-4 h-0.5 bg-foreground" />Sobra (entradas − saídas)</span>
            </div>
            {histWithData.length === 0 ? (
              <p className="text-sm text-text-secondary py-6">Nenhum lançamento pago ou recebido nos últimos 12 meses.</p>
            ) : (
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={historyData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }} barGap={3}>
                    <CartesianGrid vertical={false} stroke={cc.grid} />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: cc.textSecondary, fontSize: 11 }} interval={0} />
                    <YAxis
                      axisLine={false} tickLine={false} width={60}
                      tick={{ fill: cc.textSecondary, fontSize: 11 }}
                      tickFormatter={(v) => (Math.abs(v) >= 1000 ? `R$ ${Math.round(v / 1000)}k` : `R$ ${Math.round(v)}`)}
                    />
                    <ReferenceLine y={0} stroke={cc.refLine} />
                    <Tooltip
                      {...tooltipStyle}
                      labelFormatter={(_: any, p: any) => p?.[0]?.payload?.label || ''}
                      cursor={{ fill: cc.cursor }}
                    />
                    <Bar dataKey="entradas" name="Entradas" radius={[4, 4, 0, 0]} maxBarSize={28}>
                      {historyData.map((h: any, i: number) => (
                        <Cell key={`hin-${i}`} fill={cc.accent} fillOpacity={h.current ? 1 : 0.6} />
                      ))}
                    </Bar>
                    <Bar dataKey="saidas" name="Saídas" radius={[4, 4, 0, 0]} maxBarSize={28}>
                      {historyData.map((h: any, i: number) => (
                        <Cell key={`hout-${i}`} fill={h.current ? cc.mutedStrong : cc.muted} />
                      ))}
                    </Bar>
                    <Line type="monotone" dataKey="sobra" name="Sobra" connectNulls={false} stroke={cc.text} strokeWidth={2} dot={{ r: 3, fill: cc.text, strokeWidth: 0 }} activeDot={{ r: 5 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Gastos por cartão */}
          <div className="card xl:col-span-4 xl:self-stretch flex flex-col gap-4">
            <div className="flex justify-between items-baseline gap-3">
              <h2 className="font-semibold text-[22px]">Gastos por cartão</h2>
              <span className="font-display font-semibold text-lg">{brl(stats.cardSpending)}</span>
            </div>
            <p className="text-xs text-text-secondary -mt-2">Distribuição da fatura atual</p>
            {cardBreakdown.length === 0 ? (
              <p className="text-sm text-text-secondary py-6">Nenhum gasto no cartão neste ciclo.</p>
            ) : (
              <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-5 items-center">
                <div className="h-[150px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={cardBreakdown} innerRadius={48} outerRadius={70} paddingAngle={2} dataKey="value" stroke={cc.surface} strokeWidth={2}>
                        {cardBreakdown.map((c: any) => <Cell key={c.name} fill={cardColor(c.name)} />)}
                      </Pie>
                      <Tooltip {...tooltipStyle} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex flex-col gap-3">
                  {cardBreakdown.map((c: any) => (
                    <div key={c.name} className="flex justify-between gap-2 text-sm">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: cardColor(c.name) }} />
                        <span className="truncate">{c.name}</span>
                      </span>
                      <span className="font-semibold whitespace-nowrap">{brl(c.value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Dívida parcelada */}
          <div className="card xl:col-span-4 xl:self-stretch flex flex-col gap-4">
            <div>
              <h2 className="font-semibold text-[22px]">Dívida parcelada</h2>
              <p className="text-xs text-text-secondary mt-1">Compromisso futuro nos cartões, depois da fatura atual</p>
            </div>
            {totalDebt === 0 ? (
              <p className="text-sm text-text-secondary py-6">Nenhuma parcela futura.</p>
            ) : (
              <>
                {cardDebtData.filter((c: any) => c.value > 0).map((c: any) => (
                  <div key={c.name} className="flex flex-col gap-1.5">
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: cardColor(c.name) }} />
                        <span className="truncate">{c.name}</span>
                      </span>
                      <span className="font-semibold whitespace-nowrap">{brl(c.value)}</span>
                    </div>
                    <div className="h-2 rounded-full bg-white/[0.07] overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${(c.value / maxDebt) * 100}%`, backgroundColor: cardColor(c.name) }} />
                    </div>
                  </div>
                ))}
                <div className="flex justify-between items-baseline pt-3 border-t border-white/[0.08]">
                  <span className="text-sm text-text-secondary">Total parcelado</span>
                  <span className="font-display font-semibold text-xl text-danger">{brl(totalDebt)}</span>
                </div>
              </>
            )}
          </div>

          {/* Orçamentos */}
          <div className="card xl:col-span-4 xl:self-stretch flex flex-col gap-4">
            <div className="flex flex-wrap justify-between items-baseline gap-3">
              <div>
                <h2 className="font-semibold text-[22px]">Orçamentos por categoria</h2>
                <p className="text-xs text-text-secondary mt-1">Acompanhamento dos limites mensais definidos</p>
              </div>
              <Link href="/cadastros" className="text-[13px] font-medium text-accent hover:text-foreground">Definir limites</Link>
            </div>
            {activeBudgets.length === 0 ? (
              <p className="text-sm text-text-secondary py-4">
                Nenhum limite configurado ainda. Defina limites por categoria em <Link href="/cadastros" className="text-accent hover:underline">Cadastros</Link> para ver aqui quanto já foi usado de cada um.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-3 xl:max-h-[420px] xl:overflow-y-auto">
                {activeBudgets.map((b: any) => {
                  const pct = b.limit > 0 ? (b.spent / b.limit) * 100 : 0;
                  const tone = pct > 100 ? 'bg-danger' : pct >= 80 ? 'bg-foreground' : 'bg-accent';
                  return (
                    <div key={b.id} className="border border-white/[0.10] rounded-[14px] p-4 flex flex-col gap-2.5">
                      <div className="flex justify-between items-center text-sm">
                        <span className="font-semibold truncate">{b.name}</span>
                        <span className={`font-semibold ${pct > 100 ? 'text-danger' : ''}`}>{pct.toFixed(0)}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-white/[0.07] overflow-hidden">
                        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                      <div className="flex justify-between text-xs text-text-secondary">
                        <span>{brl(b.spent)}</span>
                        <span>Limite {brl(b.limit)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {/* Saldo nas contas */}
          {accountBalances.length > 0 && (
            <div className="card xl:col-span-12 flex flex-col gap-3">
              <div className="flex flex-wrap justify-between items-baseline gap-3">
                <div>
                  <h2 className="font-semibold text-[22px]">Saldo nas contas</h2>
                  <p className="text-xs text-text-secondary mt-1">O que está parado em cada conta agora, como o banco informou na última busca (fora investimentos e caixinhas)</p>
                </div>
                <span className={`font-display font-semibold text-2xl ${accountsTotal < 0 ? 'text-danger' : ''}`}>{brl(accountsTotal)}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {accountBalances.map(a => (
                  <div key={a.id} className="border border-white/[0.10] rounded-[14px] p-3.5 flex items-center gap-3 min-w-0">
                    <BankLogo name={a.bankName} size={36} />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold truncate">{a.bankName}</div>
                      {a.person && <div className="text-xs text-text-secondary truncate">{a.person}</div>}
                      {a.balance_at && <div className="text-[11px] text-muted truncate" title={`Saldo informado pelo banco ${balanceWhen(a.balance_at)}`}>{balanceWhen(a.balance_at)}</div>}
                    </div>
                    <span className={`font-display font-semibold text-lg whitespace-nowrap ${a.balance < 0 ? 'text-danger' : ''}`}>{brl(a.balance)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Cartões */}
          <div className="card xl:col-span-12 flex flex-col gap-3">
            <h2 className="font-semibold text-[22px]">Cartões</h2>
            {cardsOverview.length === 0 ? (
              <p className="text-sm text-text-secondary py-6">
                Nenhum cartão cadastrado. <Link href="/cadastros" className="text-accent hover:underline">Cadastrar</Link>
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {cardsOverview.map(c => {
                  const used = c.limit > 0 ? Math.min(100, Math.round((((c.isPaid ? 0 : c.bill) + c.future) / c.limit) * 100)) : null;
                  const ddmm = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7);
                  const status = c.isPaid ? 'Paga' : c.bill > 0 ? 'A pagar' : 'Sem gastos';
                  return (
                    <div key={c.id} className="border border-white/[0.10] rounded-[14px] p-3.5 flex flex-col gap-2">
                      <div className="flex justify-between gap-2 text-sm">
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: cardColor(c.name) }} />
                          <span className="font-semibold truncate">{c.name}</span>
                        </span>
                        <span className="font-mono text-[11px] text-text-secondary whitespace-nowrap">
                          FECHA {String(c.closingDay).padStart(2, '0')} · VENCE {String(c.dueDay).padStart(2, '0')}
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline gap-2">
                        <span className="font-display font-semibold text-xl tracking-tight">{brl(c.bill)}</span>
                        <span className={`text-xs ${c.isPaid ? 'text-accent' : 'text-text-secondary'}`}>{status}</span>
                      </div>
                      <span className="text-[11px] text-text-secondary -mt-1.5">
                        {c.dueDate ? `Fatura de ${ddmm(c.dueDate)} · valor do banco` : 'Fatura do mês · estimada'}
                      </span>
                      <div className="flex justify-between items-baseline gap-2 border-t border-white/[0.07] pt-2">
                        <span className="text-xs text-text-secondary">Aberta desde {ddmm(c.openStart)} · vence {ddmm(c.openDue)}</span>
                        <span className="font-semibold text-sm whitespace-nowrap">{brl(c.open)}</span>
                      </div>
                      {used !== null && (
                        <>
                          <div className="h-1.5 rounded-full bg-white/[0.07]">
                            <div className={`h-full rounded-full ${used >= 90 ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${used}%` }} />
                          </div>
                          <span className="text-xs text-text-secondary">{used}% de {brl(c.limit, 0)} do limite</span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

        </section>
      </div>

      {/* Baixa: confirma data e valor antes de lançar */}
      <Modal
        isOpen={!!payConfirm}
        onClose={() => !paySaving && setPayConfirm(null)}
        title={payConfirm?.receive ? 'Confirmar recebimento' : 'Confirmar pagamento'}
      >
        {payConfirm && (() => {
          const due = payConfirm.date as string;
          const [dy, dm, dd] = due.split('-');
          const verb = payConfirm.receive ? 'recebido' : 'pago';
          const field = 'w-full h-11 bg-white/[0.04] border border-white/[0.10] rounded-xl px-4 text-sm text-foreground focus:outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/20 transition-all';
          const chip = (active: boolean) =>
            `h-8 px-3 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${active ? 'bg-accent text-on-accent border-accent' : 'border-white/[0.16] text-text-secondary hover:text-foreground'}`;
          return (
            <form
              className="flex flex-col gap-5"
              onSubmit={e => { e.preventDefault(); submitPayConfirm(); }}
            >
              <div className="rounded-[16px] bg-white/[0.04] px-4 py-3 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold truncate">{payConfirm.name}</div>
                  <div className="text-xs text-text-secondary">{payConfirm.kind} · vencimento {dd}/{dm}/{dy}</div>
                </div>
                <span className={`font-semibold whitespace-nowrap ${payConfirm.receive ? 'text-accent' : ''}`}>{brl(payConfirm.amount)}</span>
              </div>

              <div className="flex flex-col gap-2">
                <label htmlFor="pay-date" className="tag-mono">Data em que foi {verb}</label>
                <input
                  id="pay-date"
                  type="date"
                  value={payDateValue}
                  max={todayStr}
                  onChange={e => setPayDateValue(e.target.value)}
                  className={field}
                  required
                />
                <div className="flex flex-wrap gap-2">
                  {due <= todayStr && (
                    <button type="button" className={chip(payDateValue === due)} onClick={() => setPayDateValue(due)}>
                      No vencimento ({dd}/{dm})
                    </button>
                  )}
                  <button type="button" className={chip(payDateValue === todayStr)} onClick={() => setPayDateValue(todayStr)}>
                    Hoje
                  </button>
                </div>
                {payDateValue > todayStr && <p className="text-xs text-danger">A data não pode ser no futuro.</p>}
              </div>

              <div className="flex flex-col gap-2">
                <label htmlFor="pay-amount" className="tag-mono">Valor {verb}</label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-text-secondary">R$</span>
                  <input
                    id="pay-amount"
                    type="text"
                    inputMode="decimal"
                    value={payAmountValue}
                    onChange={e => setPayAmountValue(e.target.value)}
                    className={`${field} pl-11`}
                    required
                  />
                </div>
                {!(payAmountNumber > 0) && <p className="text-xs text-danger">Informe um valor maior que zero.</p>}
                {payAmountNumber > 0 && Math.abs(payAmountNumber - payConfirm.amount) >= 0.01 && (
                  <p className="text-xs text-text-secondary">
                    Diferente do previsto ({brl(payConfirm.amount)}). Vai ser lançado {brl(payAmountNumber)}.
                  </p>
                )}
              </div>

              <div className="flex gap-3">
                <button type="button" onClick={() => setPayConfirm(null)} disabled={paySaving} className="flex-1 btn-secondary">
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!payFormValid || paySaving}
                  className="flex-1 btn-primary inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {paySaving ? <RefreshCcw className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" strokeWidth={2.4} />}
                  {payConfirm.receive ? 'Recebido' : 'Pago'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>
    </SidebarLayout>
  );
}
