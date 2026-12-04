import type { GradientPreset } from '@/state/schema';

/**
 * Background presets are user content, so their swatch values live here rather
 * than in a component. The palette is deliberately desaturated: the video being
 * edited should be the most colourful surface on screen.
 */
export interface BackgroundPreset {
  name: string;
  from: string;
  to: string;
  angle: number;
  motion?: GradientPreset;
}

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  { name: 'Sage', from: '#0e2a24', to: '#070b12', angle: 135 },
  { name: 'Aurora', from: '#12303a', to: '#1a1b2e', angle: 120, motion: 'aurora' },
  { name: 'Midnight', from: '#0b1e3a', to: '#05070a', angle: 160 },
  { name: 'Peach', from: '#3a241b', to: '#15100d', angle: 135 },
  { name: 'Ocean', from: '#0c2c3f', to: '#062024', angle: 145, motion: 'waves' },
  { name: 'Orchid', from: '#2a1d38', to: '#0b1020', angle: 120, motion: 'mesh' },
  { name: 'Ember', from: '#351a16', to: '#0c0a09', angle: 150, motion: 'plasma' },
  { name: 'Graphite', from: '#1f231f', to: '#05070a', angle: 135 },
];
