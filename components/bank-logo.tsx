'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import { bankColor, bankInk, bankLogoSrc, findBrazilBank } from '@/lib/banks';

/**
 * Isotipo do banco num círculo branco (os logos são coloridos e somem no fundo escuro).
 * Banco fora da lista: círculo na cor do banco com a inicial.
 */
export default function BankLogo({
  name,
  color,
  size = 40,
  className,
}: {
  name?: string | null;
  color?: string | null;
  size?: number;
  className?: string;
}) {
  const bank = findBrazilBank(name);
  if (bank) {
    return (
      <span
        className={cn('rounded-full bg-white flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-black/5', className)}
        style={{ width: size, height: size }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={bankLogoSrc(bank)} alt={bank.name} className="w-[68%] h-[68%] object-contain" draggable={false} />
      </span>
    );
  }
  const bg = bankColor(name, color);
  return (
    <span
      className={cn('rounded-full flex items-center justify-center shrink-0 font-bold', className)}
      style={{ width: size, height: size, backgroundColor: bg, color: bankInk(bg), fontSize: Math.max(9, Math.round(size * 0.36)) }}
    >
      {(name || '?').trim().charAt(0).toUpperCase()}
    </span>
  );
}
