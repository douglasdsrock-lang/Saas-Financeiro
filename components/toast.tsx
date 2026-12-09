'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { cn } from '@/lib/utils';

// Avisos do app (substituem o alert() do navegador).
// Uso em qualquer lugar: toast.success('Salvo'), toast.error('Erro ao salvar: ...'), toast.info('...')

type ToastKind = 'success' | 'error' | 'info';
type ToastItem = { id: number; kind: ToastKind; message: string };

let nextId = 1;
const listeners = new Set<(t: ToastItem) => void>();

function emit(kind: ToastKind, message: string) {
  const item = { id: nextId++, kind, message };
  listeners.forEach(l => l(item));
}

export const toast = {
  success: (message: string) => emit('success', message),
  error: (message: string) => emit('error', message),
  info: (message: string) => emit('info', message),
};

const DURATION: Record<ToastKind, number> = { success: 3500, info: 4500, error: 7000 };

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const onToast = (t: ToastItem) => {
      setItems(prev => [...prev.slice(-3), t]);
      setTimeout(() => setItems(prev => prev.filter(i => i.id !== t.id)), DURATION[t.kind]);
    };
    listeners.add(onToast);
    return () => { listeners.delete(onToast); };
  }, []);

  const dismiss = (id: number) => setItems(prev => prev.filter(i => i.id !== id));

  return (
    <div
      className="fixed z-[200] bottom-24 lg:bottom-6 right-4 left-4 sm:left-auto sm:w-[380px] flex flex-col gap-2 pointer-events-none"
      role="region"
      aria-label="Avisos"
    >
      <AnimatePresence initial={false}>
        {items.map(t => {
          const Icon = t.kind === 'success' ? CheckCircle2 : t.kind === 'error' ? AlertCircle : Info;
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              role={t.kind === 'error' ? 'alert' : 'status'}
              className="pointer-events-auto glass !bg-panel/95 rounded-[16px] px-4 py-3 flex items-start gap-3 shadow-2xl"
            >
              <Icon
                className={cn(
                  'w-5 h-5 shrink-0 mt-0.5',
                  t.kind === 'success' && 'text-accent',
                  t.kind === 'error' && 'text-danger',
                  t.kind === 'info' && 'text-invest-text'
                )}
              />
              <p className="flex-1 text-sm leading-snug text-foreground">{t.message}</p>
              <button
                onClick={() => dismiss(t.id)}
                className="w-6 h-6 -mr-1 rounded-full flex items-center justify-center text-text-secondary hover:text-foreground hover:bg-white/[0.08] shrink-0 cursor-pointer"
                aria-label="Fechar aviso"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
