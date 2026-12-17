import { useSignal } from '@preact/signals';
import { useId, useRef } from 'preact/hooks';
import { useT } from '../../i18n';
import { addLocalFiles } from '../../state/scan';
import { dropNotice } from '../../state/store';
import { Icon } from '../components/Icon';

export const ACCEPT =
  '.pdf,.docx,.html,.htm,.md,.markdown,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/html,text/markdown,text/plain';

export function hasFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

export function DropZone() {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const over = useSignal(false);
  const hintId = useId();

  const onDragEnter = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth.current++;
    over.value = true;
  };
  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = () => {
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) over.value = false;
  };
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    depth.current = 0;
    over.value = false;
    addLocalFiles(Array.from(e.dataTransfer?.files ?? []));
  };
  const onChange = (e: Event) => {
    const el = e.currentTarget as HTMLInputElement;
    addLocalFiles(Array.from(el.files ?? []));
    el.value = '';
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the drop target is a mouse affordance; the button inside is the keyboard path
    <div
      class={over.value ? 'drop drop--over' : 'drop'}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div class="drop__icon" aria-hidden="true">
        <Icon name="upload" size={26} />
      </div>
      <div class="drop__body">
        <p class="drop__title">{over.value ? t.drop.titleActive : t.drop.title}</p>
        <p class="drop__hint" id={hintId}>
          {t.drop.hint}
          <span class="drop__limit">{t.drop.limit}</span>
        </p>
      </div>
      <button
        type="button"
        class="btn btn--primary drop__button"
        aria-describedby={hintId}
        onClick={() => input.current?.click()}
      >
        <Icon name="file" />
        {t.drop.choose}
      </button>
      <input
        ref={input}
        class="sr-only"
        type="file"
        multiple
        accept={ACCEPT}
        tabIndex={-1}
        aria-hidden="true"
        onChange={onChange}
      />
      <p class="drop__paste">{t.drop.paste}</p>
      {dropNotice.value && (
        <p class="drop__notice" role="alert">
          <Icon name="alert" />
          {dropNotice.value}
        </p>
      )}
    </div>
  );
}
