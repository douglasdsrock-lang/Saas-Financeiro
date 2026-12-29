import { ImageResponse } from 'next/og';

// Ícone pequeno da barra de notificações do Android: só a silhueta branca sobre fundo transparente
// (o Android pinta esse ícone de uma cor só; um quadrado colorido vira um bloco sem desenho).
export async function GET() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg width={80} height={80} viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
          <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
        </svg>
      </div>
    ),
    { width: 96, height: 96, headers: { 'Cache-Control': 'public, max-age=86400, immutable' } }
  );
}
