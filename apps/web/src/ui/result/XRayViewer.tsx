import type { ScanResult } from '@aburidashi/core';
import { useId } from 'preact/hooks';
import { useT } from '../../i18n';
import { mode, setMode, type XrayMode, type Zoom, zoom } from '../../state/store';
import { Icon, type IconName } from '../components/Icon';
import { PdfView } from './PdfView';
import { TextView } from './TextView';

const MODES: { value: XrayMode; icon: IconName }[] = [
  { value: 'human', icon: 'eye' },
  { value: 'ai', icon: 'spark' },
  { value: 'reveal', icon: 'flame' },
];

function ModeSwitch({ hintId }: { hintId: string }) {
  const t = useT();
  const name = useId();
  return (
    <div
      class="seg seg--modes"
      role="radiogroup"
      aria-label={t.xray.modeLabel}
      aria-describedby={hintId}
    >
      {MODES.map((m) => (
        <label key={m.value} class={`seg__opt seg__opt--${m.value}`}>
          <input
            type="radio"
            name={name}
            value={m.value}
            checked={mode.value === m.value}
            onChange={() => setMode(m.value)}
          />
          <span class="seg__face">
            <Icon name={m.icon} size={16} />
            {t.xray.modes[m.value].label}
          </span>
        </label>
      ))}
    </div>
  );
}

const ZOOMS: Zoom[] = ['fit', 1, 1.5];

function ZoomSwitch() {
  const t = useT();
  const name = useId();
  const label = (z: Zoom) =>
    z === 'fit' ? t.xray.zoomFit : z === 1 ? t.xray.zoom100 : t.xray.zoom150;
  return (
    <div class="seg seg--small" role="radiogroup" aria-label={t.xray.zoomLabel}>
      {ZOOMS.map((z) => (
        <label key={String(z)} class="seg__opt">
          <input
            type="radio"
            name={name}
            checked={zoom.value === z}
            onChange={() => (zoom.value = z)}
          />
          <span class="seg__face">{label(z)}</span>
        </label>
      ))}
    </div>
  );
}

export function XRayViewer({ result }: { result: ScanResult }) {
  const t = useT();
  const hintId = useId();
  const view = result.view;
  const m = mode.value;
  return (
    <section class="xray" aria-labelledby={`${hintId}-title`}>
      <h2 id={`${hintId}-title`} class="sr-only">
        {t.xray.title}
      </h2>
      <div class="xray__toolbar">
        <ModeSwitch hintId={hintId} />
        <div class="xray__tools">
          {m === 'reveal' && (
            <button
              type="button"
              class="btn btn--ghost btn--small"
              onClick={() => setMode('reveal')}
            >
              <Icon name="replay" size={16} />
              {t.xray.replay}
            </button>
          )}
        </div>
      </div>
      <p class="xray__hint" id={hintId}>
        {t.xray.modes[m].hint}
      </p>
      <div class="xray__stage">
        {view.kind === 'pages' ? (
          <PdfView pages={view.pages} findings={result.findings} zoomControl={<ZoomSwitch />} />
        ) : (
          <TextView text={view.text} marks={view.marks} />
        )}
      </div>
    </section>
  );
}
