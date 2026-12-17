import type { ScanResult } from '@aburidashi/core';
import { useId } from 'preact/hooks';
import { useT } from '../../i18n';
import { mode, setMode, type XrayMode, type Zoom, zoom } from '../../state/store';
import { Icon, type IconName } from '../components/Icon';
import { Segmented } from '../components/Segmented';
import { PdfView } from './PdfView';
import { TextView } from './TextView';

const MODES: { value: XrayMode; icon: IconName }[] = [
  { value: 'human', icon: 'eye' },
  { value: 'ai', icon: 'spark' },
  { value: 'reveal', icon: 'flame' },
];

function ModeSwitch({ hintId }: { hintId: string }) {
  const t = useT();
  return (
    <Segmented
      class="seg--modes"
      label={t.xray.modeLabel}
      describedBy={hintId}
      value={mode.value}
      onChange={setMode}
      options={MODES.map((m) => ({
        value: m.value,
        label: t.xray.modes[m.value].label,
        icon: <Icon name={m.icon} size={16} />,
        class: `seg__opt--${m.value}`,
      }))}
    />
  );
}

const ZOOMS: Zoom[] = ['fit', 1, 1.5];

function ZoomSwitch() {
  const t = useT();
  const label = (z: Zoom) =>
    z === 'fit' ? t.xray.zoomFit : z === 1 ? t.xray.zoom100 : t.xray.zoom150;
  return (
    <Segmented
      class="seg--small"
      label={t.xray.zoomLabel}
      value={zoom.value}
      onChange={(z) => {
        zoom.value = z;
      }}
      options={ZOOMS.map((z) => ({ value: z, label: label(z) }))}
    />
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
              class="btn btn--ghost btn--small xray__replay"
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
