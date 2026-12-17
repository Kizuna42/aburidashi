import type { Dict } from '../../i18n';
import { useT } from '../../i18n';
import { cancelFile, removeFile, retryFile } from '../../state/scan';
import type { FileEntry } from '../../state/store';
import { Icon } from '../components/Icon';
import { cleanErrorDetail } from './errorDetail';

type Stage = 'read' | 'hash' | 'parse' | 'render' | 'analyze';
const STAGES: readonly Stage[] = ['read', 'hash', 'parse', 'render', 'analyze'];

export function ScanProgressView({ entry }: { entry: FileEntry }) {
  const t = useT();
  const p = entry.progress;
  const stages = entry.kind && entry.kind !== 'pdf' ? STAGES.filter((s) => s !== 'render') : STAGES;
  const currentIndex = p ? stages.indexOf(p.stage as Stage) : -1;
  const pageRatio = p?.page !== undefined && p.pages ? Math.min(1, p.page / p.pages) : null;
  return (
    <div class="scan-state scan-state--progress" role="status">
      <div class="scan-state__sheet" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <div class="scan-state__heat" />
      </div>
      <p class="scan-state__title">{t.result.scanningOf(entry.name)}</p>
      <ol class="stages">
        {stages.map((s, i) => (
          <li
            key={s}
            class={
              i < currentIndex ? 'stage is-done' : i === currentIndex ? 'stage is-current' : 'stage'
            }
            aria-current={i === currentIndex ? 'step' : undefined}
          >
            {i < currentIndex && <Icon name="check" size={14} />}
            {t.progress[s]}
          </li>
        ))}
      </ol>
      {pageRatio !== null && p?.page !== undefined && p.pages !== undefined && (
        <div class="scan-state__pages">
          <progress max={p.pages} value={p.page} aria-label={t.progress.render} />
          <span>{t.progress.pageOf(p.page, p.pages)}</span>
        </div>
      )}
      <button type="button" class="btn btn--ghost btn--small" onClick={() => cancelFile(entry.id)}>
        {t.result.cancel}
      </button>
    </div>
  );
}

export function errorMessage(code: string, t: Dict): string {
  switch (code) {
    case 'too-large':
    case 'tooLarge':
      return t.errors.tooLarge;
    case 'unsupported':
      return t.errors.unsupported;
    case 'encrypted':
      return t.errors.encrypted;
    case 'read':
      return t.errors.read;
    case 'parse-failed':
      return t.errors.parseFailed;
    case 'aborted':
      return t.errors.aborted;
    case 'sample':
      return t.errors.sample;
    case 'empty':
      return t.drop.empty;
    default:
      return t.errors.generic;
  }
}

const FINAL = new Set(['unsupported', 'encrypted', 'empty', 'too-large', 'tooLarge']);

export function ScanErrorView({ entry }: { entry: FileEntry }) {
  const t = useT();
  const code = entry.error?.code ?? 'generic';
  const detail = entry.error?.detail ? cleanErrorDetail(entry.error.detail) : '';
  return (
    <div class="scan-state scan-state--error" role="alert">
      <Icon name="alert" size={28} />
      <h2 class="scan-state__title">{t.result.errorTitle}</h2>
      <p>{errorMessage(code, t)}</p>
      {detail && (
        // The parser's own message is English and technical: kept, but folded away under the translated cause.
        <details class="scan-state__detail">
          <summary>{t.result.technicalDetail}</summary>
          <code lang="en">{detail}</code>
        </details>
      )}
      <div class="scan-state__actions">
        {!FINAL.has(code) && (
          <button
            type="button"
            class="btn btn--primary btn--small"
            onClick={() => retryFile(entry.id)}
          >
            <Icon name="replay" size={16} />
            {t.result.retry}
          </button>
        )}
        <button
          type="button"
          class="btn btn--ghost btn--small"
          onClick={() => removeFile(entry.id)}
        >
          <Icon name="x" size={16} />
          {t.result.remove(entry.name)}
        </button>
      </div>
    </div>
  );
}
