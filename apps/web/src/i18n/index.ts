import { computed } from '@preact/signals';
import { lang } from '../state/store';
import { en } from './en';
import { ja } from './ja';
import type { Dict } from './types';

export {
  formatBytes,
  formatCoverageDetail,
  formatEvidence,
  formatLocation,
  formatNumber,
  formatPart,
  formatPercent,
  isBodyPart,
} from './format';
export type { CoverageMark, Dict, FormatColumn, ProseSection, Rich } from './types';

export const dictionaries: Readonly<Record<Dict['lang'], Dict>> = { ja, en };

export const dict = computed<Dict>(() => dictionaries[lang.value]);

/** The active dictionary. Reading it inside a component subscribes the component to language changes. */
export function useT(): Dict {
  return dict.value;
}
