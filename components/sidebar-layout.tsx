'use client';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  TrendingUp,
  TrendingDown,
  Wallet,
  LogOut,
  PlusCircle,
  LineChart,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
  Inbox
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/theme-provider';
import PushButton from '@/components/push-button';
import InstallButton from '@/components/install-button';

interface SidebarLayoutProps {
  children: React.ReactNode;
}

const menuItems = [
  { name: 'Visão geral', short: 'Início', icon: LayoutDashboard, path: '/dashboard' },
  { name: 'Entradas', short: 'Entradas', icon: TrendingUp, path: '/entradas' },
  { name: 'Saídas', short: 'Saídas', icon: TrendingDown, path: '/saidas' },
  { name: 'Revisar', short: 'Revisar', icon: Inbox, path: '/revisar', inbox: true },
  { name: 'Investimentos', short: 'Investir', icon: LineChart, path: '/investimentos', invest: true },
  { name: 'Cadastros', short: 'Cadastros', icon: PlusCircle, path: '/cadastros' },
];

function ThemeSwitch({ collapsed = false }: { collapsed?: boolean }) {
  const { theme, toggleTheme } = useTheme();
  const isLight = theme === 'light';
  const label = isLight ? 'Mudar para o modo escuro' : 'Mudar para o modo claro';

  if (collapsed) {
    return (
      <button
        onClick={toggleTheme}
        className="w-12 h-12 mx-auto rounded-full text-text-secondary hover:text-foreground hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer"
        aria-label={label}
        title={label}
      >
        {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
      </button>
    );
  }

  return (
    <button
      onClick={toggleTheme}
      role="switch"
      aria-checked={isLight}
      aria-label={label}
      className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-full text-sm text-text-secondary hover:text-foreground hover:bg-white/[0.05] transition-colors cursor-pointer"
    >
      <span className="flex items-center gap-2.5">
        {isLight ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        {isLight ? 'Modo claro' : 'Modo escuro'}
      </span>
      <span className={cn(
        'relative w-10 h-[22px] rounded-full transition-colors shrink-0',
        isLight ? 'bg-accent' : 'bg-white/[0.14]'
      )}>
        <span className={cn(
          'absolute top-[3px] w-4 h-4 rounded-full shadow transition-all',
          isLight ? 'left-[21px] bg-on-accent' : 'left-[3px] bg-foreground'
        )} />
      </span>
    </button>
  );
}

function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className={cn('bg-accent text-on-accent rounded-[10px] flex items-center justify-center shrink-0', compact ? 'w-8 h-8' : 'w-9 h-9')}>
        <Wallet className={compact ? 'w-4 h-4' : 'w-5 h-5'} />
      </div>
      <span className="font-display font-extrabold text-[19px] tracking-tight whitespace-nowrap">Financeiro</span>
    </div>
  );
}

export default function SidebarLayout({ children }: SidebarLayoutProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const pathname = usePathname();
  const { signOut, user } = useAuth();

  useEffect(() => {
    setIsMounted(true);
    if (localStorage.getItem('sidebar-collapsed') === 'true') setIsCollapsed(true);
  }, []);

  // Quantos lançamentos do banco esperam revisão (bolinha no menu)
  const [toReview, setToReview] = useState(0);
  useEffect(() => {
    if (!user) return;
    supabase.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('state', 'new')
      .then(({ count }: { count: number | null }) => setToReview(count ?? 0));
  }, [user, pathname]);

  const toggleCollapse = () => {
    setIsCollapsed(prev => {
      const next = !prev;
      localStorage.setItem('sidebar-collapsed', String(next));
      return next;
    });
  };

  const collapsed = isMounted && isCollapsed;
  const userName = user?.email?.split('@')[0] || 'Usuário';
  const initial = user?.email?.[0]?.toUpperCase() || 'U';

  return (
    <div className="min-h-screen flex">
      {/* Menu lateral (desktop) */}
      <aside className={cn(
        'hidden lg:flex print:!hidden flex-col h-screen sticky top-0 glass !border-y-0 !border-l-0 transition-all duration-300 shrink-0 overflow-y-auto py-7',
        collapsed ? 'w-20 px-3' : 'w-64 px-5'
      )}>
        <div className={cn('flex items-center mb-8', collapsed ? 'flex-col gap-4' : 'justify-between pl-1')}>
          {collapsed ? (
            <div className="w-9 h-9 bg-accent text-on-accent rounded-[10px] flex items-center justify-center"><Wallet className="w-5 h-5" /></div>
          ) : <Logo />}
          <button
            onClick={toggleCollapse}
            className="w-9 h-9 rounded-full text-text-secondary hover:text-foreground hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer"
            aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 flex flex-col gap-1">
          {menuItems.map((item) => {
            const isActive = pathname === item.path;
            return (
              <Link
                key={item.path}
                href={item.path}
                title={collapsed ? item.name : undefined}
                className={cn(
                  'flex items-center rounded-full text-sm transition-colors',
                  collapsed ? 'justify-center w-12 h-12 mx-auto' : 'gap-2.5 px-4 py-2.5',
                  isActive
                    ? 'bg-accent text-on-accent font-semibold'
                    : 'text-text-secondary font-medium hover:text-foreground hover:bg-white/[0.05]'
                )}
              >
                <span className="relative shrink-0">
                  <item.icon className={cn('w-4 h-4 shrink-0', !isActive && item.invest && 'text-invest')} />
                  {item.inbox && toReview > 0 && collapsed && <span className="absolute -top-1 -right-1.5 w-2 h-2 rounded-full bg-danger" />}
                </span>
                {!collapsed && <span className="flex-1">{item.name}</span>}
                {!collapsed && item.inbox && toReview > 0 && (
                  <span className={cn('min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center', isActive ? 'bg-on-accent text-accent' : 'bg-danger text-white')}>{toReview}</span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto pt-5 border-t border-white/[0.08] flex flex-col gap-2">
          <InstallButton collapsed={collapsed} />
          <PushButton variant="sidebar" collapsed={collapsed} />
          <ThemeSwitch collapsed={collapsed} />
          <div className={cn('flex items-center gap-3', collapsed ? 'justify-center' : 'px-2')} title={collapsed ? user?.email : undefined}>
            <div className="w-9 h-9 rounded-full bg-white/[0.06] border border-white/[0.12] flex items-center justify-center font-semibold text-sm shrink-0">
              {initial}
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{userName}</p>
                <p className="text-xs text-text-secondary truncate">{user?.email}</p>
              </div>
            )}
          </div>
          <button
            onClick={signOut}
            className={cn(
              'flex items-center rounded-full text-sm text-text-secondary hover:text-danger hover:bg-danger/[0.08] transition-colors cursor-pointer',
              collapsed ? 'justify-center w-12 h-12 mx-auto' : 'gap-2.5 px-4 py-2.5'
            )}
            aria-label="Sair da conta"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Sair da conta</span>}
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        {/* Topo (celular) */}
        <header className="lg:hidden print:hidden h-16 bg-background/90 backdrop-blur-lg border-b border-white/[0.08] flex items-center justify-between px-5 sticky top-0 z-40">
          <Logo compact />
          <div className="flex items-center gap-1">
          <InstallButton variant="icon" />
          <PushButton variant="icon" />
          <ThemeSwitch collapsed />
          <button
            onClick={signOut}
            className="w-10 h-10 rounded-full text-text-secondary hover:text-danger flex items-center justify-center cursor-pointer"
            aria-label="Sair da conta"
          >
            <LogOut className="w-5 h-5" />
          </button>
          </div>
        </header>

        <div className="px-5 py-6 pb-28 lg:px-7 lg:py-6 2xl:px-9 max-w-[2000px] mx-auto w-full">
          {children}
        </div>

        {/* Barra inferior (celular) */}
        <nav className="fixed bottom-0 left-0 right-0 lg:hidden print:hidden bg-background/95 backdrop-blur-xl border-t border-white/[0.08] z-50 px-2 flex items-center justify-around h-[72px]">
          {menuItems.map((item) => {
            const isActive = pathname === item.path;
            return (
              <Link
                key={item.path}
                href={item.path}
                className="flex flex-col items-center gap-1 text-[10px] font-semibold select-none min-w-[50px]"
              >
                <span className={cn(
                  'w-11 h-8 rounded-full flex items-center justify-center transition-colors',
                  isActive ? 'bg-accent text-on-accent' : item.invest ? 'text-invest' : 'text-text-secondary'
                )}>
                  <span className="relative">
                    <item.icon className="w-[18px] h-[18px]" />
                    {item.inbox && toReview > 0 && (
                      <span className="absolute -top-2 -right-3 min-w-4 h-4 px-1 rounded-full bg-danger text-white text-[9px] font-bold flex items-center justify-center">{toReview > 99 ? '99+' : toReview}</span>
                    )}
                  </span>
                </span>
                <span className={isActive ? 'text-foreground' : 'text-text-secondary'}>{item.short}</span>
              </Link>
            );
          })}
        </nav>
      </main>
    </div>
  );
}
