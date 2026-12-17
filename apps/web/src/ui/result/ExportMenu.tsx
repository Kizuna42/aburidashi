import type { ScanResult } from '@aburidashi/core';
import { useSignal } from '@preact/signals';
import { useId, useRef } from 'preact/hooks';
import { useT } from '../../i18n';
import { lang, redact } from '../../state/store';
import { Icon } from '../components/Icon';
import { useAnchoredPopover } from '../components/popover';

type DownloadModule = typeof import('./download');
let downloadModule: Promise<DownloadModule> | undefined;

/** The report builder (zod schema, Markdown writer) loads on first export so the entry chunk stays light. */
function loadDownload(): Promise<DownloadModule> {
  downloadModule ??= import('./download').catch((e: unknown) => {
    downloadModule = undefined;
    throw e;
  });
  return downloadModule;
}

/** Starts the download early (hover or focus on the trigger) so a click rarely waits for it. */
function prefetchDownload(): void {
  void loadDownload().catch(() => {});
}

export function ExportMenu({ result }: { result: ScanResult }) {
  const t = useT();
  const id = useId().replace(/:/g, '');
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const error = useSignal(false);
  useAnchoredPopover(trigger, panel, 'end');

  const run = async (format: 'json' | 'md') => {
    const opts = { redact: redact.value, lang: lang.value };
    try {
      const { downloadReport } = await loadDownload();
      downloadReport(result, format, opts);
      error.value = false;
      panel.current?.hidePopover();
    } catch {
      error.value = true;
    }
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        class="btn btn--primary"
        popovertarget={`${id}-export`}
        onPointerEnter={prefetchDownload}
        onFocus={prefetchDownload}
      >
        <Icon name="download" />
        {t.exportMenu.button}
        <Icon name="down" size={14} />
      </button>
      <div ref={panel} id={`${id}-export`} popover="auto" class="popover export-menu">
        <button type="button" class="export-menu__item" onClick={() => void run('json')}>
          <span class="export-menu__ext">JSON</span>
          <span>
            <strong>{t.exportMenu.json}</strong>
            <small>{t.exportMenu.jsonHint}</small>
          </span>
        </button>
        <button type="button" class="export-menu__item" onClick={() => void run('md')}>
          <span class="export-menu__ext">MD</span>
          <span>
            <strong>{t.exportMenu.markdown}</strong>
            <small>{t.exportMenu.markdownHint}</small>
          </span>
        </button>
        <label class="switch">
          <input
            type="checkbox"
            role="switch"
            aria-checked={redact.value}
            checked={redact.value}
            onChange={(e) => (redact.value = (e.currentTarget as HTMLInputElement).checked)}
          />
          <span class="switch__track" aria-hidden="true" />
          <span>
            <strong>{t.exportMenu.redact}</strong>
            <small>{t.exportMenu.redactHint}</small>
          </span>
        </label>
        {error.value && (
          <p class="export-menu__error" role="alert">
            {t.exportMenu.failed}
          </p>
        )}
      </div>
    </>
  );
}
