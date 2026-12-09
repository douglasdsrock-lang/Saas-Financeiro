import { NextRequest, NextResponse } from 'next/server';

// Taxa diária do CDI (série 12 do SGS / Banco Central), em % ao dia.
// Fica em cache por 6 horas para não consultar o Banco Central a cada visita.
const SGS_URL = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados';

const toBr = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

export async function GET(req: NextRequest) {
  const fromParam = req.nextUrl.searchParams.get('from') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromParam)) {
    return NextResponse.json({ error: 'Parâmetro "from" inválido (use AAAA-MM-DD).' }, { status: 400 });
  }

  // O Banco Central aceita no máximo 10 anos por consulta de série diária
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  const minDate = new Date(today);
  minDate.setFullYear(minDate.getFullYear() - 10);
  minDate.setDate(minDate.getDate() + 1);
  const minIso = minDate.toISOString().slice(0, 10);
  const from = fromParam < minIso ? minIso : fromParam > todayIso ? todayIso : fromParam;

  try {
    const url = `${SGS_URL}?formato=json&dataInicial=${toBr(from)}&dataFinal=${toBr(todayIso)}`;
    const res = await fetch(url, { next: { revalidate: 60 * 60 * 6 }, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Banco Central respondeu ${res.status}`);
    const raw = (await res.json()) as { data: string; valor: string }[];
    const days = raw
      .map(r => {
        const [d, m, y] = r.data.split('/');
        return { date: `${y}-${m}-${d}`, rate: Number(r.valor) };
      })
      .filter(r => Number.isFinite(r.rate));
    return NextResponse.json({ from, to: todayIso, days });
  } catch (e: any) {
    return NextResponse.json({ error: `Não foi possível buscar o CDI: ${e.message}` }, { status: 502 });
  }
}
