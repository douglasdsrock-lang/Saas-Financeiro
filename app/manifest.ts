import type { MetadataRoute } from 'next';

// Permite instalar o app na tela inicial do celular (e no computador)
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SaaS Financeiro',
    short_name: 'Financeiro',
    description: 'Gestão financeira inteligente',
    lang: 'pt-BR',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0B0B0F',
    theme_color: '#0B0B0F',
    icons: [
      { src: '/app-icon/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/app-icon/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/app-icon/512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
