'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}

export default function Modal({ isOpen, onClose, title, children, maxWidth = 'max-w-md' }: ModalProps) {
  useEffect(() => {
    // Fechada não mexe na rolagem: outra janela pode estar aberta na mesma tela
    if (!isOpen) return;
    document.body.style.overflow = 'hidden';
    // Esc fecha a janela
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  // Renderiza direto no <body>: dentro do topo fixo (com blur) a janela ficava presa e cortada no celular
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/75 backdrop-blur-md"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 15 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 15 }}
            className={`relative w-full ${maxWidth} bg-panel/90 border border-white/[0.06] rounded-3xl shadow-[0_24px_60px_-15px_rgba(0,0,0,0.9)] overflow-hidden backdrop-blur-2xl`}
          >
            <div className="flex items-center justify-between p-6 border-b border-white/[0.04] bg-panel/30 backdrop-blur-md sticky top-0 z-10">
              <h3 className="text-xl font-display font-black tracking-tight text-white">{title}</h3>
              <button 
                onClick={onClose}
                aria-label="Fechar"
                className="p-2 hover:bg-white/5 rounded-xl text-text-secondary hover:text-white transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 max-h-[80vh] overflow-y-auto custom-scrollbar">
              {children}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
