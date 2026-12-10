'use client';

import React, { useEffect, useState } from 'react';
import { Bell, BellRing, Send, BellOff, Smartphone } from 'lucide-react';
import Modal from '@/components/ui/modal';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/toast';

type Status = 'loading' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on';

const isIos = () => typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true);

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

/** Botão "Avisos" do Dashboard: liga/desliga a notificação push de contas a vencer neste aparelho. */
export default function PushButton() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>('loading');
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setStatus(isIos() && !isStandalone() ? 'ios-install' : 'unsupported');
      return;
    }
    if (Notification.permission === 'denied') { setStatus('denied'); return; }
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    setStatus(sub ? 'on' : 'off');
  };

  useEffect(() => { refresh(); }, []);

  const sendTest = async (quiet = false) => {
    const { data, error } = await supabase.functions.invoke('avisos-vencimento', { body: { test: true } });
    if (error || !data?.ok) { if (!quiet) toast.error('Não consegui enviar o teste agora.'); return false; }
    if (!quiet) toast.success('Teste enviado. Deve chegar em alguns segundos.');
    return true;
  };

  const enable = async () => {
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') { await refresh(); toast.error('Permissão de notificação negada.'); return; }
      const { data: key, error: keyErr } = await supabase.rpc('get_vapid_public_key');
      if (keyErr || !key) throw new Error('Chave de notificação indisponível.');
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) }));
      const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const { error } = await supabase.from('push_subscriptions').upsert(
        { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 200) },
        { onConflict: 'endpoint' }
      );
      if (error) throw error;
      setStatus('on');
      toast.success('Avisos ativados neste aparelho.');
      await sendTest(true);
    } catch (e: any) {
      toast.error(e?.message || 'Não consegui ativar os avisos.');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        await sub.unsubscribe();
      }
      setStatus('off');
      toast.info('Avisos desativados neste aparelho.');
    } finally {
      setBusy(false);
    }
  };

  const on = status === 'on';

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="btn-secondary !py-0 h-11 inline-flex items-center gap-1.5 text-sm"
        aria-label="Avisos no celular"
        title={on ? 'Avisos ativados neste aparelho' : 'Ativar avisos no celular'}
      >
        {on ? <BellRing className="w-4 h-4 text-accent" /> : <Bell className="w-4 h-4" />} Avisos
      </button>

      <Modal isOpen={open} onClose={() => setOpen(false)} title="Avisos no celular">
        <div className="space-y-4 text-sm">
          <p className="text-text-secondary">
            Todo dia às 8h chega uma notificação para cada conta a pagar e cada recebimento que vence nos próximos 3 dias
            (ou que atrasou na última semana). Se não tiver nada, não chega nada.
          </p>

          {status === 'loading' && <div className="skeleton h-11 rounded-xl" />}

          {status === 'ios-install' && (
            <div className="rounded-xl border border-white/[0.12] p-3 flex gap-3">
              <Smartphone className="w-5 h-5 shrink-0 text-accent" />
              <p>
                No iPhone, os avisos só funcionam com o app na Tela de Início: toque em <b>Compartilhar</b> → <b>Adicionar à Tela de Início</b>,
                abra o app por lá e volte aqui.
              </p>
            </div>
          )}

          {status === 'unsupported' && (
            <p className="rounded-xl border border-white/[0.12] p-3">Este navegador não aceita notificações. No celular, use o Chrome (Android) ou o app instalado (iPhone).</p>
          )}

          {status === 'denied' && (
            <p className="rounded-xl border border-white/[0.12] p-3">
              As notificações deste site estão bloqueadas. Libere nas configurações do navegador (ícone de cadeado ao lado do endereço → Notificações) e tente de novo.
            </p>
          )}

          {status === 'off' && (
            <button onClick={enable} disabled={busy} className="btn-primary w-full h-11 inline-flex items-center justify-center gap-2">
              <BellRing className="w-4 h-4" /> {busy ? 'Ativando…' : 'Ativar avisos neste aparelho'}
            </button>
          )}

          {on && (
            <div className="space-y-2">
              <p className="flex items-center gap-2 text-accent font-medium"><BellRing className="w-4 h-4" /> Ativado neste aparelho</p>
              <div className="flex gap-2">
                <button onClick={() => sendTest()} disabled={busy} className="btn-secondary flex-1 h-11 inline-flex items-center justify-center gap-2">
                  <Send className="w-4 h-4" /> Enviar teste
                </button>
                <button onClick={disable} disabled={busy} className="btn-secondary flex-1 h-11 inline-flex items-center justify-center gap-2">
                  <BellOff className="w-4 h-4" /> Desativar
                </button>
              </div>
            </div>
          )}

          <p className="text-xs text-text-secondary">Vale para este aparelho. Para receber no celular e no computador, ative em cada um.</p>
        </div>
      </Modal>
    </>
  );
}
