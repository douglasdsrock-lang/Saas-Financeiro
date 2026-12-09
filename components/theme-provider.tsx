'use client';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'theme';

/*
  Roda no <head> antes da página pintar, para não piscar no tema errado.
  Mantenha em sincronia com STORAGE_KEY.
*/
export const themeInitScript = `(function(){try{var t=localStorage.getItem('${STORAGE_KEY}');document.documentElement.setAttribute('data-theme',t==='light'?'light':'dark');}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

const ThemeContext = createContext<{ theme: Theme; toggleTheme: () => void }>({
  theme: 'dark',
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    const current = document.documentElement.getAttribute('data-theme');
    if (current === 'light') setTheme('light');
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem(STORAGE_KEY, next); } catch {}
      return next;
    });
  }, []);

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

/* Cores dos gráficos (SVG não lê variáveis CSS nos atributos, então vêm daqui) */
export function useChartColors() {
  const { theme } = useTheme();
  return theme === 'light'
    ? {
        accent: '#A6CE00',
        accentSoft: '#C9E86A',
        accentLine: '#6E8F00',
        text: '#16181A',
        textSecondary: '#5D6168',
        muted: '#B4B8BE',
        mutedStrong: '#7A7F86',
        grid: 'rgba(22,24,26,0.07)',
        refLine: 'rgba(22,24,26,0.28)',
        cursor: 'rgba(22,24,26,0.05)',
        surface: '#FFFFFF',
        tooltipBg: 'rgba(255,255,255,0.96)',
        tooltipBorder: 'rgba(22,24,26,0.12)',
        invest: '#3D7FE8',
        danger: '#E5484D',
      }
    : {
        accent: '#D7FF3C',
        accentSoft: '#D7FF3C',
        accentLine: '#D7FF3C',
        text: '#F4F5EF',
        textSecondary: '#A3A8B0',
        muted: '#5D6168',
        mutedStrong: '#A3A8B0',
        grid: 'rgba(255,255,255,0.06)',
        refLine: 'rgba(255,255,255,0.25)',
        cursor: 'rgba(255,255,255,0.03)',
        surface: '#16171C',
        tooltipBg: 'rgba(22,23,28,0.96)',
        tooltipBorder: 'rgba(255,255,255,0.12)',
        invest: '#5B9DFF',
        danger: '#FF5C5C',
      };
}
