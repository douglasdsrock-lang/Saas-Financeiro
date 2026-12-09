'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import SidebarLayout from '@/components/sidebar-layout';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCcw
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { handleSupabaseError } from '@/lib/utils';
import { format, startOfMonth, endOfMonth, subMonths, addMonths, subDays, isSameMonth } from 'date-fns';
import { getBillCycle, clampedDate } from '@/lib/finance';
import { ptBR } from 'date-fns/locale';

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
    predictedBalance: 0
  });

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
  const [activeBudgets, setActiveBudgets] = useState<any[]>([]);
  const [cardsOverview, setCardsOverview] = useState<any[]>([]);
  const [showAllCategories, setShowAllCategories] = useState(false);

  const fetchDashboardData = React.useCallback(async (isBackground = false) => {
    console.log('fetchDashboardData: Starting...', { isBackground, currentDate: currentDate.toISOString() });
    if (!supabase) {
      console.error('fetchDashboardData: Supabase not initialized');
      setError('Supabase não inicializado. Verifique as configurações.');
      setLoading(false);
      return;
    }
    if (!isBackground) setLoading(true);
    setError(null);
    try {
      console.log('fetchDashboardData: Fetching user...');
      const { data: authData, error: authError } = await supabase.auth.getUser();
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

      console.log('fetchDashboardData: User found:', user.id);
      const start = startOfMonth(currentDate);
      const end = endOfMonth(currentDate);
      const startStr = format(start, 'yyyy-MM-dd');
      const endStr = format(end, 'yyyy-MM-dd');

      const prevMonth = subMonths(currentDate, 1);
      const prevStart = startOfMonth(prevMonth);
      const prevEnd = endOfMonth(prevMonth);
      const prevStartStr = format(prevStart, 'yyyy-MM-dd');
      const prevEndStr = format(prevEnd, 'yyyy-MM-dd');
      
      // Fetch expenses from the previous month to cover credit card cycles
      const extendedStartStr = format(subDays(start, 45), 'yyyy-MM-dd');

      const fetchTable = async (tableName: string, query: any) => {
        console.log(`fetchDashboardData: Fetching table ${tableName}...`);
        const { data, error } = await query;
        if (error) {
          if (error.code === '42P01') {
            console.error(`Table ${tableName} does not exist in Supabase.`);
            return [];
          }
          console.warn(`Error fetching ${tableName}:`, error);
          return [];
        }
        console.log(`fetchDashboardData: Table ${tableName} fetched:`, data?.length || 0);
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
        prevExpenses
      ] = await Promise.all([
        fetchTable('incomes', supabase.from('incomes').select('*').eq('user_id', user.id).gte('date', startStr).lte('date', endStr)),
        fetchTable('paid_expenses', supabase.from('expenses').select('*, categories(name)').eq('user_id', user.id).eq('status', 'paid').gte('date', extendedStartStr)),
        fetchTable('pending_expenses', supabase.from('expenses').select('*, categories(name)').eq('user_id', user.id).eq('status', 'pending')),
        fetchTable('investments', supabase.from('investments').select('*').eq('user_id', user.id)),
        fetchTable('recurring_bills', supabase.from('recurring_bills').select('*, categories(name)').eq('user_id', user.id).eq('active', true)),
        fetchTable('recurring_incomes', supabase.from('recurring_incomes').select('*, categories(name)').eq('user_id', user.id).eq('active', true)),
        fetchTable('credit_cards', supabase.from('credit_cards').select('*').eq('user_id', user.id)),
        fetchTable('banks', supabase.from('banks').select('*, people:person_id(name)').eq('user_id', user.id)),
        fetchTable('installments', supabase.from('installments').select('*').eq('user_id', user.id).eq('status', 'pending')),
        fetchTable('card_purchases_all', supabase.from('card_purchases').select('*').eq('user_id', user.id)),
        fetchTable('categories', supabase.from('categories').select('*').eq('type', 'expense').eq('user_id', user.id)),
        fetchTable('category_budgets', supabase.from('category_budgets').select('*').eq('user_id', user.id)),
        fetchTable('prev_incomes', supabase.from('incomes').select('amount, status').eq('user_id', user.id).gte('date', prevStartStr).lte('date', prevEndStr)),
        fetchTable('prev_expenses', supabase.from('expenses').select('amount, payment_method, credit_card_id').eq('user_id', user.id).eq('status', 'paid').gte('date', prevStartStr).lte('date', prevEndStr))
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
              console.log('Auto-migration: migrating budgets to Supabase...', localBudgets);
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
                console.log('Auto-migration: Success! Clearing localStorage category_budgets.');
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
              console.log('Auto-migration: No valid category budgets found in localStorage, clearing key.');
              localStorage.removeItem('category_budgets');
            }
          } catch (e) {
            console.error('Auto-migration parse error:', e);
          }
        }
      }

      console.log('fetchDashboardData: Promise.all finished', {
        paid: allPaidExpenses.length,
        pending: pendingExpenses.length
      });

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

      console.log('fetchDashboardData: Data fetched, processing...', { 
        incomes: incomes.length, 
        paidExpenses: paidExpenses.length,
        allPaidExpenses: allPaidExpenses.length,
        pendingExpenses: pendingExpenses.length,
        creditCards: creditCards.length 
      });

      // Calculate Card Spending and Bills for the current month
      const cardBills: any[] = [];
      let pendingCardTotal = 0;
      let totalCardSpending = 0;
      let paidCardExpensesInCycle = 0;
      const breakdown: any[] = [];
      const currentBillExpenses: any[] = [];
      const cardsOv: any[] = [];
      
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

        console.log(`DEBUG: Card: ${card.name}, Due: ${dueDay}, Closing: ${closingDay}, Cycle: ${cycleStartStr} to ${cycleEndStr}`);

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
        
        const totalBillAmount = paidTotal + pendingTotal;
        const totalSpentInCycle = totalBillAmount;
        
        const isPaid = isCardBillPaid(card.id);

        cardsOv.push({
          id: card.id,
          name: card.name,
          closingDay,
          dueDay,
          bill: totalBillAmount,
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
      
      const totalInvestedAllTime = investments.reduce((sum: number, i: any) => sum + Number(i.amount), 0);
      const currentMonthInvested = investments
        .filter((i: any) => {
          const dateStr = i.date.split('T')[0];
          return dateStr >= startStr && dateStr <= endStr;
        })
        .reduce((sum: number, i: any) => sum + Number(i.amount), 0);
      const balance = totalIncome - totalPaidExpense - currentMonthInvested;

      // Predicted values:
      // totalPaidExpense includes paid expenses (both card and non-card).
      // pendingCardTotal includes ONLY unpaid card bills for the current cycle.
      // We need: totalPaidExpense + (pendingCardTotal - paidCardExpensesInCycle) + unpaidBillsTotal + pendingNonCardTotal
      
      const unpaidBillsTotal = unpaidRecurringBills.reduce((sum: number, b: any) => sum + Number(b.amount), 0);
      const pendingNonCardTotal = currentPendingNonCard.reduce((sum: number, e: any) => sum + Number(e.amount), 0);
      const unpaidIncomesTotal = unpaidRecurringIncomes.reduce((sum: number, i: any) => sum + Number(i.amount), 0);
      const pendingIncomesTotal = currentPendingIncomes.reduce((sum: number, i: any) => sum + Number(i.amount), 0);

      const predictedIncome = totalIncome + unpaidIncomesTotal + pendingIncomesTotal;
      
      const predictedExpense = totalPaidExpense + (pendingCardTotal - paidCardExpensesInCycle) + unpaidBillsTotal + pendingNonCardTotal;
      const predictedBalance = predictedIncome - predictedExpense - currentMonthInvested;

      console.log('fetchDashboardData: Totals calculated', {
        totalPaidExpense,
        unpaidBillsTotal,
        pendingNonCardTotal,
        pendingCardTotal,
        predictedExpense
      });

      setStats({
        totalIncome,
        totalExpense: totalPaidExpense,
        totalInvested: totalInvestedAllTime,
        currentMonthInvested,
        balance,
        cardSpending: totalCardSpending,
        predictedIncome,
        predictedExpense,
        predictedBalance
      });

      // Process Chart Data (Daily) - Only paid expenses
      const daysInMonth = end.getDate();
      const dailyData = Array.from({ length: daysInMonth }, (_, i) => ({
        day: i + 1,
        entradas: 0,
        saidas: 0
      }));

      paidIncomes.forEach((i: any) => {
        const day = parseInt(i.date.split('T')[0].split('-')[2], 10);
        if (dailyData[day - 1]) dailyData[day - 1].entradas += Number(i.amount);
      });

      cashBasisExpenses.forEach((i: any) => {
        const day = parseInt(i.date.split('T')[0].split('-')[2], 10);
        if (dailyData[day - 1]) dailyData[day - 1].saidas += Number(i.amount);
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
          // Future months: recurring only
          const monthRecurringIncomes = recurringIncomes.reduce((sum: number, inc: any) => sum + Number(inc.amount), 0);
          const monthRecurringBills = recurringBills.reduce((sum: number, bill: any) => sum + Number(bill.amount), 0);
          
          projection.push({
            name: monthName,
            entradas: monthRecurringIncomes,
            saidas: monthRecurringBills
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
          return e.credit_card_id === card.id && expenseDateStr > cardCycleEndStr;
        });

        const futurePending = pendingExpenses.filter((e: any) => {
          const expenseDateStr = e.date.split('T')[0];
          return e.credit_card_id === card.id && expenseDateStr > cardCycleEndStr;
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
        .filter((c: any) => budgets[c.id] !== undefined)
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

      console.log('fetchDashboardData: Success');
    } catch (error: any) {
      console.error('fetchDashboardData: Error', error);
      setError(handleSupabaseError(error, 'Erro ao carregar dados do dashboard.'));
    } finally {
      setLoading(false);
    }
  }, [currentDate]);

  useEffect(() => {
    console.log('Dashboard useEffect: currentDate changed', currentDate);
    fetchDashboardData();
  }, [fetchDashboardData]);

  const handlePayBill = async (bill: any) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { error } = await supabase.from('expenses').insert([{
        description: `Pagamento: ${bill.name}`,
        amount: bill.amount,
        date: `${format(new Date(), 'yyyy-MM-dd')}T12:00:00`,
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
    } catch (error: any) {
      alert(`Erro ao pagar conta: ${error.message}`);
    }
  };

  const handleReceiveIncome = async (income: any) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { error } = await supabase.from('incomes').insert([{
        description: `Recebimento: ${income.name}`,
        amount: income.amount,
        date: `${format(new Date(), 'yyyy-MM-dd')}T12:00:00`,
        category_id: income.category_id,
        person_id: income.person_id,
        bank_id: income.bank_id,
        recurring_income_id: income.id,
        user_id: user.id
      }]);

      if (error) throw error;
      fetchDashboardData(true);
    } catch (error: any) {
      alert(`Erro ao receber receita: ${error.message}`);
    }
  };

  const handleConfirmExpensePayment = async (expenseId: string) => {
    try {
      const { error } = await supabase
        .from('expenses')
        .update({ 
          status: 'paid', 
          date: new Date().toISOString() // Update date to payment date for correct balance impact
        })
        .eq('id', expenseId);

      if (error) throw error;
      fetchDashboardData(true);
    } catch (error: any) {
      alert(`Erro ao confirmar pagamento: ${error.message}`);
    }
  };

  const handleConfirmIncomeReceipt = async (incomeId: string) => {
    try {
      const { error } = await supabase
        .from('incomes')
        .update({ 
          status: 'paid', 
          date: new Date().toISOString() // Update date to receipt date for correct balance impact
        })
        .eq('id', incomeId);

      if (error) throw error;
      fetchDashboardData(true);
    } catch (error: any) {
      alert(`Erro ao confirmar recebimento: ${error.message}`);
    }
  };

  const handlePayCardBill = async (bill: any) => {
    if (bill.amount <= 0) {
      alert('Esta fatura não possui gastos pendentes para pagar.');
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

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
        amount: bill.amount,
        date: `${format(new Date(), 'yyyy-MM-dd')}T12:00:00`,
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
    } catch (error: any) {
      alert(`Erro ao pagar fatura: ${error.message}`);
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
  const monthShort = format(currentDate, 'MMM', { locale: ptBR }).replace('.', '').toUpperCase();
  const todayStr = format(new Date(), 'yyyy-MM-dd');

  const usedPct = stats.predictedIncome > 0
    ? Math.round((stats.predictedExpense / stats.predictedIncome) * 100)
    : 0;
  const investPct = stats.predictedIncome > 0
    ? Math.round((stats.currentMonthInvested / stats.predictedIncome) * 100)
    : 0;

  // Categorias: gasto do mês + orçamento (quando existir) num bloco só
  const budgetByName = new Map(activeBudgets.map((b: any) => [b.name, b]));
  const categoryRows = [
    ...categoryData.map((c: any) => ({ name: c.name, value: c.value, limit: budgetByName.get(c.name)?.limit as number | undefined })),
    ...activeBudgets
      .filter((b: any) => !categoryData.some((c: any) => c.name === b.name))
      .map((b: any) => ({ name: b.name, value: 0, limit: b.limit as number | undefined }))
  ].sort((a, b) => b.value - a.value);
  const maxCategory = Math.max(1, ...categoryRows.map(c => c.value));
  const overBudget = categoryRows.filter(c => c.limit && c.value > c.limit);
  const visibleCategories = showAllCategories ? categoryRows : categoryRows.slice(0, 7);

  // Agenda: tudo que falta pagar ou receber no mês, em ordem de data
  const dateFromDay = (day: number) =>
    format(clampedDate(currentDate.getFullYear(), currentDate.getMonth(), Number(day) || 1), 'yyyy-MM-dd');
  const agenda = [
    ...cardBillReminders.map((b: any) => ({
      key: b.id, date: dateFromDay(b.due_day), name: b.name, kind: 'Fatura', receive: false,
      amount: b.amount, onDone: () => handlePayCardBill(b), doneLabel: 'Pagar fatura'
    })),
    ...pendingExpenses.map((e: any) => ({
      key: e.id, date: e.date.split('T')[0], name: e.description, kind: 'Avulsa', receive: false,
      amount: Number(e.amount), onDone: () => handleConfirmExpensePayment(e.id), doneLabel: 'Confirmar pagamento'
    })),
    ...recurringBillsReminders.map((b: any) => ({
      key: b.id, date: dateFromDay(b.due_day), name: b.name, kind: 'Conta fixa', receive: false,
      amount: Number(b.amount), onDone: () => handlePayBill(b), doneLabel: 'Marcar como pago'
    })),
    ...pendingIncomes.map((i: any) => ({
      key: i.id, date: i.date.split('T')[0], name: i.description, kind: 'Receita', receive: true,
      amount: Number(i.amount), onDone: () => handleConfirmIncomeReceipt(i.id), doneLabel: 'Confirmar recebimento'
    })),
    ...recurringIncomesReminders.map((i: any) => ({
      key: i.id, date: dateFromDay(i.due_day), name: i.name, kind: 'Receita fixa', receive: true,
      amount: Number(i.amount), onDone: () => handleReceiveIncome(i), doneLabel: 'Marcar como recebido'
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const toPay = agenda.filter(a => !a.receive).reduce((s, a) => s + a.amount, 0);

  // Projeção
  const maxProjection = Math.max(1, ...projectionData.flatMap((p: any) => [p.entradas, p.saidas]));

  // Cartões
  const futureInstallments = cardsOverview.reduce((s, c) => s + (c.future || 0), 0);

  const balanceForecast = stats.predictedBalance;
  const headlineValue = brl(Math.abs(balanceForecast), 0);
  const when = isThisMonth ? 'este mês' : `em ${format(currentDate, 'MMMM', { locale: ptBR })}`;

  return (
    <SidebarLayout>
      <div className="flex flex-col gap-6">
        {/* Cabeçalho */}
        <header className="flex flex-wrap items-end justify-between gap-5">
          <div className="flex flex-col gap-3 min-w-0">
            <span className="self-start inline-flex items-center gap-2 font-mono text-xs uppercase text-text-secondary border border-white/[0.16] rounded-full px-3 py-1">
              <span className="w-[7px] h-[7px] bg-accent rounded-[2px]" />
              {monthLabel}
            </span>
            <h1 className="font-display font-semibold text-[34px] sm:text-[44px] leading-[1.04]">
              {balanceForecast >= 0 ? 'Sobram ' : 'Faltam '}
              <span className={balanceForecast >= 0 ? 'text-accent font-extrabold' : 'text-danger font-extrabold'}>{headlineValue}</span>
              {` ${when}.`}
            </h1>
            <p className="text-text-secondary text-[15px]">
              {stats.predictedIncome > 0
                ? `${usedPct}% do que entra já está comprometido.`
                : 'Nenhuma entrada prevista para o mês.'}
              {overBudget.length > 0 && (
                <span className="text-danger">
                  {' '}{overBudget.map(c => c.name).join(', ')} {overBudget.length > 1 ? 'passaram' : 'passou'} do orçamento.
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center bg-panel border border-white/[0.12] rounded-full">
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
            <Link href="/saidas" className="btn-primary !py-0 h-11 inline-flex items-center gap-1.5 text-sm">
              <Plus className="w-4 h-4" /> Novo lançamento
            </Link>
          </div>
        </header>

        {/* Números do mês */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-accent text-on-accent rounded-[18px] p-[22px] flex flex-col gap-3.5">
            <span className="font-mono text-xs">SALDO DO MÊS</span>
            <span className="font-display font-extrabold text-[34px] leading-none tracking-tight">{brl(stats.balance)}</span>
            <div className="h-2 rounded-full bg-on-accent/15">
              <div className="h-full rounded-full bg-on-accent" style={{ width: `${Math.min(100, usedPct)}%` }} />
            </div>
            <span className="text-[13px] font-medium">
              {usedPct}% da renda comprometida · previsto {brl(balanceForecast, 0)}
            </span>
          </div>

          <div className="card !p-[22px] flex flex-col gap-3.5">
            <span className="tag-mono">Entradas</span>
            <span className="font-display font-semibold text-[30px] leading-none tracking-tight">{brl(stats.totalIncome)}</span>
            <span className="text-[13px] text-text-secondary">Previsto: <span className="text-accent">{brl(stats.predictedIncome)}</span></span>
          </div>

          <div className="card !p-[22px] flex flex-col gap-3.5">
            <span className="tag-mono">Saídas</span>
            <span className="font-display font-semibold text-[30px] leading-none tracking-tight">{brl(stats.totalExpense)}</span>
            <span className="text-[13px] text-text-secondary">Previsto: <span className="text-foreground">{brl(stats.predictedExpense)}</span></span>
          </div>

          <div className="card !p-[22px] flex flex-col gap-3.5">
            <span className="tag-mono flex items-center gap-2"><span className="w-2 h-2 rounded-[2px] bg-invest" />Investido</span>
            <span className="font-display font-semibold text-[30px] leading-none tracking-tight text-invest-text">{brl(stats.currentMonthInvested)}</span>
            <div className="h-1.5 rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-invest" style={{ width: `${Math.min(100, investPct)}%` }} />
            </div>
            <span className="text-[13px] text-text-secondary">{investPct}% da renda · total {brl(stats.totalInvested, 0)}</span>
          </div>
        </section>

        {/* Categorias + agenda */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="card lg:col-span-2 flex flex-col gap-[18px]">
            <div className="flex flex-wrap justify-between items-baseline gap-3">
              <h2 className="font-semibold text-[22px]">Gastos por categoria</h2>
              <span className="tag-mono">Gasto / orçamento</span>
            </div>
            {categoryRows.length === 0 ? (
              <p className="text-sm text-text-secondary py-6">Nenhum gasto registrado neste mês.</p>
            ) : (
              visibleCategories.map(c => {
                const over = !!c.limit && c.value > c.limit;
                const width = c.limit ? Math.min(100, (c.value / c.limit) * 100) : (c.value / maxCategory) * 100;
                const color = over ? 'bg-danger' : c.limit ? 'bg-accent' : 'bg-muted';
                return (
                  <div key={c.name} className="flex flex-col gap-2">
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="font-medium truncate">
                        {c.name}
                        {over && (
                          <span className="ml-2 font-mono text-[11px] text-on-accent bg-danger rounded-full px-2 py-0.5">
                            PASSOU {brl(c.value - (c.limit || 0), 0)}
                          </span>
                        )}
                      </span>
                      <span className="text-text-secondary whitespace-nowrap">
                        <span className="text-foreground font-semibold">{brl(c.value, 0)}</span>
                        {' / '}{c.limit ? brl(c.limit, 0) : 'sem orçamento'}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/[0.07] overflow-hidden">
                      <div className={`h-full rounded-full ${color} transition-[width] duration-700`} style={{ width: `${width}%` }} />
                    </div>
                  </div>
                );
              })
            )}
            {categoryRows.length > 7 && (
              <button
                onClick={() => setShowAllCategories(v => !v)}
                className="self-start text-[13px] font-medium text-accent hover:text-foreground cursor-pointer"
              >
                {showAllCategories ? 'Mostrar menos' : `Ver mais ${categoryRows.length - 7} ${categoryRows.length - 7 === 1 ? 'categoria' : 'categorias'}`}
              </button>
            )}
            {activeBudgets.length === 0 && categoryRows.length > 0 && (
              <p className="text-xs text-text-secondary">
                Dica: defina limites em <Link href="/cadastros" className="text-accent hover:underline">Cadastros</Link> para comparar com o orçamento.
              </p>
            )}
          </div>

          <div className="card flex flex-col gap-3">
            <div className="flex justify-between items-baseline gap-3">
              <h2 className="font-semibold text-[22px]">A pagar e receber</h2>
              {toPay > 0 && <span className="text-xs text-text-secondary whitespace-nowrap">{brl(toPay, 0)} a pagar</span>}
            </div>
            {agenda.length === 0 ? (
              <p className="text-sm text-text-secondary py-6">Tudo em dia neste mês.</p>
            ) : (
              <div className="flex flex-col max-h-[460px] overflow-y-auto -mr-2 pr-2">
                {agenda.map(item => {
                  const late = item.date < todayStr;
                  const [, m, d] = item.date.split('-');
                  const itemMonth = format(new Date(Number(item.date.slice(0, 4)), Number(m) - 1, 1), 'MMM', { locale: ptBR }).replace('.', '').toUpperCase();
                  return (
                    <div key={`${item.kind}-${item.key}`} className="flex items-center gap-3 py-3 border-t border-white/[0.08]">
                      <div className="w-11 shrink-0 text-center">
                        <div className={`font-display font-extrabold text-xl leading-none ${late ? 'text-danger' : ''}`}>{d}</div>
                        <div className="font-mono text-[10px] text-text-secondary">{itemMonth || monthShort}</div>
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
                        onClick={item.onDone}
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
            )}
          </div>
        </section>

        {/* Projeção + cartões */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:items-start">
          <div className="card lg:col-span-2 flex flex-col gap-[18px]">
            <div className="flex flex-wrap justify-between items-baseline gap-3">
              <h2 className="font-semibold text-[22px]">Próximos meses</h2>
              <div className="flex gap-4 text-xs text-text-secondary">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-accent" />Entradas</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-muted" />Saídas</span>
              </div>
            </div>
            <div className="flex items-end gap-2 sm:gap-3 h-[180px] border-b border-white/[0.10]">
              {projectionData.map((p: any) => (
                <div
                  key={p.name}
                  className={`flex-1 h-full flex justify-center items-end gap-1 ${p.current ? '' : 'opacity-60'}`}
                  title={`${p.name}: entradas ${brl(p.entradas, 0)} · saídas ${brl(p.saidas, 0)}`}
                >
                  <div className="w-3 sm:w-[22px] rounded-t-md bg-accent" style={{ height: `${(p.entradas / maxProjection) * 170}px` }} />
                  <div className="w-3 sm:w-[22px] rounded-t-md bg-muted" style={{ height: `${(p.saidas / maxProjection) * 170}px` }} />
                </div>
              ))}
            </div>
            <div className="flex gap-2 sm:gap-3 -mt-2">
              {projectionData.map((p: any) => {
                const left = p.entradas - p.saidas;
                return (
                  <div key={p.name} className="flex-1 text-center">
                    <div className={`font-mono text-[11px] ${p.current ? 'text-foreground' : 'text-text-secondary'}`}>
                      {p.name}{p.current ? ' ·' : ''}
                    </div>
                    <div className={`text-xs font-semibold ${left >= 0 ? 'text-accent' : 'text-danger'}`}>{compactBRL(left)}</div>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-text-secondary">
              Mês anterior é o realizado; os meses seguintes usam só receitas e contas fixas cadastradas.
            </p>
          </div>

          <div className="card flex flex-col gap-4">
            <h2 className="font-semibold text-[22px]">Cartões</h2>
            {cardsOverview.length === 0 ? (
              <p className="text-sm text-text-secondary py-6">
                Nenhum cartão cadastrado. <Link href="/cadastros" className="text-accent hover:underline">Cadastrar</Link>
              </p>
            ) : (
              cardsOverview.map(c => {
                const used = c.limit > 0 ? Math.min(100, Math.round(((c.bill + c.future) / c.limit) * 100)) : null;
                const status = c.isPaid ? 'Paga' : c.bill > 0 ? 'A pagar' : 'Sem gastos';
                return (
                  <div key={c.id} className="border border-white/[0.10] rounded-[14px] p-4 flex flex-col gap-2.5">
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="font-semibold truncate">{c.name}</span>
                      <span className="font-mono text-[11px] text-text-secondary whitespace-nowrap">
                        FECHA {String(c.closingDay).padStart(2, '0')} · VENCE {String(c.dueDay).padStart(2, '0')}
                      </span>
                    </div>
                    <div className="flex justify-between items-baseline gap-2">
                      <span className="font-display font-semibold text-2xl tracking-tight">{brl(c.bill)}</span>
                      <span className={`text-xs ${c.isPaid ? 'text-accent' : 'text-text-secondary'}`}>{status}</span>
                    </div>
                    {used !== null && (
                      <>
                        <div className="h-1.5 rounded-full bg-white/[0.07]">
                          <div className={`h-full rounded-full ${used >= 90 ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${used}%` }} />
                        </div>
                        <span className="text-xs text-text-secondary">{used}% de {brl(c.limit, 0)} usados</span>
                      </>
                    )}
                  </div>
                );
              })
            )}
            {futureInstallments > 0 && (
              <div className="flex justify-between gap-3 text-[13px] pt-1">
                <span className="text-text-secondary">Parcelas futuras</span>
                <span className="font-semibold">{brl(futureInstallments)}</span>
              </div>
            )}
          </div>
        </section>
      </div>
    </SidebarLayout>
  );
}
