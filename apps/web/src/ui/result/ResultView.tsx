import { useT } from '../../i18n';
import { clearAll } from '../../state/scan';
import { activeFile } from '../../state/store';
import { Icon } from '../components/Icon';
import { AiEyePane } from './AiEyePane';
import { ExportMenu } from './ExportMenu';
import { FileList } from './FileList';
import { FindingsList } from './FindingsList';
import { ScanErrorView, ScanProgressView } from './ScanState';
import { SummaryPanel } from './SummaryPanel';
import { XRayViewer } from './XRayViewer';

export function ResultView() {
  const t = useT();
  const entry = activeFile.value;
  const result = entry?.status === 'done' ? entry.result : undefined;
  return (
    <div class="result">
      <div class="result__bar">
        <div class="result__title">
          <p class="kicker">{t.result.heading}</p>
          <h1 id="page-title" tabIndex={-1}>
            {entry?.name ?? t.result.heading}
          </h1>
        </div>
        <div class="result__actions">
          {result && <ExportMenu result={result} />}
          <button type="button" class="btn btn--ghost" onClick={clearAll}>
            <Icon name="upload" />
            {t.result.newScan}
          </button>
        </div>
      </div>
      <div class={result ? 'result__grid' : 'result__grid result__grid--pending'}>
        <div class="result__files">
          <FileList />
        </div>
        {result ? (
          <>
            <div class="result__main">
              <XRayViewer key={entry?.id} result={result} />
            </div>
            <aside class="result__side" aria-label={t.summary.title}>
              <SummaryPanel result={result} />
              <FindingsList key={entry?.id} findings={result.findings} />
            </aside>
            <div class="result__ai">
              <AiEyePane key={entry?.id} result={result} />
            </div>
          </>
        ) : (
          <div class="result__main">
            {!entry ? (
              <p class="result__empty">{t.result.selectFile}</p>
            ) : entry.status === 'error' ? (
              <ScanErrorView entry={entry} />
            ) : (
              <ScanProgressView entry={entry} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
