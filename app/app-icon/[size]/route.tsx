import { ImageResponse } from 'next/og';

// Ícone do app (instalação no celular): carteira escura sobre o verde-limão da marca.
// Tamanhos usados pelo manifest e pelo iPhone; o desenho fica dentro da área segura dos ícones "maskable".
const SIZES = new Set([180, 192, 512]);

export async function GET(_req: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size: raw } = await params;
  const size = Number(raw);
  if (!SIZES.has(size)) return new Response('Tamanho não suportado', { status: 404 });
  const glyph = Math.round(size * 0.5);

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#D7FF3C' }}>
        <svg width={glyph} height={glyph} viewBox="0 0 24 24" fill="none" stroke="#16181A" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
          <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
        </svg>
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': 'public, max-age=86400, immutable' } }
  );
}
