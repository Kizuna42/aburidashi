import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { useT } from '../i18n';
import { navCount, route, startRouter } from '../state/router';
import { addLocalFiles, addPastedText } from '../state/scan';
import { activeFile, announcement, hasFiles } from '../state/store';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { Icon } from './components/Icon';
import { hasFiles as dragHasFiles } from './home/DropZone';
import { Home } from './home/Home';
import { About } from './pages/About';
import { Coverage } from './pages/Coverage';
import { NotFound } from './pages/NotFound';
import { ResultView } from './result/ResultView';

function isEditable(el: EventTarget | null): boolean {
  return (
    el instanceof HTMLElement &&
    (el.isContentEditable || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
  );
}

/** Window-level file drop and paste, so files can be added from any screen. */
function useGlobalIntake(onDragChange: (active: boolean) => void): void {
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!dragHasFiles(e)) return;
      depth++;
      onDragChange(true);
    };
    const leave = (e: DragEvent) => {
      if (!dragHasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) onDragChange(false);
    };
    const over = (e: DragEvent) => {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      onDragChange(false);
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      addLocalFiles(Array.from(e.dataTransfer?.files ?? []));
    };
    const paste = (e: ClipboardEvent) => {
      if (route.value !== 'home' || isEditable(e.target) || !e.clipboardData) return;
      const pasted = Array.from(e.clipboardData.files);
      if (pasted.length > 0) {
        e.preventDefault();
        addLocalFiles(pasted);
        return;
      }
      const text = e.clipboardData.getData('text/plain');
      if (text.trim()) {
        e.preventDefault();
        addPastedText(text);
      }
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    document.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      document.removeEventListener('paste', paste);
    };
  }, [onDragChange]);
}

export function App() {
  const t = useT();
  const dragging = useSignal(false);
  const r = route.value;
  const showResult = r === 'home' && hasFiles.value;
  const fileName = activeFile.value?.name;
  const view = r === 'home' ? (showResult ? 'result' : 'home') : r;
  const first = useRef(true);

  useEffect(() => startRouter(), []);
  const onDragChange = useRef((active: boolean) => {
    dragging.value = active;
  }).current;
  useGlobalIntake(onDragChange);

  useEffect(() => {
    document.title =
      r === 'about'
        ? t.meta.titleAbout
        : r === 'coverage'
          ? t.meta.titleCoverage
          : r === 'not-found'
            ? t.meta.titleNotFound
            : showResult && fileName
              ? t.meta.titleResult(fileName)
              : t.meta.titleHome;
  }, [r, t, showResult, fileName]);

  // Move focus to the new page heading after client-side navigation or when results replace the home screen.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    document.getElementById('page-title')?.focus({ preventScroll: true });
  }, [navCount.value, view]);

  return (
    <>
      <a class="skip-link" href="#main">
        {t.nav.skip}
      </a>
      <Header />
      <main id="main" tabIndex={-1} class={`main main--${view}`}>
        {view === 'home' && <Home />}
        {view === 'result' && <ResultView />}
        {view === 'about' && <About />}
        {view === 'coverage' && <Coverage />}
        {view === 'not-found' && <NotFound />}
      </main>
      <Footer />
      <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement.value}
      </div>
      {dragging.value && view !== 'home' && (
        <div class="drag-overlay" aria-hidden="true">
          <div class="drag-overlay__card">
            <Icon name="upload" size={32} />
            <p>{t.drop.titleActive}</p>
          </div>
        </div>
      )}
    </>
  );
}
