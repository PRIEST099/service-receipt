import { loadFont } from '@remotion/google-fonts/Inter';
import { loadFont as loadMono } from '@remotion/google-fonts/JetBrainsMono';

export const { fontFamily } = loadFont('normal', { weights: ['400', '500', '600', '700', '800'], subsets: ['latin'] });
export const { fontFamily: monoFamily } = loadMono('normal', { weights: ['400', '600'], subsets: ['latin'] });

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
