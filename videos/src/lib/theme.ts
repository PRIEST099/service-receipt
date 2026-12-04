import { continueRender, delayRender, staticFile } from 'remotion';

// Inter and JetBrains Mono (SIL Open Font License), bundled in public/fonts as the same Latin variable woff2 files
// @remotion/google-fonts fetches, so a render never depends on the network.
export const fontFamily = 'Inter';
export const monoFamily = 'JetBrains Mono';
if (typeof document !== 'undefined' && typeof FontFace !== 'undefined') {
  const handle = delayRender('Loading bundled fonts');
  const faces = [
    new FontFace(fontFamily, `url(${staticFile('fonts/inter-latin.woff2')}) format('woff2')`, { weight: '100 900', style: 'normal' }),
    new FontFace(monoFamily, `url(${staticFile('fonts/jetbrainsmono-latin.woff2')}) format('woff2')`, { weight: '100 800', style: 'normal' }),
  ];
  Promise.all(faces.map((f) => f.load()))
    .then((loaded) => loaded.forEach((f) => document.fonts.add(f)))
    .catch((e) => console.error('font load failed', e))
    .finally(() => continueRender(handle));
}

export const C = {
  bg0: '#070D1C',
  bg1: '#0E1A36',
  card: 'rgba(255,255,255,0.06)',
  cardSolid: '#121E3B',
  line: 'rgba(255,255,255,0.12)',
  text: '#F4F7FF',
  sub: '#A9B6D3',
  dim: '#6B7A9C',
  blue: '#4C9AFF',
  blueDeep: '#0C66E4',
  green: '#2ECC8F',
  amber: '#FFB547',
  red: '#FF5C5C',
  purple: '#9F8FEF',
  teal: '#3CD6D6',
  paper: '#FBFAF6',
  ink: '#1D2433',
};

export interface Accent {
  main: string;
  glow: string;
}

export const ACCENT: Record<'sr' | 'adv', Accent> = {
  sr: { main: C.green, glow: 'rgba(46,204,143,0.35)' },
  adv: { main: C.purple, glow: 'rgba(159,143,239,0.35)' },
};
