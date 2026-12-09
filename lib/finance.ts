import { addDays, addMonths, format, getDaysInMonth } from 'date-fns';

/** Data no dia `day` do mês, limitada ao último dia do mês (ex.: dia 31 em fevereiro → 28/29). */
export function clampedDate(year: number, month: number, day: number): Date {
  const first = new Date(year, month, 1);
  const lastDay = getDaysInMonth(first);
  return new Date(first.getFullYear(), first.getMonth(), Math.min(Math.max(day, 1), lastDay));
}

/**
 * Ciclo da fatura que fecha no mês (year, month — 0-indexed).
 * Vai do dia seguinte ao fechamento anterior até o fechamento deste mês.
 */
export function getBillCycle(year: number, month: number, closingDay: number, dueDay: number) {
  const end = clampedDate(year, month, closingDay);
  const start = addDays(clampedDate(year, month - 1, closingDay), 1);
  const due = clampedDate(year, month, dueDay);
  return {
    start: format(start, 'yyyy-MM-dd'),
    end: format(end, 'yyyy-MM-dd'),
    due: format(due, 'yyyy-MM-dd'),
  };
}

/** Divide um total em `count` parcelas em centavos; a diferença do arredondamento vai na última. */
export function splitIntoInstallments(total: number, count: number): number[] {
  const n = Math.max(1, Math.floor(count));
  const totalCents = Math.round(total * 100);
  const base = Math.floor(totalCents / n);
  const parts = Array.from({ length: n }, () => base);
  parts[n - 1] += totalCents - base * n;
  return parts.map(c => c / 100);
}

/** Data da parcela `index` (0 = primeira), sem estourar o mês (31/01 + 1 mês → 28/02). */
export function installmentDate(baseDate: Date, index: number): string {
  return format(addMonths(baseDate, index), 'yyyy-MM-dd');
}
