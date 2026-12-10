// Função do Supabase que traz as movimentações do Open Finance (Meu Pluggy) para a caixa de revisão do app.
// - Chamada todo dia pelo pg_cron (cabeçalho x-cron-secret): lê todos os usuários e manda um push com quantos lançamentos chegaram.
// - Chamada pelo app com o login (botão "Buscar agora"): lê só esse usuário, sem push.
// Nada vira saída/entrada sozinho: cada movimentação entra em bank_transactions como 'new' (para revisar)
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
const plain = (s: string) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const letters = (s: string) => plain(s).replace(/[^a-z]/g, '');
const title = (s: string) => s.toLowerCase().replace(/(^|[\s\-/(])([a-zà-ú])/g, (_m, a, b) => a + b.toUpperCase());
const tidy = (s: string) => (s || '').replace(/\s+/g, ' ').trim();
const noDoc = (s: string) => tidy((s || '').replace(/^[\d.\-/\s]+/, '').replace(/[\s\-–]*[•*\d.\-/]{6,}\s*$/, ''));
const STOP = new Set(['pix', 'enviado', 'recebido', 'compra', 'debito', 'credito', 'pagamento', 'efetuado', 'de', 'do', 'da', 'dos', 'das', 'e', 'no', 'na', 'em', 'sao', 'paulo', 'bra', 'br', 'ltda', 'sa', 'me', 'eireli', 'parcela', 'transferencia', 'pag', 'pg', 'com']);
export function keyOf(desc: string) {
  const words = plain(desc).replace(/\(\d+\/\d+\)/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !STOP.has(w));
  return { two: words.slice(0, 2).join(' '), one: words[0] ?? '' };
}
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
  const [exp, inc, links, cards, banks, cats, done, linked, rbills, rincs] = await Promise.all([
    admin.from('expenses').select('id, description, amount, date, payment_method, credit_card_id, category_id, person_id, recurring_bill_id').eq('user_id', userId).gte('date', since),
    admin.from('incomes').select('id, description, amount, date, category_id, person_id, recurring_income_id').eq('user_id', userId).gte('date', since),
    admin.from('bank_links').select('*').eq('user_id', userId),
    admin.from('credit_cards').select('id, name, bank, bank_id, holder_id').eq('user_id', userId),
    admin.from('banks').select('id, name, person_id').eq('user_id', userId),
    admin.from('categories').select('id, name, type').eq('user_id', userId),
    admin.from('bank_transactions').select('raw_description, description, direction, category_id, person_id, recurring_bill_id, recurring_income_id').eq('user_id', userId).eq('state', 'done').not('category_id', 'is', null),
    admin.from('bank_transactions').select('expense_id, income_id, group_key, date, state, recurring_bill_id, recurring_income_id').eq('user_id', userId),
    admin.from('recurring_bills').select('id, name, amount, due_day, payment_method, category_id, responsible_id').eq('user_id', userId).eq('active', true),
    admin.from('recurring_incomes').select('id, name, amount, due_day, category_id, person_id').eq('user_id', userId).eq('active', true),
  ]);
  const expenses = exp.data ?? [], incomes = inc.data ?? [];
  const usedExp = new Set((linked.data ?? []).map(r => r.expense_id).filter(Boolean));
  const usedInc = new Set((linked.data ?? []).map(r => r.income_id).filter(Boolean));
  const knownGroups = new Set((linked.data ?? []).map(r => r.group_key).filter(Boolean));
  const allLinks: Row[] = links.data ?? [];
  const usedCards = new Set<string>(allLinks.map(l => l.credit_card_id).filter(Boolean));
  const owners = new Set<string>(allLinks.map(l => letters(l.owner || '')).filter(s => s.length > 5));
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
    if (id) { const k = keyOf(d.raw_description || d.description).two; if (k) learnedRec.set(`${d.direction}:${k}`, id); }
  }
  const pickRecurring = (r: Row) => {
    const month = r.date.slice(0, 7);
    const text = `${r.raw_description} ${r.description} ${r.counterpart ?? ''}`;
    const learned = learnedRec.get(`${r.direction}:${keyOf(r.raw_description || r.description).two}`);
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

  let inserted = 0, fresh = 0;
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
            const counterpart = counterpartRaw ? noDoc(counterpartRaw) : null;
            const cc = t.creditCardMetadata ?? {};
            const total = Number(cc.totalInstallments) || null;
            const number = Number(cc.installmentNumber) || null;
            const purchase = cc.purchaseDate ? brDate(cc.purchaseDate) : null;
            const description = describe(t, link.kind, counterpart);
            const amount = Math.abs(value);
            rows.push({
              user_id: userId, link_id: link.id, pluggy_id: t.id, date: brDate(t.date), description, raw_description: tidy(t.description || ''),
              amount, direction, method: pd.paymentMethod || t.operationType || (isCard ? 'CARTAO' : null),
              counterpart: counterpart ? title(counterpart) : null,
              installment_number: total && total > 1 ? number : null, installments_total: total && total > 1 ? total : null,
              purchase_date: purchase,
              group_key: total && total > 1 ? `${link.id}|${purchase ?? ''}|${amount}|${letters(description)}` : null,
              state: 'new', reason: null, pending, person_id: link.person_id ?? src.person_id ?? null,
            });
          }
          if (!rows.length) continue;

          // ---- separa o que não é gasto/receita de verdade ----
          for (const r of rows) {
            const text = plain(`${r.raw_description} ${r.description}`);
            const cp = letters(r.counterpart || '');
            if (link.kind === 'CREDIT' && r.direction === 'in') { r.state = 'auto'; r.reason = /pagamento|pgto/.test(text) ? 'Pagamento da fatura' : 'Crédito ou estorno no cartão'; continue; }
            if (r.direction === 'out' && /pagamento.{0,12}fatura|fatura.{0,20}cart|pagto fatura|pag fatura/.test(text)) { r.state = 'auto'; r.reason = 'Pagamento de fatura do cartão'; continue; }
            if (cp.length > 5 && [...owners].some(o => o === cp || o.includes(cp) || cp.includes(o))) { r.state = 'auto'; r.reason = 'Transferência entre contas de vocês'; continue; }
            if (/mesma titularidade|entre contas|transferencia interna/.test(text)) { r.state = 'auto'; r.reason = 'Transferência entre contas de vocês'; continue; }
            if (/aplicacao|resgate|\brdb\b|\bcdb\b|caixinha|porquinho|guardad|poupanca|invest/.test(text)) { r.state = 'auto'; r.reason = 'Aplicação ou resgate de investimento'; continue; }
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
            list.forEach((r, i) => { if (i > 0 || knownGroups.has(g)) { r.state = 'auto'; r.reason = 'Outra parcela da mesma compra'; } });
            knownGroups.add(g);
          }
          // Já lançado no app?
          for (const r of rows) {
            if (r.state !== 'new') continue;
            if (r.direction === 'out') {
              const expected = r.installment_number && r.purchase_date ? addMonths(r.purchase_date, r.installment_number - 1) : r.date;
              const isCard = link.kind === 'CREDIT';
              const dist = (e: Row) => Math.min(daysBetween(String(e.date).slice(0, 10), expected), daysBetween(String(e.date).slice(0, 10), r.date));
              const hit = expenses.filter(e => !usedExp.has(e.id) && Math.abs(Number(e.amount) - r.amount) < 0.01
                && (isCard ? CARD.includes(e.payment_method) && (!link.credit_card_id || e.credit_card_id === link.credit_card_id)
                           : !CARD.includes(e.payment_method))
                && dist(e) <= (isCard ? 7 : 10)).sort((a, b) => dist(a) - dist(b))[0];
              if (hit) { r.state = 'auto'; r.reason = 'Já estava lançado'; r.expense_id = hit.id; usedExp.add(hit.id); }
            } else {
              // receitas costumam ser lançadas dias depois de cair: janela de 20 dias, a mais próxima
              const hit = incomes.filter(i => !usedInc.has(i.id) && Math.abs(Number(i.amount) - r.amount) < 0.01 && daysBetween(String(i.date).slice(0, 10), r.date) <= 20)
                .sort((a, b) => daysBetween(String(a.date).slice(0, 10), r.date) - daysBetween(String(b.date).slice(0, 10), r.date))[0];
              if (hit) { r.state = 'auto'; r.reason = 'Já estava lançado'; r.income_id = hit.id; usedInc.add(hit.id); }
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

          const { error } = await admin.from('bank_transactions').upsert(rows, { onConflict: 'pluggy_id', ignoreDuplicates: true });
          if (error) throw error;
          inserted += rows.length;
          fresh += rows.filter(r => r.state === 'new').length;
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
  return { inserted, fresh, errors };
}

async function notify(userId: string) {
  const { data: pend } = await admin.from('bank_transactions').select('id').eq('user_id', userId).eq('state', 'new').eq('notified', false);
  const n = pend?.length ?? 0;
  if (!n) return 0;
  const { data: cfg } = await admin.rpc('get_push_config').single();
  const { data: subs } = await admin.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId);
  if (cfg?.public_key && subs?.length) {
    webpush.setVapidDetails(cfg.subject, cfg.public_key, cfg.private_key);
    const note = JSON.stringify({
      title: `📥 ${n} ${n === 1 ? 'lançamento novo' : 'lançamentos novos'} para revisar`,
      body: 'Vieram do banco. Toque para conferir e lançar em segundos.',
      tag: 'revisar', url: '/revisar',
    });
    for (const s of subs) {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, note, { TTL: 60 * 60 * 12 }); }
      catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from('push_subscriptions').delete().eq('id', s.id);
      }
    }
  }
  await admin.from('bank_transactions').update({ notified: true }).in('id', pend!.map(p => p.id));
  return n;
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
      onlyUser = u.user.id;
    }

    const { data: accs, error } = await admin.rpc('get_pluggy_accounts', { p_user: onlyUser });
    if (error) throw error;
    const byUser = new Map<string, any[]>();
    for (const a of accs ?? []) byUser.set(a.user_id, [...(byUser.get(a.user_id) ?? []), a]);

    const result = { ok: true, inserted: 0, fresh: 0, notified: 0, errors: [] as string[] };
    for (const [userId, sources] of byUser) {
      const r = await syncUser(userId, sources);
      result.inserted += r.inserted; result.fresh += r.fresh; result.errors.push(...r.errors);
      if (fromCron && body?.push !== false) result.notified += await notify(userId);
    }
    return json(result);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
