// Função do Supabase que traz as movimentações do Open Finance (Meu Pluggy) para a caixa de revisão do app.
// - Chamada todo dia pelo pg_cron (cabeçalho x-cron-secret): lê todos os usuários e manda um push com quantos lançamentos chegaram.
// - Chamada pelo app com o login (botão "Buscar agora"): lê só esse usuário, sem push.
// O que você já confirmou antes (mesma descrição) é lançado sozinho e pode ser desfeito na tela; o resto entra em bank_transactions como 'new' (para revisar)
// ou 'auto' (escondida, com o motivo: pagamento de fatura, transferência entre contas de vocês, já lançado...).
// As chaves da Pluggy ficam em private.pluggy_accounts e só esta função (service_role) consegue lê-las.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const API = 'https://api.pluggy.ai';
const CARD = ['Cartão de Crédito', 'Cartão de crédito'];

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// ---------- Pluggy ----------
async function pluggyKey(clientId: string, clientSecret: string) {
  const r = await fetch(`${API}/auth`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, clientSecret }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.apiKey) throw new Error(r.status === 401 || r.status === 403 ? 'A Pluggy recusou o Client ID / Client Secret (o segredo vence em 180 dias).' : `Pluggy indisponível (${r.status}).`);
  return j.apiKey as string;
}
async function get(key: string, path: string) {
  const r = await fetch(`${API}${path}`, { headers: { 'X-API-KEY': key } });
  return { status: r.status, ok: r.ok, body: await r.json().catch(() => ({})) as any };
}
async function transactions(key: string, accountId: string, from: string) {
  const out: any[] = [];
  let url = `/v2/transactions?accountId=${accountId}&dateFrom=${from}`;
  for (let i = 0; i < 30 && url; i++) {
    const r = await get(key, url);
    if (!r.ok) {
      if (i > 0) throw new Error(`Erro ao ler movimentações (${r.status}).`);
      // versão antiga, paginada
      for (let page = 1; page <= 30; page++) {
        const o = await get(key, `/transactions?accountId=${accountId}&from=${from}&pageSize=500&page=${page}`);
        if (!o.ok) throw new Error(`Erro ao ler movimentações (${o.status}).`);
        out.push(...(o.body.results ?? []));
        if (page >= (o.body.totalPages ?? 1)) break;
      }
      return out;
    }
    out.push(...(r.body.results ?? []));
    const next = r.body.next;
    url = next ? (String(next).startsWith('http') ? String(next).replace(API, '') : `/v2/transactions?accountId=${accountId}&dateFrom=${from}&cursor=${encodeURIComponent(next)}`) : '';
  }
  return out;
}

// ---------- texto ----------
const plain = (s: string) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const letters = (s: string) => plain(s).replace(/[^a-z]/g, '');
const title = (s: string) => s.toLowerCase().replace(/(^|[\s\-/(])([a-zà-ú])/g, (_m, a, b) => a + b.toUpperCase());
const tidy = (s: string) => (s || '').replace(/\s+/g, ' ').trim();
const noDoc = (s: string) => tidy((s || '').replace(/^[\d.\-/\s]+/, '').replace(/[\s\-–]*[•*\d.\-/]{6,}\s*$/, ''));
const STOP = new Set(['pix', 'enviado', 'recebido', 'compra', 'debito', 'credito', 'pagamento', 'efetuado', 'de', 'do', 'da', 'dos', 'das', 'e', 'no', 'na', 'em', 'sao', 'paulo', 'bra', 'br', 'ltda', 'sa', 'me', 'eireli', 'parcela', 'transferencia', 'pag', 'pg', 'com']);
export function keyOf(desc: string) {
  const words = plain(desc).replace(/\(\d+\/\d+\)/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !STOP.has(w));
  return { two: words.slice(0, 2).join(' '), one: words[0] ?? '' };
}
// Quem é a movimentação: o nome da outra parte quando o banco informa; senão, o texto do banco
const whoKey = (r: { counterpart?: string | null; raw_description?: string | null; description?: string | null }) =>
  keyOf(r.counterpart || r.raw_description || r.description || '').two;
// O nome de uma conta/receita fixa aparece no texto do banco? ("Anelise pedras" ~ "Pix Anelize Pedras Ltda")
const nameMatch = (name: string, text: string) => {
  const t = letters(text);
  return plain(name).split(/[^a-z]+/).filter(w => w.length >= 4).some(w => t.includes(w) || t.includes(w.slice(0, 5)));
};
const BANKS: [string, RegExp][] = [
  ['inter', /\binter\b/], ['nubank', /nubank|nu pagamentos|nu financeira|\bnu\b/], ['itau', /itau/], ['santander', /santander/],
  ['bradesco', /bradesco/], ['caixa', /caixa/], ['bb', /banco do brasil|\bbb\b/], ['c6', /\bc6\b/], ['picpay', /picpay/],
  ['mercadopago', /mercado ?pago/], ['sicoob', /sicoob/], ['sicredi', /sicredi/], ['btg', /\bbtg\b/], ['neon', /\bneon\b/], ['pagbank', /pagbank|pagseguro/],
];
const bankKey = (s?: string | null) => { const p = plain(s || ''); return BANKS.find(([, re]) => re.test(p))?.[0] ?? null; };

// ---------- datas ----------
const brDate = (iso: string) => new Date(Date.parse(iso) - 3 * 3600e3).toISOString().slice(0, 10);
const addMonths = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(dd, last))).toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

// Nome legível da movimentação
function describe(t: any, kind: string, counterpart: string | null) {
  const raw = tidy(t.description || '');
  if (kind === 'CREDIT') {
    // Descritor de cartão: 22 letras de nome + cidade + país (BRA)
    const name = (t.description || '').length >= 30 && /\s[A-Z]{3}$/.test(t.description) ? tidy(t.description.slice(0, 22)) : raw;
    return title(name);
  }
  const method = t.paymentData?.paymentMethod || t.operationType;
  if (counterpart && (method === 'PIX' || /pix/i.test(raw))) return `Pix ${title(counterpart)}`;
  if (counterpart && raw.includes('|')) return `Transferência ${title(counterpart)}`;
  const cleaned = raw.replace(/^(pagamento efetuado|compra no d[eé]bito|compra no cr[eé]dito|pagamento de conv[eê]nio|pagamento)\s*-\s*/i, '');
  return cleaned === cleaned.toUpperCase() ? title(cleaned) : cleaned;
}

type Row = Record<string, any>;

async function syncUser(userId: string, sources: any[]) {
  // O que o app já tem (para não duplicar e para sugerir categoria)
  const since = addDays(new Date().toISOString().slice(0, 10), -400);
  const [exp, inc, links, cards, banks, cats, done, linked, rbills, rincs, inv, invl] = await Promise.all([
    admin.from('expenses').select('id, description, amount, date, status, payment_method, credit_card_id, category_id, person_id, recurring_bill_id').eq('user_id', userId).gte('date', since),
    admin.from('incomes').select('id, description, amount, date, status, category_id, person_id, recurring_income_id').eq('user_id', userId).gte('date', since),
    admin.from('bank_links').select('*').eq('user_id', userId),
    admin.from('credit_cards').select('id, name, bank, bank_id, holder_id').eq('user_id', userId),
    admin.from('banks').select('id, name, person_id').eq('user_id', userId),
    admin.from('categories').select('id, name, type').eq('user_id', userId),
    admin.from('bank_transactions').select('raw_description, description, counterpart, direction, category_id, person_id, recurring_bill_id, recurring_income_id').eq('user_id', userId).eq('state', 'done').not('category_id', 'is', null),
    admin.from('bank_transactions').select('expense_id, income_id, group_key, installments_total, date, state, recurring_bill_id, recurring_income_id').eq('user_id', userId),
    admin.from('recurring_bills').select('id, name, amount, due_day, payment_method, category_id, responsible_id').eq('user_id', userId).eq('active', true),
    admin.from('recurring_incomes').select('id, name, amount, due_day, category_id, person_id').eq('user_id', userId).eq('active', true),
    admin.from('investments').select('id, asset_name, type, amount, date, category_id, bank_id, person_id, pluggy_ref, created_at').eq('user_id', userId),
    admin.from('investment_links').select('*').eq('user_id', userId),
  ]);
  // Quem você já marcou como "transferência entre vocês" (ex.: Pix para a esposa) também conta como dono
  const { data: mates } = await admin.from('bank_transactions').select('counterpart').eq('user_id', userId)
    .eq('reason', 'Transferência entre contas de vocês').not('counterpart', 'is', null);
  const expenses = exp.data ?? [], incomes = inc.data ?? [];
  const appInv: Row[] = inv.data ?? [];
  const invLinks: Row[] = invl.data ?? [];
  const pendingInv: { link: Row; t: any }[] = []; // compras/resgates dos títulos, para virar aporte/resgate
  const baselined = new Set<string>();             // títulos ligados a um investimento do app nesta rodada
  const usedExp = new Set((linked.data ?? []).map(r => r.expense_id).filter(Boolean));
  const usedInc = new Set((linked.data ?? []).map(r => r.income_id).filter(Boolean));
  // Chave da compra parcelada sem o valor: a 1ª parcela costuma vir com 1 centavo a mais (60,47 e depois 60,46).
  // Chaves antigas tinham o valor no 3º pedaço; troca por "<parcelas>x" para continuar reconhecendo.
  const groupKey = (k: string | null, total: number | null) => { if (!k) return null; const p = k.split('|'); return p.length === 4 && !p[2].endsWith('x') ? `${p[0]}|${p[1]}|${total ?? ''}x|${p[3]}` : k; };
  const knownGroups = new Set((linked.data ?? []).map(r => groupKey(r.group_key, r.installments_total)).filter(Boolean));
  const allLinks: Row[] = links.data ?? [];
  const usedCards = new Set<string>(allLinks.map(l => l.credit_card_id).filter(Boolean));
  const owners = new Set<string>([...allLinks.map(l => letters(l.owner || '')), ...(mates ?? []).map(m => letters(m.counterpart || ''))].filter(s => s.length > 5));
  const freela = (cats.data ?? []).find(c => c.type === 'income' && /freela/i.test(c.name))?.id ?? null;

  // Contas e receitas fixas: quais já foram pagas/recebidas em cada mês
  const bills = (rbills.data ?? []).filter(b => !CARD.includes(b.payment_method));
  const recIncomes = rincs.data ?? [];
  const settled = new Set<string>(); // `${id}|AAAA-MM`
  for (const e of expenses) if (e.recurring_bill_id) settled.add(`${e.recurring_bill_id}|${String(e.date).slice(0, 7)}`);
  for (const i of incomes) if (i.recurring_income_id) settled.add(`${i.recurring_income_id}|${String(i.date).slice(0, 7)}`);
  for (const r of linked.data ?? []) {
    if (r.state !== 'new' && r.state !== 'done') continue;
    if (r.recurring_bill_id) settled.add(`${r.recurring_bill_id}|${String(r.date).slice(0, 7)}`);
    if (r.recurring_income_id) settled.add(`${r.recurring_income_id}|${String(r.date).slice(0, 7)}`);
  }
  // O que você já ligou a uma conta/receita fixa antes ("Inetvip" → Internet)
  const learnedRec = new Map<string, string>();
  for (const d of done.data ?? []) {
    const id = d.recurring_bill_id || d.recurring_income_id;
    if (id) { const k = whoKey(d); if (k) learnedRec.set(`${d.direction}:${k}`, id); }
  }
  const pickRecurring = (r: Row) => {
    const month = r.date.slice(0, 7);
    const text = `${r.raw_description} ${r.description} ${r.counterpart ?? ''}`;
    const learned = learnedRec.get(`${r.direction}:${whoKey(r)}`);
    if (r.direction === 'out') {
      const open = bills.filter(b => !settled.has(`${b.id}|${month}`));
      const byLearn = open.find(b => b.id === learned);
      if (byLearn) return byLearn;
      const byName = open.filter(b => nameMatch(b.name, text) && Math.abs(Number(b.amount) - r.amount) <= Math.max(5, Number(b.amount) * 0.3));
      if (byName.length === 1) return byName[0];
      const day = Number(r.date.slice(8, 10));
      const near = open.filter(b => Math.abs(Number(b.amount) - r.amount) <= Number(b.amount) * 0.1 && Math.abs((Number(b.due_day) || day) - day) <= 7);
      return near.length === 1 ? near[0] : null;
    }
    const open = recIncomes.filter(i => !settled.has(`${i.id}|${month}`));
    const byLearn = open.find(i => i.id === learned);
    if (byLearn) return byLearn;
    const same = open.filter(i => Math.abs(Number(i.amount) - r.amount) <= Math.max(1, Number(i.amount) * 0.02));
    const named = same.filter(i => nameMatch(i.name, text));
    if (named.length === 1) return named[0];
    const anyNamed = open.filter(i => nameMatch(i.name, text) && Math.abs(Number(i.amount) - r.amount) <= Number(i.amount) * 0.3);
    if (anyNamed.length === 1) return anyNamed[0];
    return same.length === 1 ? same[0] : null;
  };

  // Histórico de categorias: o que você já escolheu para descrições parecidas
  const learn = new Map<string, Map<string, number>>();
  const teach = (desc: string, dir: string, cat: string | null, person: string | null, weight = 1) => {
    if (!cat) return;
    const k = keyOf(desc);
    for (const key of [k.two && `2:${dir}:${k.two}`, k.one && `1:${dir}:${k.one}`]) {
      if (!key) continue;
      const m = learn.get(key) ?? new Map();
      const id = `${cat}|${person ?? ''}`;
      m.set(id, (m.get(id) ?? 0) + weight);
      learn.set(key, m);
    }
  };
  for (const e of expenses) teach(e.description, 'out', e.category_id, e.person_id);
  for (const i of incomes) teach(i.description, 'in', i.category_id, i.person_id);
  for (const d of done.data ?? []) { teach(d.raw_description || d.description, d.direction, d.category_id, d.person_id, 3); teach(d.description, d.direction, d.category_id, d.person_id, 3); }
  // Certeza: a mesma descrição (2 palavras) já foi confirmada por você, sempre (ou quase) com a mesma categoria
  const sure = new Map<string, Map<string, number>>();
  for (const d of done.data ?? []) {
    const k = whoKey(d);
    if (!k) continue;
    const key = `${d.direction}:${k}`;
    const m = sure.get(key) ?? new Map();
    const id = `${d.category_id}|${d.person_id ?? ''}`;
    m.set(id, (m.get(id) ?? 0) + 1);
    sure.set(key, m);
  }
  const certain = (r: Row) => {
    const m = sure.get(`${r.direction}:${whoKey(r)}`);
    if (!m) return null;
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const [best, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    if (n / total < 0.75) return null;
    const [category_id, person_id] = best.split('|');
    return { category_id, person_id: person_id || null };
  };
  const suggest = (desc: string, raw: string, dir: string) => {
    for (const text of [raw, desc]) {
      const k = keyOf(text);
      for (const key of [k.two && `2:${dir}:${k.two}`, k.one && k.one.length > 3 && `1:${dir}:${k.one}`]) {
        const m = key && learn.get(key);
        if (m && m.size) {
          const [best] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
          const [cat, person] = best.split('|');
          return { category_id: cat, person_id: person || null };
        }
      }
    }
    return null;
  };

  let inserted = 0, fresh = 0, autoCount = 0;
  const errors: string[] = [];

  for (const src of sources) {
    try {
      const key = await pluggyKey(src.client_id, src.client_secret);
      const from = src.last_sync_at
        ? [src.sync_from, addDays(String(src.last_sync_at).slice(0, 10), -40)].sort().pop()!
        : src.sync_from;

      for (const itemId of src.item_ids ?? []) {
        const item = await get(key, `/items/${itemId}`);
        if (!item.ok) throw new Error(`Banco conectado ${itemId.slice(0, 8)}… não encontrado na Pluggy (${item.status}).`);
        if (item.body.status === 'LOGIN_ERROR' || item.body.executionStatus === 'USER_AUTHORIZATION_EXPIRED') {
          throw new Error('A autorização do Meu Pluggy venceu: conecte de novo no painel da Pluggy (Demo → Connect Account → MeuPluggy).');
        }
        const accs = (await get(key, `/accounts?itemId=${itemId}`)).body.results ?? [];
        const siblingBank = accs.find((a: any) => a.type === 'BANK');

        for (const acc of accs) {
          // Liga a conta do banco a um banco/cartão do app (tenta adivinhar pelo nome; dá para trocar na tela)
          let link = allLinks.find(l => l.pluggy_account_id === acc.id);
          if (!link) {
            const person = src.person_id ?? null;
            const bk = bankKey(acc.name) ?? bankKey(acc.marketingName) ?? bankKey(siblingBank?.name);
            const bankRow = (banks.data ?? []).find(b => bankKey(b.name) === bk && (!person || b.person_id === person));
            let cardRow = null;
            if (acc.type === 'CREDIT') {
              const mine = (cards.data ?? []).filter(c => !person || c.holder_id === person);
              cardRow = mine.filter(c => !usedCards.has(c.id)).find(c => (bankRow && c.bank_id === bankRow.id) || bankKey(c.name) === bk || bankKey(c.bank) === bk) ?? null;
              if (cardRow) usedCards.add(cardRow.id);
            }
            const ins = await admin.from('bank_links').insert({
              user_id: userId, source_id: src.id, pluggy_account_id: acc.id, kind: acc.type === 'CREDIT' ? 'CREDIT' : 'BANK',
              name: tidy(acc.marketingName || acc.name || 'Conta'), number: acc.number ?? null, owner: acc.owner ?? null,
              bank_id: acc.type === 'CREDIT' ? (cardRow?.bank_id ?? bankRow?.id ?? null) : (bankRow?.id ?? null),
              credit_card_id: cardRow?.id ?? null, person_id: person,
            }).select().single();
            if (ins.error) throw ins.error;
            link = ins.data;
            allLinks.push(link);
            if (acc.owner && letters(acc.owner).length > 5) owners.add(letters(acc.owner));
          }
          if (link.ignored) continue;
          // Saldo da conta como o banco informa, com a hora em que o banco atualizou (o Início mostra)
          if (acc.balance != null) {
            const at = item.body.lastUpdatedAt ? new Date(item.body.lastUpdatedAt).toISOString() : new Date().toISOString();
            await admin.from('bank_links').update({ balance: Number(acc.balance) || 0, balance_at: at }).eq('id', link.id);
          }

          // Faturas fechadas do cartão, como o banco informa (a conferência diária compara com o app)
          if (acc.type === 'CREDIT') {
            try {
              const bl = await get(key, `/bills?accountId=${acc.id}&pageSize=12`);
              const rows = (bl.ok ? bl.body.results ?? [] : [])
                .filter((b: any) => b.id && b.dueDate && b.totalAmount != null)
                .map((b: any) => ({
                  user_id: userId, link_id: link.id, credit_card_id: link.credit_card_id ?? null, pluggy_id: String(b.id),
                  due_date: String(b.dueDate).slice(0, 10), total: Math.abs(Number(b.totalAmount) || 0), updated_at: new Date().toISOString(),
                }));
              if (rows.length) {
                const { error: be } = await admin.from('card_bills').upsert(rows, { onConflict: 'pluggy_id' });
                if (be) console.error('bills', be.message);
              }
            } catch (e) { console.error('bills', (e as Error).message); }
          }

          const list = await transactions(key, acc.id, from);
          if (!list.length) continue;
          const ids = list.map((t: any) => t.id);
          const existing = new Map<string, Row>();
          for (let i = 0; i < ids.length; i += 200) {
            const { data } = await admin.from('bank_transactions').select('id, pluggy_id, state, pending').in('pluggy_id', ids.slice(i, i + 200));
            for (const r of data ?? []) existing.set(r.pluggy_id, r);
          }

          const rows: Row[] = [];
          for (const t of list) {
            const old = existing.get(t.id);
            const pending = t.status === 'PENDING';
            if (old) {
              if (old.pending !== pending) await admin.from('bank_transactions').update({ pending }).eq('id', old.id);
              continue;
            }
            const isCard = link.kind === 'CREDIT';
            const value = Number(t.amount) || 0;
            const direction = isCard ? (value >= 0 ? 'out' : 'in') : (t.type === 'DEBIT' || value < 0 ? 'out' : 'in');
            const pd = t.paymentData ?? {};
            let counterpartRaw = direction === 'out' ? pd.receiver?.name : pd.payer?.name;
            if (!counterpartRaw && String(t.description || '').includes('|')) counterpartRaw = String(t.description).split('|').slice(1).join(' ');
            // Inter: "Pix enviado - NOME" / "Pix recebido - NOME"; Santander: "PIX RECEBIDO NOME" (sem traço)
            if (!counterpartRaw) { const m = String(t.description || '').match(/^pix (?:enviado|recebido)\s*-?\s*(.+)$/i); if (m) counterpartRaw = m[1]; }
            const counterpart = counterpartRaw ? noDoc(counterpartRaw) : null;
            const cc = t.creditCardMetadata ?? {};
            const total = Number(cc.totalInstallments) || null;
            const number = Number(cc.installmentNumber) || null;
            const purchase = cc.purchaseDate ? brDate(cc.purchaseDate) : null;
            const description = describe(t, link.kind, counterpart);
            const amount = Math.abs(value);
            rows.push({
              id: crypto.randomUUID(), user_id: userId, link_id: link.id, pluggy_id: t.id, date: brDate(t.date), description, raw_description: tidy(t.description || ''),
              amount, direction, method: pd.paymentMethod || t.operationType || (isCard ? 'CARTAO' : null),
              counterpart: counterpart ? title(counterpart) : null,
              installment_number: total && total > 1 ? number : null, installments_total: total && total > 1 ? total : null,
              purchase_date: purchase,
              group_key: total && total > 1 ? `${link.id}|${purchase ?? ''}|${total}x|${letters(description)}` : null,
              state: 'new', reason: null, pending, person_id: link.person_id ?? src.person_id ?? null,
            });
          }
          if (!rows.length) continue;

          // ---- separa o que não é gasto/receita de verdade ----
          for (const r of rows) {
            const text = plain(`${r.raw_description} ${r.description}`);
            const cp = letters(r.counterpart || '');
            if (link.kind === 'CREDIT' && r.direction === 'in') { r.state = 'auto'; r.reason = /pagamento|pgto/.test(text) ? 'Pagamento da fatura' : 'Crédito ou estorno no cartão'; continue; }
            if (r.direction === 'out' && /pagamento.{0,12}fatura|fatura.{0,20}cart|pagto fatura|pag fatura|pagamento.{0,4}cartao.{0,4}credito/.test(text)) { r.state = 'auto'; r.reason = 'Pagamento de fatura do cartão'; continue; }
            // Em boleto/convênio o banco às vezes põe você mesmo como recebedor: não é transferência
            if (cp.length > 5 && !/convenio|boleto/.test(text) && [...owners].some(o => o === cp || o.includes(cp) || cp.includes(o))) { r.state = 'auto'; r.reason = 'Transferência entre contas de vocês'; continue; }
            if (/mesma titularidade|entre contas|transferencia interna/.test(text)) { r.state = 'auto'; r.reason = 'Transferência entre contas de vocês'; continue; }
            if (/aplicacao|resgat|saldo separado|\brdb\b|\bcdb\b|caixinha|porquinho|guardad|poupanca|invest/.test(text)) { r.state = 'auto'; r.reason = 'Aplicação ou resgate de investimento'; continue; }
          }
          // Estorno: valor que saiu e voltou
          for (const r of rows.filter(x => x.direction === 'in' && /estorno|devolu|cancelad/.test(plain(x.raw_description)))) {
            const pair = rows.find(x => x !== r && x.direction === 'out' && x.state === 'new' && Math.abs(x.amount - r.amount) < 0.01 && daysBetween(x.date, r.date) <= 7);
            r.state = 'auto'; r.reason = 'Estorno (o valor voltou)';
            if (pair) { pair.state = 'auto'; pair.reason = 'Estorno (o valor voltou)'; }
          }
          // Compra parcelada: só uma linha por compra (a menor parcela que apareceu)
          const groups = new Map<string, Row[]>();
          for (const r of rows) if (r.group_key && r.state === 'new') groups.set(r.group_key, [...(groups.get(r.group_key) ?? []), r]);
          for (const [g, list] of groups) {
            list.sort((a, b) => (a.installment_number ?? 0) - (b.installment_number ?? 0));
            // Duas compras iguais no mesmo dia repetem o número da parcela: a segunda continua aparecendo
            const seen = new Set<number | null>();
            list.forEach((r, i) => {
              const again = seen.has(r.installment_number); seen.add(r.installment_number);
              if (again) return;
              if (i > 0 || knownGroups.has(g)) { r.state = 'auto'; r.reason = 'Outra parcela da mesma compra'; }
            });
            knownGroups.add(g);
          }
          // Já lançado no app?
          // Lançamento pendente com valor quase igual (previsto: 13º, férias, vale...) também conta: até R$ 2 ou 1% de diferença.
          // Fora do cartão, o pendente achado vira pago/recebido com o valor e a data do banco.
          const isCard = link.kind === 'CREDIT';
          const settle: { table: 'expenses' | 'incomes'; id: string; r: Row }[] = [];
          for (const r of rows) {
            if (r.state !== 'new') continue;
            const gap = (e: Row) => Math.abs(Number(e.amount) - r.amount);
            const close = (e: Row) => e.status === 'pending' && !isCard && gap(e) <= Math.max(2, Number(e.amount) * 0.01);
            const pick = (list: Row[], dist: (e: Row) => number) =>
              list.filter(e => gap(e) < 0.01).sort((a, b) => dist(a) - dist(b))[0]
              ?? list.filter(close).sort((a, b) => gap(a) - gap(b) || dist(a) - dist(b))[0];
            if (r.direction === 'out') {
              const expected = r.installment_number && r.purchase_date ? addMonths(r.purchase_date, r.installment_number - 1) : r.date;
              const dist = (e: Row) => Math.min(daysBetween(String(e.date).slice(0, 10), expected), daysBetween(String(e.date).slice(0, 10), r.date));
              const hit = pick(expenses.filter(e => !usedExp.has(e.id)
                && (isCard ? CARD.includes(e.payment_method) && (!link.credit_card_id || e.credit_card_id === link.credit_card_id)
                           : !CARD.includes(e.payment_method))
                && dist(e) <= (isCard ? 7 : 10)), dist);
              if (hit) {
                r.state = 'auto'; r.reason = 'Já estava lançado'; r.expense_id = hit.id; usedExp.add(hit.id);
                if (hit.status === 'pending' && !isCard) settle.push({ table: 'expenses', id: hit.id, r });
              }
            } else {
              // receitas costumam ser lançadas dias depois de cair: janela de 20 dias, a mais próxima
              const dist = (i: Row) => daysBetween(String(i.date).slice(0, 10), r.date);
              const hit = pick(incomes.filter(i => !usedInc.has(i.id) && dist(i) <= 20), dist);
              if (hit) {
                r.state = 'auto'; r.reason = 'Já estava lançado'; r.income_id = hit.id; usedInc.add(hit.id);
                if (hit.status === 'pending') settle.push({ table: 'incomes', id: hit.id, r });
              }
            }
          }
          // Se a compra foi achada como já lançada, as outras parcelas também
          for (const r of rows) if (r.group_key && r.reason === 'Já estava lançado') rows.filter(x => x.group_key === r.group_key).forEach(x => { if (x.state === 'new') { x.state = 'auto'; x.reason = 'Outra parcela da mesma compra'; } });

          // Sugestão de categoria (pelo que você já lançou)
          for (const r of rows) {
            if (r.state !== 'new') continue;
            const s = suggest(r.description, r.raw_description, r.direction);
            if (s) { r.category_id = s.category_id; if (s.person_id) r.person_id = s.person_id; }
            else if (r.direction === 'in' && freela) r.category_id = freela;
            if (link.kind === 'CREDIT') continue;
            const rec = pickRecurring(r);
            if (rec) {
              settled.add(`${rec.id}|${r.date.slice(0, 7)}`);
              if (r.direction === 'out') { r.recurring_bill_id = rec.id; r.person_id = rec.responsible_id ?? r.person_id; }
              else { r.recurring_income_id = rec.id; r.person_id = rec.person_id ?? r.person_id; }
              if (rec.category_id) r.category_id = rec.category_id;
            }
          }

          // A pessoa é sempre o dono da conta (conta da Ale → Ale); o histórico só sugere a categoria.
          const guessed = new Map<string, string | null>();
          if (link.person_id) for (const r of rows) if (r.state === 'new') { guessed.set(r.id, r.person_id ?? null); r.person_id = link.person_id; }

          // Lança sozinho o que é certeza: conta/receita fixa que você já ligou a esta descrição,
          // ou descrição que você já confirmou com a mesma categoria. Dá para desfazer na tela Revisar.
          const autoRows: Row[] = [];
          for (const r of rows) {
            if (r.state !== 'new' || r.pending) continue;
            if (link.kind === 'CREDIT' && !link.credit_card_id) continue;
            const learnedId = learnedRec.get(`${r.direction}:${whoKey(r)}`);
            const recOk = (r.recurring_bill_id || r.recurring_income_id) === learnedId && !!learnedId;
            const c = certain(r);
            // Só lança sozinho quando o histórico é do mesmo dono da conta: o que você confirmou na sua conta
            // não vale como certeza na conta da Ale (e vice-versa); esses ficam para conferir.
            const holderOk = (p: string | null | undefined) => !link.person_id || !p || p === link.person_id;
            if (recOk && holderOk(guessed.has(r.id) ? guessed.get(r.id) : r.person_id)) autoRows.push(r);
            else if (c && !r.recurring_bill_id && !r.recurring_income_id && holderOk(c.person_id)) { r.category_id = c.category_id; if (c.person_id) r.person_id = c.person_id; autoRows.push(r); }
          }

          const { error } = await admin.from('bank_transactions').upsert(rows, { onConflict: 'pluggy_id', ignoreDuplicates: true });
          if (error) throw error;
          inserted += rows.length;
          // Pendente que o banco confirmou: fica pago/recebido com o valor e a data de verdade
          for (const s of settle) {
            const patch: Row = { status: 'paid', amount: s.r.amount, date: `${s.r.date}T12:00:00`, bank_id: link.bank_id ?? null };
            if (s.table === 'incomes') patch.received = true;
            const { error: se } = await admin.from(s.table).update(patch).eq('id', s.id).eq('status', 'pending');
            if (se) console.error('settle', s.id, se.message);
          }
          // Pagamento que o cartão recebeu: lança "Pagamento Fatura <cartão>", igual ao botão Pagar fatura,
          // para a fatura aparecer paga no app. A saída na conta continua escondida (não conta duas vezes).
          // O banco manda esse crédito como pendente até a fatura aberta fechar, e a movimentação só passa aqui uma vez:
          // por isso o pendente também vale.
          if (isCard && link.credit_card_id) {
            const card = (cards.data ?? []).find((c: Row) => c.id === link.credit_card_id);
            const other = (cats.data ?? []).filter((c: Row) => c.type === 'expense');
            const categoryId = other.find((c: Row) => plain(c.name).includes('outros'))?.id ?? other.find((c: Row) => plain(c.name).includes('cartao'))?.id ?? other[0]?.id ?? null;
            for (const r of rows) {
              if (r.direction !== 'in' || r.reason !== 'Pagamento da fatura' || !card) continue;
              const already = expenses.some(e => e.credit_card_id === card.id && !CARD.includes(e.payment_method)
                && Math.abs(Number(e.amount) - r.amount) < 0.01 && daysBetween(String(e.date).slice(0, 10), r.date) <= 10);
              if (already) continue;
              const payload = {
                user_id: userId, description: `Pagamento Fatura ${card.name}`, amount: r.amount, date: `${r.date}T12:00:00`,
                category_id: categoryId, person_id: card.holder_id ?? link.person_id ?? null, payment_method: 'Pix',
                credit_card_id: card.id, is_fixed: false, status: 'paid', notes: '[Open Finance] baixa da fatura',
              };
              const { data: made, error: pe } = await admin.from('expenses').insert(payload).select('id, description, amount, date, status, payment_method, credit_card_id').single();
              if (pe) console.error('fatura paga', pe.message);
              else if (made) expenses.push(made);
            }
          }
          let launched = 0;
          for (const r of autoRows) {
            try { if (await launch(userId, r, link, bills, recIncomes)) launched++; }
            catch (e) { console.error('auto', r.description, (e as Error).message); }
          }
          autoCount += launched;
          fresh += rows.filter(r => r.state === 'new').length - launched;
        }

        // ---- investimentos (caixinhas, CDB...) deste banco conectado ----
        const invRes = await get(key, `/investments?itemId=${itemId}&pageSize=500`);
        if (invRes.ok) {
          const person = src.person_id ?? null;
          const bk = bankKey(siblingBank?.name) ?? bankKey(accs[0]?.name) ?? bankKey(invRes.body.results?.[0]?.issuer);
          for (const v of invRes.body.results ?? []) {
            const fields = {
              name: tidy(v.name || 'Investimento'), subtype: v.subtype ?? null, issuer: v.issuer ?? null, rate: v.rate ?? null, rate_type: v.rateType ?? null,
              balance: Number(v.balance) || 0, gross: Number(v.amount ?? v.balance) || 0, status: v.status ?? null, updated_at: new Date().toISOString(),
            };
            let il = invLinks.find(l => l.pluggy_investment_id === v.id);
            const wasClosed = il?.status === 'TOTAL_WITHDRAWAL';
            if (il) {
              await admin.from('investment_links').update(fields).eq('id', il.id);
              Object.assign(il, fields);
            } else {
              // Título novo: se outro título deste banco já soma num investimento do app, vai para o mesmo (ex.: cada depósito na caixinha vira um CDB)
              const sib = invLinks.find(l => l.item_id === itemId && l.asset_name && !l.ignored);
              let asset: string | null = sib?.asset_name ?? null;
              if (!asset) {
                const bankRow = (banks.data ?? []).find(b => bankKey(b.name) === bk && (!person || b.person_id === person));
                const names = [...new Set(appInv.filter(i => bankRow && i.bank_id === bankRow.id && (!person || !i.person_id || i.person_id === person)).map(i => i.asset_name))];
                if (names.length === 1) asset = names[0];
              }
              const ins = await admin.from('investment_links').insert({
                user_id: userId, source_id: src.id, item_id: itemId, pluggy_investment_id: v.id, ...fields,
                asset_name: asset, use_gross: sib?.use_gross ?? false, since: sib?.since ?? null,
              }).select().single();
              if (ins.error) throw ins.error;
              il = ins.data;
              invLinks.push(il!);
              if (sib && baselined.has(sib.id)) baselined.add(il!.id); // mesmo ponto de partida do irmão
            }
            const link = il!;
            if (!link.asset_name || link.ignored) continue;
            if (!link.since) {
              // Ponto de partida: o que já está no app até o último lançamento desse investimento
              const last = appInv.filter(i => i.asset_name === link.asset_name).map(i => String(i.date).slice(0, 10)).sort().pop();
              link.since = last ?? brDate(new Date().toISOString());
              await admin.from('investment_links').update({ since: link.since }).eq('id', link.id);
              baselined.add(link.id);
            }
            if (wasClosed) continue;
            const tx = await get(key, `/investments/${v.id}/transactions?pageSize=500`);
            for (const t of tx.ok ? tx.body.results ?? [] : []) {
              if (String(t.date).slice(0, 10) > link.since && (t.type === 'BUY' || t.type === 'SELL')) pendingInv.push({ link, t });
            }
          }
        }
      }
      await admin.rpc('pluggy_mark_synced', { p_id: src.id, p_error: null });
    } catch (e) {
      const msg = (e as Error).message || String(e);
      console.error('pluggy', src.label, msg);
      errors.push(`${src.label}: ${msg}`);
      await admin.rpc('pluggy_mark_synced', { p_id: src.id, p_error: msg });
    }
  }
  try { await applyInvestments(userId, appInv, invLinks, pendingInv, baselined); }
  catch (e) { errors.push(`Investimentos: ${(e as Error).message || e}`); }
  // Conferência das faturas: estornos, repetidos e fatura do banco x app (o aviso das 8h conta o que achou)
  const chk = await admin.rpc('run_card_checks', { p_user: userId });
  if (chk.error) errors.push(`Conferência das faturas: ${chk.error.message}`);
  return { inserted, fresh, auto: autoCount, errors };
}

// Leva o saldo do banco para o investimento do app: compras viram aporte, resgates viram resgate
// e a diferença que sobra é o rendimento (um lançamento por mês, atualizado a cada busca).
async function applyInvestments(userId: string, appInv: Row[], links: Row[], pending: { link: Row; t: any }[], baselined: Set<string>) {
  const signed = (r: Row) => (r.type === 'resgate' ? -Number(r.amount) : Number(r.amount));
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const today = brDate(new Date().toISOString());
  const assets = [...new Set(links.filter(l => l.asset_name && !l.ignored).map(l => l.asset_name as string))];
  for (const asset of assets) {
    const ls = links.filter(l => l.asset_name === asset && !l.ignored);
    const rows = appInv.filter(r => r.asset_name === asset);
    const tmpl = [...rows].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (!tmpl) continue;
    const base = { user_id: userId, asset_name: asset, category_id: tmpl.category_id, bank_id: tmpl.bank_id, person_id: tmpl.person_id };

    // Primeira vez: usa o valor (bruto ou líquido) que bate com o que você vinha anotando
    if (ls.every(l => baselined.has(l.id))) {
      const ledger = rows.reduce((s, r) => s + signed(r), 0);
      const g = ls.reduce((s, l) => s + Number(l.gross), 0), n = ls.reduce((s, l) => s + Number(l.balance), 0);
      const useGross = Math.abs(g - ledger) < Math.abs(n - ledger);
      await admin.from('investment_links').update({ use_gross: useGross }).in('id', ls.map(l => l.id));
      ls.forEach(l => { l.use_gross = useGross; });
    }

    // Compras e resgates
    for (const { t } of pending.filter(p => p.link.asset_name === asset)) {
      const ref = `tx:${t.id}`;
      if (rows.some(r => r.pluggy_ref === ref)) continue;
      const type = t.type === 'BUY' ? 'aporte' : 'resgate';
      const amount = r2(Math.abs(Number(t.amount) || 0));
      const date = String(t.date).slice(0, 10);
      if (!amount) continue;
      const manual = rows.find(r => !r.pluggy_ref && r.type === type && Math.abs(Number(r.amount) - amount) < 0.01 && daysBetween(String(r.date).slice(0, 10), date) <= 5);
      if (manual) { await admin.from('investments').update({ pluggy_ref: ref }).eq('id', manual.id); manual.pluggy_ref = ref; continue; }
      const ins = await admin.from('investments').insert({ ...base, type, amount, date, notes: '[Open Finance]', pluggy_ref: ref }).select().single();
      if (ins.error) throw ins.error;
      rows.push(ins.data); appInv.push(ins.data);
    }

    // Rendimento: o que falta para chegar ao saldo do banco
    const target = ls.reduce((s, l) => s + Number(l.use_gross ? l.gross : l.balance), 0);
    const diff = r2(target - rows.reduce((s, r) => s + signed(r), 0));
    if (Math.abs(diff) < 0.01) continue;
    // Queda grande sem nenhum resgate informado: costuma ser falha do banco no Open Finance (em 25/12/2026 o Inter
    // passou a mandar saldo 0 nos CDBs). Mantém o último saldo e deixa um aviso, em vez de lançar rendimento negativo.
    const ledger = r2(target - diff);
    if (diff < -Math.max(50, ledger * 0.02)) {
      const noteRef = `investimento-queda:${asset}:${today.slice(0, 7)}`;
      const { data: seen } = await admin.from('assistant_notes').select('id').eq('ref', noteRef).limit(1);
      if (!seen?.length) await admin.from('assistant_notes').insert({
        kind: 'aviso', ref: noteRef, status: 'open',
        text: `${asset}: o banco informou um saldo bem menor que o do app, sem resgate. O app manteve o saldo anterior. Confirmar com o Douglas se houve retirada.`,
      });
      continue;
    }
    const ref = `saldo:${asset}:${today.slice(0, 7)}`;
    const cur = rows.find(r => r.pluggy_ref === ref);
    if (cur) {
      const amount = r2(Number(cur.amount) + diff);
      const { error } = await admin.from('investments').update({ amount, date: today }).eq('id', cur.id);
      if (error) throw error;
      cur.amount = amount; cur.date = today;
    } else {
      const ins = await admin.from('investments').insert({ ...base, type: 'rendimento', amount: diff, date: today, notes: '[Open Finance] saldo do banco', pluggy_ref: ref }).select().single();
      if (ins.error) throw ins.error;
      rows.push(ins.data); appInv.push(ins.data);
    }
  }
}

function paymentMethodFor(r: Row, link: Row) {
  if (link.kind === 'CREDIT') return 'Cartão de Crédito';
  const m = String(r.method || '').toUpperCase();
  if (m === 'PIX' || m === 'TED' || m === 'DOC') return 'Pix';
  if (m === 'BOLETO' || m.includes('CONVENIO')) return 'Boleto';
  if (/d[eé]bito|compra/i.test(r.raw_description || '')) return 'Cartão de Débito';
  return 'Pix';
}
async function launch(userId: string, r: Row, link: Row, bills: Row[], recIncomes: Row[]) {
  if (!r.category_id) return false;
  const rec = r.direction === 'out' ? bills.find(b => b.id === r.recurring_bill_id) : recIncomes.find(i => i.id === r.recurring_income_id);
  const description = rec ? `${r.direction === 'out' ? 'Pagamento' : 'Recebimento'}: ${rec.name}` : r.description;
  const notes = '[Open Finance] lançado sozinho';
  let ids: string[] = [];
  if (r.direction === 'out') {
    const method = paymentMethodFor(r, link);
    const base = {
      user_id: userId, category_id: r.category_id, person_id: r.person_id, payment_method: method,
      credit_card_id: method === 'Cartão de Crédito' ? link.credit_card_id : null, bank_id: link.bank_id ?? null,
      is_fixed: !!r.recurring_bill_id, recurring_bill_id: r.recurring_bill_id ?? null, status: 'paid', notes,
    };
    const payloads: Row[] = [];
    if (r.installments_total && r.installments_total > 1) {
      const from = r.purchase_date || r.date;
      for (let i = r.installment_number || 1; i <= r.installments_total; i++) {
        payloads.push({ ...base, description: `${description} (${i}/${r.installments_total})`, amount: r.amount, date: addMonths(from, i - 1) });
      }
    } else payloads.push({ ...base, description, amount: r.amount, date: r.date });
    const { data, error } = await admin.from('expenses').insert(payloads).select('id');
    if (error) throw error;
    ids = (data ?? []).map(x => x.id);
  } else {
    const { data, error } = await admin.from('incomes').insert({
      user_id: userId, description, amount: r.amount, date: r.date, category_id: r.category_id, person_id: r.person_id,
      bank_id: link.bank_id ?? null, recurring_income_id: r.recurring_income_id ?? null, status: 'paid', received: true, notes,
    }).select('id');
    if (error) throw error;
    ids = (data ?? []).map(x => x.id);
  }
  if (!ids.length) return false;
  const { error } = await admin.from('bank_transactions').update({
    state: 'done', reviewed_at: new Date().toISOString(), description, auto_launched: true, created_ids: ids,
    category_id: r.category_id, person_id: r.person_id,
    ...(r.direction === 'out' ? { expense_id: ids[0] } : { income_id: ids[0] }),
  }).eq('id', r.id).eq('state', 'new');
  if (error) throw error;
  return true;
}

async function notify(userId: string) {
  const [{ data: pend }, { data: autos }] = await Promise.all([
    admin.from('bank_transactions').select('id').eq('user_id', userId).eq('state', 'new').eq('notified', false),
    admin.from('bank_transactions').select('id').eq('user_id', userId).eq('auto_launched', true).eq('notified', false),
  ]);
  const n = pend?.length ?? 0, a = autos?.length ?? 0;
  if (!n && !a) return 0;
  const { data: cfg } = await admin.rpc('get_push_config').single();
  const { data: subs } = await admin.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId);
  if (cfg?.public_key && subs?.length) {
    webpush.setVapidDetails(cfg.subject, cfg.public_key, cfg.private_key);
    const auto = `${a} ${a === 1 ? 'lançado sozinho' : 'lançados sozinhos'}`;
    const note = JSON.stringify(n
      ? { title: `📥 ${n} ${n === 1 ? 'lançamento novo' : 'lançamentos novos'} para revisar`,
          body: a ? `E ${auto} (o que você já conhecia). Toque para conferir.` : 'Vieram do banco. Toque para conferir e lançar em segundos.',
          tag: 'revisar', url: '/revisar' }
      : { title: `✅ ${a} ${a === 1 ? 'movimentação do banco lançada' : 'movimentações do banco lançadas'} sozinha${a === 1 ? '' : 's'}`,
          body: 'Eram coisas que você já tinha confirmado antes. Dá para desfazer em Revisar.',
          tag: 'revisar', url: '/revisar' });
    for (const s of subs) {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, note, { TTL: 60 * 60 * 12 }); }
      catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from('push_subscriptions').delete().eq('id', s.id);
      }
    }
  }
  const ids = [...(pend ?? []), ...(autos ?? [])].map(p => p.id);
  await admin.from('bank_transactions').update({ notified: true }).in('id', ids);
  return n + a;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    let onlyUser: string | null = null;
    const { data: cfg } = await admin.rpc('get_push_config').single();
    const secret = req.headers.get('x-cron-secret');
    const fromCron = !!(secret && cfg?.cron_secret && secret === cfg.cron_secret);
    if (fromCron) onlyUser = body?.user_id ?? null;
    else {
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      const { data: u } = token ? await admin.auth.getUser(token) : { data: { user: null } };
      if (!u?.user) return json({ error: 'Não autorizado.' }, 401);
      // Login ligado à casa (ex.: Ale) usa os dados do dono da casa
      onlyUser = ((await admin.rpc('owner_of', { p_user: u.user.id })).data as string | null) ?? u.user.id;
    }

    const { data: accs, error } = await admin.rpc('get_pluggy_accounts', { p_user: onlyUser });
    if (error) throw error;
    const byUser = new Map<string, any[]>();
    for (const a of accs ?? []) byUser.set(a.user_id, [...(byUser.get(a.user_id) ?? []), a]);

    const result = { ok: true, inserted: 0, fresh: 0, auto: 0, notified: 0, errors: [] as string[] };
    for (const [userId, sources] of byUser) {
      const r = await syncUser(userId, sources);
      result.inserted += r.inserted; result.fresh += r.fresh; result.auto += r.auto; result.errors.push(...r.errors);
      if (fromCron && body?.push !== false) result.notified += await notify(userId);
    }
    return json(result);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
