// Função do Supabase que manda a notificação push de contas a vencer.
// - Chamada todo dia às 8h (horário de Brasília) pelo pg_cron, com o cabeçalho x-cron-secret: avisa todos os usuários.
// - Chamada pelo app com o login do usuário (botão "Enviar teste"): avisa só esse usuário, mesmo sem contas.
// Manda uma notificação por conta a pagar ou recebimento (atrasados até 7 dias e o que vence em até 3 dias),
// lembra entradas que ficaram pendentes há muito tempo (a cada 15 dias) e, no dia 1, manda o fechamento do mês anterior.
// As chaves de notificação (VAPID) são geradas aqui na primeira execução e guardadas no banco (schema private).
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const WINDOW_DAYS = 3;   // avisa o que vence de hoje até daqui a 3 dias
const LATE_DAYS = 7;     // e o que atrasou há até 7 dias (atrasos mais antigos não ficam apitando todo dia)
const MAX_PER_DAY = 10;  // teto de notificações por pessoa por dia
const STALE_EVERY = 15;  // entrada pendente há mais de 7 dias: lembra a cada 15 dias de atraso
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const CARD = ['Cartão de Crédito', 'Cartão de crédito'];

// ---------- datas (strings AAAA-MM-DD, sem fuso) ----------
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const parts = (d: string) => d.split('-').map(Number) as [number, number, number];
const addDays = (d: string, n: number) => { const [y, m, dd] = parts(d); return iso(Date.UTC(y, m - 1, dd + n)); };
const clamped = (y: number, m0: number, day: number) => {
  const last = new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m0, Math.min(Math.max(day, 1), last)));
};
const monthBounds = (y: number, m0: number) => ({ start: iso(Date.UTC(y, m0, 1)), end: iso(Date.UTC(y, m0 + 1, 0)) });
const billCycle = (y: number, m0: number, closing: number, due: number) => ({
  start: addDays(clamped(y, m0 - 1, closing), 1),
  end: clamped(y, m0, closing),
  due: clamped(y, m0, due),
});
const todaySP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ddmm = (d: string) => { const [, m, dd] = parts(d); return `${String(dd).padStart(2, '0')}/${String(m).padStart(2, '0')}`; };

type Item = { key: string; date: string; name: string; amount: number; kind: string; receive: boolean };

async function dueItems(userId: string, today: string): Promise<Item[]> {
  const until = addDays(today, WINDOW_DAYS);
  const from = addDays(today, -LATE_DAYS);
  const [ty, tm] = parts(today);
  const prevStart = iso(Date.UTC(ty, tm - 2, 1));
  const inWindow = (d: string) => d >= from && d <= until;

  const [pend, paid, bills, cards, inc, rinc] = await Promise.all([
    admin.from('expenses').select('id, description, amount, date, payment_method, credit_card_id, recurring_bill_id').eq('user_id', userId).eq('status', 'pending'),
    admin.from('expenses').select('id, amount, date, payment_method, credit_card_id, recurring_bill_id').eq('user_id', userId).eq('status', 'paid').gte('date', prevStart),
    admin.from('recurring_bills').select('id, name, amount, due_day, payment_method').eq('user_id', userId).eq('active', true),
    admin.from('credit_cards').select('id, name, due_day, closing_day').eq('user_id', userId),
    admin.from('incomes').select('id, description, amount, date, status, recurring_income_id').eq('user_id', userId).gte('date', prevStart),
    admin.from('recurring_incomes').select('id, name, amount, due_day').eq('user_id', userId).eq('active', true),
  ]);
  const stale = await admin.from('incomes').select('id, description, amount, date').eq('user_id', userId).eq('status', 'pending').lt('date', from);
  const pending = pend.data ?? [];
  const paidList = paid.data ?? [];
  const all = [...pending, ...paidList];
  const incomes = inc.data ?? [];
  const items = new Map<string, Item>();
  const put = (id: string, it: Omit<Item, 'key'>) => { if (inWindow(it.date)) items.set(id, { key: id, ...it }); };

  // Avulsas pendentes (fora do cartão)
  for (const e of pending) {
    if (CARD.includes(e.payment_method)) continue;
    put(`exp-${e.id}`, { date: String(e.date).slice(0, 10), name: e.description, amount: Number(e.amount), kind: 'Avulsa', receive: false });
  }
  // Receitas lançadas e ainda não recebidas
  for (const i of incomes) {
    if (i.status !== 'pending') continue;
    put(`inc-${i.id}`, { date: String(i.date).slice(0, 10), name: i.description, amount: Number(i.amount), kind: 'Receita', receive: true });
  }
  // Entradas pendentes há mais tempo (freela que não caiu ou que caiu e ninguém marcou): lembra a cada 15 dias
  for (const i of stale.data ?? []) {
    const d = String(i.date).slice(0, 10);
    const late = Math.round((Date.parse(today) - Date.parse(d)) / 86400000);
    if (late > LATE_DAYS && late % STALE_EVERY === 0) {
      items.set(`old-${i.id}`, { key: `old-${i.id}`, date: d, name: i.description, amount: Number(i.amount), kind: 'Ainda não recebido', receive: true });
    }
  }

  // Mês atual e, se a janela virar o mês, o seguinte
  const months: [number, number][] = [[ty, tm - 1]];
  if (until.slice(0, 7) !== today.slice(0, 7)) months.push(tm === 12 ? [ty + 1, 0] : [ty, tm]);

  for (const [y, m0] of months) {
    const { start, end } = monthBounds(y, m0);
    const inMonth = (d: string) => d >= start && d <= end;
    const tag = `${y}-${m0 + 1}`;

    // Contas fixas fora do cartão ainda não lançadas no mês
    for (const b of bills.data ?? []) {
      if (CARD.includes(b.payment_method)) continue;
      const done = all.some(e => e.recurring_bill_id === b.id && inMonth(String(e.date).slice(0, 10)));
      if (!done) put(`rb-${b.id}-${tag}`, { date: clamped(y, m0, Number(b.due_day) || 1), name: b.name, amount: Number(b.amount), kind: 'Conta fixa', receive: false });
    }

    // Receitas fixas ainda não lançadas no mês
    for (const r of rinc.data ?? []) {
      const done = incomes.some(i => i.recurring_income_id === r.id && inMonth(String(i.date).slice(0, 10)));
      if (!done) put(`ri-${r.id}-${tag}`, { date: clamped(y, m0, Number(r.due_day) || 1), name: r.name, amount: Number(r.amount), kind: 'Receita fixa', receive: true });
    }

    // Faturas de cartão em aberto (mesma regra do Dashboard)
    for (const c of cards.data ?? []) {
      const dueDay = Number(c.due_day) || 10;
      const closing = Number(c.closing_day) || (dueDay > 7 ? dueDay - 7 : 1);
      const cyc = billCycle(y, m0, closing, dueDay);
      const amount = all
        .filter(e => CARD.includes(e.payment_method) && e.credit_card_id === c.id)
        .filter(e => { const d = String(e.date).slice(0, 10); return d >= cyc.start && d <= cyc.end; })
        .reduce((s, e) => s + Number(e.amount), 0);
      const billPaid = paidList.some(e => e.credit_card_id === c.id && !CARD.includes(e.payment_method) && inMonth(String(e.date).slice(0, 10)));
      if (!billPaid && amount > 0) put(`card-${c.id}-${tag}`, { date: cyc.due, name: `Fatura ${c.name}`, amount, kind: 'Fatura', receive: false });
    }
  }
  return Array.from(items.values()).sort((a, b) => a.date.localeCompare(b.date));
}

// Fechamento do mês anterior (dia 1): quanto entrou, saiu, sobrou e o maior gasto
async function monthClose(userId: string, today: string) {
  const [ty, tm] = parts(today);
  const y = tm === 1 ? ty - 1 : ty, m0 = tm === 1 ? 11 : tm - 2;
  const { start, end } = monthBounds(y, m0);
  const [inc, exp] = await Promise.all([
    admin.from('incomes').select('amount, status').eq('user_id', userId).gte('date', start).lte('date', end),
    admin.from('expenses').select('amount, description, categories(name)').eq('user_id', userId).gte('date', start).lte('date', end),
  ]);
  const inSum = (inc.data ?? []).filter(i => i.status !== 'pending').reduce((s, i) => s + Number(i.amount), 0);
  // Pagamento de fatura não conta: as compras do cartão já entram uma a uma (mesma regra do Relatório)
  const outs = (exp.data ?? []).filter(e => !String(e.description || '').startsWith('Pagamento Fatura'));
  const outSum = outs.reduce((s, e) => s + Number(e.amount), 0);
  if (!inSum && !outSum) return null;
  const byCat = new Map<string, number>();
  for (const e of outs) { const c = (e as any).categories?.name || 'Sem categoria'; byCat.set(c, (byCat.get(c) ?? 0) + Number(e.amount)); }
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0];
  const left = inSum - outSum;
  const name = MONTHS[m0][0].toUpperCase() + MONTHS[m0].slice(1);
  return {
    title: left >= 0 ? `📊 ${name} fechou: sobraram ${brl(left)}` : `📊 ${name} fechou no vermelho: ${brl(left)}`,
    body: `Entrou ${brl(inSum)} · saiu ${brl(outSum)}${top ? ` · maior gasto: ${top[0]} (${brl(top[1])})` : ''}`,
    tag: `fechamento-${y}-${m0 + 1}`, url: '/relatorio',
  };
}

// Conferência das faturas (feita na busca do banco): uma notificação por coisa nova que ela achou ou corrigiu
async function cardCheckNotes(userId: string) {
  const { data } = await admin.from('card_checks').select('id, kind, status, title, detail')
    .eq('user_id', userId).eq('notified', false).in('status', ['open', 'fixed']).order('created_at');
  const notes = (data ?? []).slice(0, 5).map(c => ({
    title: `${c.status === 'fixed' ? '✅' : '🔎'} ${c.title}`,
    body: c.status === 'fixed' ? `${c.detail ?? ''} Dá para desfazer em Revisar.` : `${c.detail ?? ''} Toque para conferir.`,
    tag: `conferencia-${c.id}`, url: '/revisar',
  }));
  return { notes, ids: (data ?? []).map(c => c.id) };
}

// Uma notificação por conta ou recebimento
function notification(it: Item, today: string, test: boolean) {
  const days = Math.round((Date.parse(it.date) - Date.parse(today)) / 86400000);
  let when: string;
  if (it.kind === 'Ainda não recebido') {
    return {
      title: `💰 ${it.name} · ${brl(it.amount)}${test ? ' (teste)' : ''}`,
      body: `Ainda pendente desde ${ddmm(it.date)} (${-days} dias). Já caiu? Marque como recebido.`,
      tag: `item-${it.key}`, url: '/entradas',
    };
  }
  if (it.receive) {
    when = days < 0 ? `Atrasado desde ${ddmm(it.date)}` : days === 0 ? 'Para receber hoje' : days === 1 ? `Para receber amanhã (${ddmm(it.date)})` : `Para receber em ${days} dias (${ddmm(it.date)})`;
  } else {
    when = days < 0 ? `Atrasada desde ${ddmm(it.date)}` : days === 0 ? 'Vence hoje' : days === 1 ? `Vence amanhã (${ddmm(it.date)})` : `Vence em ${days} dias (${ddmm(it.date)})`;
  }
  const icon = it.receive ? '💰' : days < 0 ? '⚠️' : '📅';
  return {
    title: `${icon} ${it.name} · ${brl(it.amount)}${test ? ' (teste)' : ''}`,
    body: `${when} · ${it.kind}`,
    tag: `item-${it.key}`, // o aviso do dia seguinte substitui o anterior da mesma conta
    url: '/dashboard',
  };
}

function notificationsFor(items: Item[], today: string, test: boolean) {
  if (!items.length) {
    return test
      ? [{ title: 'Avisos ativados ✅', body: `Nada vence nos próximos ${WINDOW_DAYS} dias. Quando tiver, chega um aviso por conta às 8h.`, tag: 'avisos-teste', url: '/dashboard' }]
      : [];
  }
  const list = items.slice(0, MAX_PER_DAY).map(i => notification(i, today, test));
  if (items.length > MAX_PER_DAY) {
    list.push({ title: `+ ${items.length - MAX_PER_DAY} outros vencimentos`, body: 'Abra o app para ver todos.', tag: 'avisos-mais', url: '/dashboard' });
  }
  return list;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    // Chaves: gera na primeira execução
    let { data: cfg } = await admin.rpc('get_push_config').single();
    if (!cfg?.public_key) {
      const keys = webpush.generateVAPIDKeys();
      await admin.rpc('set_push_keys', { p_public: keys.publicKey, p_private: keys.privateKey });
      ({ data: cfg } = await admin.rpc('get_push_config').single());
    }
    if (!cfg?.public_key) return json({ error: 'Chaves de notificação indisponíveis.' }, 500);
    webpush.setVapidDetails(cfg.subject, cfg.public_key, cfg.private_key);

    // Quem chamou: o agendamento (todos) ou o app (só o usuário logado, em modo teste)
    let onlyUser: string | null = null;
    const fromCron = req.headers.get('x-cron-secret') === cfg.cron_secret;
    const cronBody = fromCron ? await req.clone().json().catch(() => ({})) : {};
    if (fromCron && cronBody?.dry) {
      // Teste do agendamento: devolve o que seria enviado, sem mandar nada (today pode ser simulado)
      const day = cronBody.today || todaySP();
      const { data: us } = await admin.from('push_subscriptions').select('user_id');
      const out: Record<string, unknown> = {};
      for (const u of new Set((us ?? []).map(x => x.user_id))) {
        const items = await dueItems(u, day);
        const close = day.slice(8) === '01' ? await monthClose(u, day) : null;
        const checks = await cardCheckNotes(u);
        out[u] = [...(close ? [close] : []), ...checks.notes, ...notificationsFor(items, day, false)];
      }
      return json({ ok: true, today: day, notifications: out });
    }
    if (!fromCron) {
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      const { data: u } = token ? await admin.auth.getUser(token) : { data: { user: null } };
      if (!u?.user) return json({ error: 'Não autorizado.' }, 401);
      // Login ligado à casa (ex.: Ale) usa os dados do dono da casa
      onlyUser = ((await admin.rpc('owner_of', { p_user: u.user.id })).data as string | null) ?? u.user.id;
      // { preview: true }: só mostra o texto que seria enviado, sem mandar nada
      const body = await req.json().catch(() => ({}));
      if (body?.preview) {
        const today = todaySP();
        const items = await dueItems(onlyUser, today);
        return json({ ok: true, today, notifications: notificationsFor(items, today, false) });
      }
    }

    let q = admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth');
    if (onlyUser) q = q.eq('user_id', onlyUser);
    const { data: subs, error } = await q;
    if (error) throw error;

    const byUser = new Map<string, typeof subs>();
    for (const s of subs ?? []) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);

    const today = todaySP();
    let sent = 0, removed = 0, skipped = 0;
    for (const [userId, list] of byUser) {
      const items = await dueItems(userId, today);
      const close = fromCron && today.slice(8) === '01' ? await monthClose(userId, today) : null;
      const checks = fromCron ? await cardCheckNotes(userId) : { notes: [], ids: [] as string[] };
      const notes = [...(close ? [close] : []), ...checks.notes, ...notificationsFor(items, today, !fromCron)];
      if (checks.ids.length) await admin.from('card_checks').update({ notified: true }).in('id', checks.ids);
      if (!notes.length) { skipped++; continue; }
      for (const s of list!) {
        let gone = false;
        for (const n of notes) {
          if (gone) break;
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(n), { TTL: 60 * 60 * 12 });
            sent++;
          } catch (e) {
            const code = (e as { statusCode?: number }).statusCode;
            if (code === 404 || code === 410) { await admin.from('push_subscriptions').delete().eq('id', s.id); removed++; gone = true; }
            else console.error('push falhou', code, (e as Error).message);
          }
        }
      }
    }
    return json({ ok: true, sent, removed, skipped, users: byUser.size });
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
