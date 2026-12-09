// Principais bancos do Brasil com a cor da marca de cada um.
// Isotipos em /public/banks/<id>.svg, do repositório público Tgentil/Bancos-em-SVG
// (as marcas pertencem aos respectivos bancos; usadas só para identificar o banco).
// `match` são trechos do nome usados para reconhecer um banco já cadastrado
// (ex.: "Inter Ale" → Inter), assim bancos antigos sem cor também ganham a cor certa.

export type BrazilBank = { id: string; name: string; color: string; match: string[] };

export const bankLogoSrc = (b: BrazilBank) => `/banks/${b.id}.svg`;

export const BRAZIL_BANKS: BrazilBank[] = [
  { id: 'nubank', name: 'Nubank', color: '#820AD1', match: ['nubank', 'nu bank', 'nu pagamentos', 'nu'] },
  { id: 'inter', name: 'Inter', color: '#FF7A00', match: ['inter'] },
  { id: 'itau', name: 'Itaú', color: '#EC7000', match: ['itau', 'itaú'] },
  { id: 'bradesco', name: 'Bradesco', color: '#CC092F', match: ['bradesco'] },
  { id: 'bb', name: 'Banco do Brasil', color: '#F8D117', match: ['banco do brasil', 'bb'] },
  { id: 'caixa', name: 'Caixa', color: '#005CA9', match: ['caixa economica', 'caixa'] },
  { id: 'santander', name: 'Santander', color: '#EC0000', match: ['santander'] },
  { id: 'c6', name: 'C6 Bank', color: '#4A4A4A', match: ['c6'] },
  { id: 'btg', name: 'BTG Pactual', color: '#1B3F8B', match: ['btg'] },
  { id: 'xp', name: 'XP', color: '#F5C400', match: ['xp', 'xp investimentos'] },
  { id: 'picpay', name: 'PicPay', color: '#21C25E', match: ['picpay'] },
  { id: 'mercadopago', name: 'Mercado Pago', color: '#00B1EA', match: ['mercado pago', 'mercadopago'] },
  { id: 'sicoob', name: 'Sicoob', color: '#00AE9D', match: ['sicoob'] },
  { id: 'sicredi', name: 'Sicredi', color: '#3FA110', match: ['sicredi'] },
];

const norm = (s: string) =>
  ` ${s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** Acha o banco da lista pelo nome cadastrado (ex.: "Nubank Ale" → Nubank). Compara palavras inteiras. */
export function findBrazilBank(name?: string | null): BrazilBank | undefined {
  if (!name) return undefined;
  const n = norm(name);
  return BRAZIL_BANKS.find(b => b.match.some(m => n.includes(norm(m))));
}

const isHex = (c?: string | null) => !!c && /^#?[0-9a-fA-F]{3,8}$/.test(c);

/** Cor do banco: a cor salva, se houver; senão a da marca reconhecida pelo nome. */
export function bankColor(name?: string | null, savedColor?: string | null, fallback = '#5D6168'): string {
  if (isHex(savedColor)) return savedColor!.startsWith('#') ? savedColor! : `#${savedColor}`;
  return findBrazilBank(name)?.color || fallback;
}

/** Cor do texto em cima da cor do banco: escuro em cores claras (Banco do Brasil, XP), branco nas demais. */
export function bankInk(color: string): string {
  const hex = color.replace('#', '');
  const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.6 ? '#16181A' : '#FFFFFF';
}
