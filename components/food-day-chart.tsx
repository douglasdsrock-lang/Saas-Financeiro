'use client';

import React, { useRef, useState } from 'react';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MAX_ITEMS = 3;

interface Item { id: string; description: string; amount: number; date: string }

/** Gasto por dia do ciclo: uma bolinha por dia com compra. Passar o mouse, tocar ou focar abre o detalhe do dia. */
export default function FoodDayChart({ items, start, end, today }: { items: Item[]; start: Date; end: Date; today: Date }) {
  const plotRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);

  const span = differenceInCalendarDays(end, start);
  const x = (day: number) => 2 + (day / span) * 96;
  const byDay = new Map<string, Item[]>();
  for (const i of items) {
    const key = i.date.slice(0, 10);
    byDay.set(key, [...(byDay.get(key) ?? []), i]);
  }
  const days = Array.from(byDay, ([date, list]) => ({
    date,
    list: [...list].sort((a, b) => b.amount - a.amount),
    total: list.reduce((sum, i) => sum + i.amount, 0),
    x: x(differenceInCalendarDays(parseISO(date), start)),
  })).sort((a, b) => a.date.localeCompare(b.date));
  const max = Math.max(1, ...days.map(d => d.total));
  const y = (total: number) => 8 + (total / max) * 84;
  const todayOffset = differenceInCalendarDays(today, start);
  const showToday = todayOffset >= 0 && todayOffset <= span;
  const open = days.find(d => d.date === active);

  // Bolinha pequena, alvo grande: vale o dia com compra mais perto do ponteiro
  const pick = (clientX: number) => {
    const box = plotRef.current?.getBoundingClientRect();
    if (!box || !days.length) return;
    const pos = ((clientX - box.left) / box.width) * 100;
    setActive(days.reduce((best, d) => (Math.abs(d.x - pos) < Math.abs(best.x - pos) ? d : best)).date);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={plotRef}
        className="relative h-[112px] border-b border-white/[0.12]"
        onPointerMove={e => pick(e.clientX)}
        onPointerDown={e => pick(e.clientX)}
        onPointerLeave={e => { if (e.pointerType === 'mouse') setActive(null); }}
      >
        {showToday && <span className="absolute inset-y-0 border-l border-dashed border-white/[0.18]" style={{ left: `${x(todayOffset)}%` }} />}
        {days.map(d => (
          <React.Fragment key={d.date}>
            <span
              className={`absolute bottom-0 w-0.5 -translate-x-1/2 ${d.date === active ? 'bg-accent' : 'bg-accent/30'}`}
              style={{ left: `${d.x}%`, height: `${y(d.total)}%` }}
            />
            <button
              type="button"
              onFocus={() => setActive(d.date)}
              onBlur={() => setActive(null)}
              aria-label={`${format(parseISO(d.date), 'dd/MM')}: ${brl(d.total)}, ${d.list.map(i => `${i.description} ${brl(i.amount)}`).join(', ')}`}
              className={`absolute w-3 h-3 -translate-x-1/2 translate-y-1/2 rounded-full bg-accent ring-2 ring-panel transition-transform cursor-pointer ${d.date === active ? 'scale-150' : ''}`}
              style={{ left: `${d.x}%`, bottom: `${y(d.total)}%` }}
            />
          </React.Fragment>
        ))}
        {open && (
          <div
            role="status"
            className="pointer-events-none absolute bottom-0 z-10 w-[205px] rounded-xl border border-white/[0.14] bg-panel px-3 py-2 shadow-xl flex flex-col gap-1 text-xs"
            // Ao lado da bolinha, para não cobrir o valor disponível logo acima
            style={open.x < 50
              ? { left: `min(calc(${open.x}% + 14px), calc(100% - 205px))` }
              : { right: `min(calc(${100 - open.x}% + 14px), calc(100% - 205px))` }}
          >
            <div className="flex justify-between gap-3 text-sm">
              <span className="text-text-secondary">{format(parseISO(open.date), 'dd/MM')}</span>
              <span className="font-semibold">{brl(open.total)}</span>
            </div>
            {open.list.slice(0, MAX_ITEMS).map(i => (
              <div key={i.id} className="flex justify-between gap-3">
                <span className="truncate text-text-secondary">{i.description}</span>
                <span className="shrink-0">{brl(i.amount)}</span>
              </div>
            ))}
            {open.list.length > MAX_ITEMS && <span className="text-text-secondary">e mais {open.list.length - MAX_ITEMS}</span>}
          </div>
        )}
      </div>
      <div className="relative h-4 text-[11px] text-text-secondary">
        <span className="absolute left-0">{format(start, 'dd/MM')}</span>
        {showToday && todayOffset > 4 && todayOffset < span - 4 && (
          <span className="absolute -translate-x-1/2" style={{ left: `${x(todayOffset)}%` }}>hoje</span>
        )}
        <span className="absolute right-0">{format(end, 'dd/MM')}</span>
      </div>
    </div>
  );
}
