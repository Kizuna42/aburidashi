export { describeCoverage } from './coverageDetail';
export * from './docx';
export * from './html';
export { makeIdFactory } from './ids';
export * from './pdf';
export {
  instructionScore,
  isCanaryOnly,
  matchPhrases,
  normalizeForMatch,
  PHRASE_RULES,
} from './phrases';
export { type ReportV1, redactReport, reportToMarkdown, toReportV1 } from './report';
export { finalizeScan, summarize } from './scan';
export { type RateInput, type Rating, rate } from './severity';
export { scanTextLike } from './text';
export * from './types';
export * from './unicode';
export { ENGINE_VERSION } from './version';
export { visibleLine } from './visible';
