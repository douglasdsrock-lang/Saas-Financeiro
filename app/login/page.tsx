'use client';

import React, { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import { Wallet, AlertCircle, Eye, EyeOff } from 'lucide-react';
import { toast } from '@/components/toast';

export default function LoginPage() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSignUp, setIsSignUp] = useState(false);
  const router = useRouter();


  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Supabase não inicializado. Verifique as configurações.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (isSignUp) {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/dashboard`
          }
        });
        if (error) throw error;
        toast.success('Verifique seu e-mail para confirmar o cadastro!');
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password
        });
        if (error) throw error;
        router.push('/dashboard');
      }
    } catch (error: any) {
      console.error('Auth error:', error);
      let message = 'Erro ao processar autenticação.';
      if (error.message === 'Invalid login credentials') {
        message = 'E-mail ou senha incorretos. Por favor, verifique seus dados ou cadastre-se.';
      } else if (error.message === 'Email not confirmed') {
        message = 'E-mail não confirmado. Por favor, verifique sua caixa de entrada.';
      } else if (/failed to fetch|network|load failed/i.test(String(error.message))) {
        message = 'Não foi possível conectar ao servidor. Verifique sua internet ou se o projeto do Supabase não está pausado.';
      } else {
        message = error.message || message;
      }
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6 relative overflow-hidden">
      {/* Background glow specific to login */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[500px] bg-accent/5 rounded-full blur-[120px] pointer-events-none z-0" />
      
      <div className="max-w-md w-full relative z-10 backdrop-blur-xl bg-panel/30 border border-white/[0.04] rounded-3xl p-8 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.5)] space-y-8">
        <div className="text-center space-y-4">
          <div className="w-16 h-16 bg-accent rounded-2xl flex items-center justify-center mx-auto text-on-accent mb-4 shadow-lg shadow-accent/20 relative group hover:scale-105 transition-all">
            <Wallet className="w-8 h-8" />
            <div className="absolute inset-0 rounded-2xl bg-accent/20 blur-md opacity-20 group-hover:opacity-40 transition-opacity pointer-events-none" />
          </div>
          <h1 className="text-3xl font-display font-black tracking-tight bg-gradient-to-r from-white to-neutral-400 bg-clip-text text-transparent">SaaS Financeiro</h1>
          <p className="text-text-secondary text-sm">Gerencie suas finanças de forma inteligente e simples.</p>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/20 p-4 rounded-2xl flex items-center gap-3 text-red-400 text-sm animate-in fade-in slide-in-from-top-2">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <p className="font-medium">{error}</p>
          </div>
        )}

        <form onSubmit={handleAuth} className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-bold text-text-secondary tracking-wider uppercase ml-1">E-mail</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input-field"
              placeholder="seu@email.com"
              required
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-bold text-text-secondary tracking-wider uppercase ml-1">Senha</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-field !pr-12 [&::-ms-reveal]:hidden"
                placeholder="••••••••"
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(v => !v)}
                aria-label={showPassword ? 'Esconder senha' : 'Mostrar senha'}
                title={showPassword ? 'Esconder senha' : 'Mostrar senha'}
                className="absolute inset-y-0 right-0 w-12 flex items-center justify-center text-text-secondary hover:text-foreground transition-colors cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full btn-primary py-3.5 mt-4 text-sm font-semibold tracking-wide uppercase cursor-pointer"
          >
            {loading ? 'Processando...' : isSignUp ? 'Criar Conta' : 'Entrar'}
          </button>
        </form>

        <div className="text-center">
          <button
            onClick={() => setIsSignUp(!isSignUp)}
            className="text-accent/95 hover:text-accent font-semibold text-sm hover:underline cursor-pointer transition-all"
          >
            {isSignUp ? 'Já tem uma conta? Entre aqui' : 'Não tem uma conta? Cadastre-se'}
          </button>
        </div>

        <div className="border-t border-white/[0.04] pt-4">
          <p className="text-center text-[10px] leading-relaxed text-text-secondary max-w-[280px] mx-auto">
            Ao entrar, você concorda com nossos Termos de Uso e Política de Privacidade.
          </p>
        </div>
      </div>
    </div>
  );
}
