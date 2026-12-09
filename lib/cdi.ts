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

// Busca a taxa diária do CDI (série 12 do SGS / Banco Central) direto do navegador.
// O Banco Central libera acesso pelo navegador, mas bloqueia servidores em nuvem (ex.: Cloudflare).
// Guarda o resultado por 6 horas no navegador para não consultar a cada visita.
const SGS_URL = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados';
const CDI_CACHE_KEY = 'cdi-cache-v1';
const CDI_CACHE_MS = 6 * 60 * 60 * 1000;

export async function fetchCdiDays(fromIso: string): Promise<CdiDay[]> {
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  // O Banco Central aceita no máximo 10 anos por consulta de série diária
  const minDate = new Date(today);
  minDate.setFullYear(minDate.getFullYear() - 10);
  minDate.setDate(minDate.getDate() + 1);
  const minIso = minDate.toISOString().slice(0, 10);
  const from = fromIso < minIso ? minIso : fromIso > todayIso ? todayIso : fromIso;

  try {
    const cached = JSON.parse(localStorage.getItem(CDI_CACHE_KEY) || 'null');
    if (cached && cached.from <= from && Date.now() - cached.at < CDI_CACHE_MS) return cached.days as CdiDay[];
  } catch { /* cache inválido: busca de novo */ }

  const toBr = (iso: string) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };
  const res = await fetch(`${SGS_URL}?formato=json&dataInicial=${toBr(from)}&dataFinal=${toBr(todayIso)}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Banco Central respondeu ${res.status}`);
  const raw = (await res.json()) as { data: string; valor: string }[];
  const days = raw
    .map(r => { const [d, m, y] = r.data.split('/'); return { date: `${y}-${m}-${d}`, rate: Number(r.valor) }; })
    .filter(r => Number.isFinite(r.rate));
  try { localStorage.setItem(CDI_CACHE_KEY, JSON.stringify({ from, at: Date.now(), days })); } catch { /* sem espaço: segue sem cache */ }
  return days;
}
