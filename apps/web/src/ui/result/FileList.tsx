import type { FileKind } from '@aburidashi/core';
import { useRef } from 'preact/hooks';
import { useT } from '../../i18n';
import { addLocalFiles, removeFile, setActiveFile } from '../../state/scan';
import { coverageGaps } from '../../state/scanLimits';
import { activeFileId, dropNotice, type FileEntry, files } from '../../state/store';
import { Icon } from '../components/Icon';
import { SeverityGlyph } from '../components/SeverityMark';
import { ACCEPT } from '../home/DropZone';
import { KindBadge } from '../home/SampleGallery';

const EXT: Readonly<Record<string, FileKind>> = {
  pdf: 'pdf',
  docx: 'docx',
  html: 'html',
  htm: 'html',
  md: 'md',
  markdown: 'md',
  txt: 'txt',
};

export function kindOf(entry: FileEntry): string {
  if (entry.kind) return entry.kind;
  return EXT[entry.name.split('.').pop()?.toLowerCase() ?? ''] ?? 'file';
}

function Status({ entry }: { entry: FileEntry }) {
  const t = useT();
  if (entry.status === 'queued') return <span class="file-item__status">{t.result.queued}</span>;
  if (entry.status === 'error')
    return (
      <span class="file-item__status file-item__status--error" title={t.result.errorTitle}>
        <Icon name="alert" size={14} />
        <span>{t.result.errorShort}</span>
      </span>
    );
  if (entry.status === 'scanning') {
    const p = entry.progress;
    return (
      <span class="file-item__status file-item__status--busy">
        <span class="spinner" aria-hidden="true" />
        {p ? t.progress[p.stage] : t.result.queued}
        {p?.page !== undefined && p.pages ? ` · ${t.progress.pageOf(p.page, p.pages)}` : ''}
      </span>
    );
  }
  const counts = entry.result?.summary.counts;
  if (!counts) return null;
  const top = (['critical', 'high', 'medium'] as const).filter((s) => counts[s] > 0);
  if (top.length === 0 && entry.result && coverageGaps(entry.result.coverage).length > 0)
    return (
      <span class="file-item__status file-item__status--partial">
        <Icon name="info" size={14} />
        <span>{t.summary.partialPhrase}</span>
      </span>
    );
  return (
    <span class="file-item__status">
      {top.length === 0
        ? t.summary.noFindingsPhrase
        : top.map((s) => (
            <span key={s} class={`mini-count mini-count--${s}`}>
              <SeverityGlyph severity={s} size={9} />
              <span class="sr-only">{t.severity[s]}</span>
              {counts[s]}
            </span>
          ))}
    </span>
  );
}

export function FileList() {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const active = activeFileId.value;
  return (
    <nav class="files" aria-label={t.result.files}>
      <h2 class="files__title">{t.result.files}</h2>
      <ul class="files__list">
        {files.value.map((f) => (
          <li key={f.id} class={f.id === active ? `file-item is-active` : 'file-item'}>
            <button
              type="button"
              class="file-item__main"
              aria-current={f.id === active ? 'true' : undefined}
              onClick={() => setActiveFile(f.id)}
            >
              <KindBadge kind={kindOf(f)} />
              <span class="file-item__text">
                <span class="file-item__name" title={f.name}>
                  {f.name}
                </span>
                <Status entry={f} />
              </span>
            </button>
            <button
              type="button"
              class="icon-btn file-item__remove"
              aria-label={t.result.remove(f.name)}
              title={t.result.remove(f.name)}
              onClick={() => removeFile(f.id)}
            >
              <Icon name="x" size={16} />
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        class="btn btn--ghost btn--small files__add"
        onClick={() => input.current?.click()}
      >
        <Icon name="plus" size={16} />
        {t.result.addMore}
      </button>
      <input
        ref={input}
        class="sr-only"
        type="file"
        multiple
        accept={ACCEPT}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const el = e.currentTarget as HTMLInputElement;
          addLocalFiles(Array.from(el.files ?? []));
          el.value = '';
        }}
      />
      {dropNotice.value && (
        <p class="files__notice" role="alert">
          {dropNotice.value}
        </p>
      )}
    </nav>
  );
}
