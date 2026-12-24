'use client';

import React, { useEffect, useState } from 'react';
import { Download, CheckCircle2, Smartphone } from 'lucide-react';
import Modal from '@/components/ui/modal';
import { cn } from '@/lib/utils';

// O Chrome avisa uma vez que o app pode ser instalado; guardamos o aviso logo ao carregar a página.
let deferredPrompt: any = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e;
    listeners.forEach(fn => fn());
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    listeners.forEach(fn => fn());
  });
  // O service worker precisa estar registrado para o app ser instalável e receber notificações.
  if ('serviceWorker' in navigator) {
    // O app hidrata depois do "load", então registra na hora
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }
}

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;

type Variant = 'sidebar' | 'icon';

/** Botão "Instalar app": abre o pedido de instalação do navegador ou mostra como instalar. */
export default function InstallButton({ variant = 'sidebar', collapsed = false }: { variant?: Variant; collapsed?: boolean }) {
  const [installed, setInstalled] = useState(false);
  const [canPrompt, setCanPrompt] = useState(false);
  const [help, setHelp] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const sync = () => { setCanPrompt(!!deferredPrompt); setInstalled(isStandalone()); };
    setIos(isIos());
    sync();
    listeners.add(sync);
    return () => { listeners.delete(sync); };
  }, []);

  // Já está aberto como app instalado: o botão some
  if (installed) return null;

  const install = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice.catch(() => null);
      if (choice?.outcome === 'accepted') deferredPrompt = null;
      setCanPrompt(!!deferredPrompt);
      return;
    }
    setHelp(true);
  };

  const label = 'Instalar app';
  const trigger = variant === 'icon' ? (
    <button onClick={install} className="w-10 h-10 rounded-full text-text-secondary hover:text-foreground flex items-center justify-center cursor-pointer" aria-label={label} title={label}>
      <Download className="w-5 h-5" />
    </button>
  ) : (
    <button
      onClick={install}
      title={collapsed ? label : undefined}
      aria-label={label}
      className={cn(
        'flex items-center rounded-full text-sm text-text-secondary hover:text-foreground hover:bg-white/[0.05] transition-colors cursor-pointer',
        collapsed ? 'justify-center w-12 h-12 mx-auto' : 'gap-2.5 px-4 py-2.5'
      )}
    >
      <Download className={cn('w-4 h-4 shrink-0', canPrompt && 'text-accent')} />
      {!collapsed && <span>{label}</span>}
    </button>
  );

  return (
    <>
      {trigger}
      <Modal isOpen={help} onClose={() => setHelp(false)} title="Instalar o app">
        <div className="space-y-4 text-sm">
          <p className="text-text-secondary">Instalado, o Financeiro ganha ícone na tela inicial, abre em tela cheia e recebe as notificações como um app.</p>
          {ios ? (
            <div className="rounded-xl border border-white/[0.12] p-3 flex gap-3">
              <Smartphone className="w-5 h-5 shrink-0 text-accent" />
              <p>No Safari, toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</p>
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.12] p-3 flex gap-3">
              <Smartphone className="w-5 h-5 shrink-0 text-accent" />
              <p>
                No Chrome do celular, toque no menu <b>⋮</b> e depois em <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>).
                No computador, clique no ícone de instalar na barra de endereço.
              </p>
            </div>
          )}
          <p className="text-xs text-text-secondary flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" /> Depois de instalar, abra pelo ícone e ative as notificações.</p>
        </div>
      </Modal>
    </>
  );
}
