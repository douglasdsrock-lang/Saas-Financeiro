// Função do Supabase que manda uma notificação push com o texto que vier no corpo.
// Usada pelo assistente financeiro (Claude) para avisar no celular: resumo do dia, pergunta sobre um lançamento etc.
// Só aceita chamadas com o cabeçalho x-cron-secret (o segredo fica em private.push_config).
// Corpo: { title, body, url?, tag?, user_id? } — sem user_id manda para todos os aparelhos cadastrados.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  try {
    const { data: cfg } = await admin.rpc('get_push_config').single();
    const secret = req.headers.get('x-cron-secret');
    if (!secret || !cfg?.cron_secret || secret !== cfg.cron_secret) return json({ error: 'Não autorizado.' }, 401);
    if (!cfg.public_key || !cfg.private_key) return json({ error: 'Chaves de notificação ainda não criadas.' }, 500);

    const b = await req.json().catch(() => ({}));
    const title = String(b.title ?? '').slice(0, 120);
    const body = String(b.body ?? '').slice(0, 500);
    if (!title) return json({ error: 'Falta o título.' }, 400);

    let q = admin.from('push_subscriptions').select('id, endpoint, p256dh, auth');
    if (b.user_id) q = q.eq('user_id', b.user_id);
    const { data: subs, error } = await q;
    if (error) throw error;

    webpush.setVapidDetails(cfg.subject, cfg.public_key, cfg.private_key);
    const note = JSON.stringify({ title, body, tag: String(b.tag ?? 'assistente'), url: String(b.url ?? '/dashboard') });
    let sent = 0;
    for (const s of subs ?? []) {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, note, { TTL: 60 * 60 * 12 }); sent++; }
      catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from('push_subscriptions').delete().eq('id', s.id);
      }
    }
    return json({ ok: true, sent, devices: subs?.length ?? 0 });
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
