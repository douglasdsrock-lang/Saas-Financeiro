// Comparação com o CDI: quanto os mesmos aportes e resgates teriam rendido a 100% do CDI.

export type CdiDay = { date: string; rate: number }; // rate em % ao dia

export type CdiIndex = { dates: string[]; cum: number[] };

export function buildCdiIndex(days: CdiDay[]): CdiIndex {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const dates: string[] = [];
  const cum: number[] = [];
  let acc = 1;
  for (const d of sorted) {
    acc *= 1 + d.rate / 100;
    dates.push(d.date);
    cum.push(acc);
  }
  return { dates, cum };
}

// Fator acumulado até a data (inclusive); 1 antes do primeiro dia da série
function cumAt(index: CdiIndex, date: string): number {
  let lo = 0;
  let hi = index.dates.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (index.dates[mid] <= date) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found < 0 ? 1 : index.cum[found];
}

// Rendimento do CDI entre a data (exclusive) e o fim (inclusive)
export function cdiFactor(index: CdiIndex, from: string, to: string): number {
  if (to <= from) return 1;
  return cumAt(index, to) / cumAt(index, from);
}

type Movement = { type?: string; amount: number | string; date: string };

/**
 * Ganho que o CDI teria dado com as mesmas movimentações, até a data do último lançamento do ativo
 * (a última atualização de saldo), para comparar com o rendimento registrado no mesmo período.
 */
export function cdiGainFor(movements: Movement[], index: CdiIndex): { cdiGain: number; until: string } | null {
  if (!movements.length || !index.dates.length) return null;
  const day = (d: string) => String(d).slice(0, 10);
  const until = movements.reduce((m, t) => (day(t.date) > m ? day(t.date) : m), '');
  let value = 0;
  let net = 0;
  for (const t of movements) {
    const sign = t.type === 'resgate' ? -1 : t.type === 'rendimento' ? 0 : 1;
    if (!sign) continue;
    const amount = sign * Number(t.amount || 0);
    net += amount;
    value += amount * cdiFactor(index, day(t.date), until);
  }
  const cdiGain = value - net;
  return { cdiGain, until };
}

// "% do CDI": rendimento obtido dividido pelo que o CDI teria rendido
export function pctOfCdi(actualGain: number, cdiGain: number): number | null {
  if (!(cdiGain > 0.5)) return null;
  return (actualGain / cdiGain) * 100;
}
