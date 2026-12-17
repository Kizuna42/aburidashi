import { useT } from '../../i18n';
import { Rich } from '../components/Rich';
import { SeverityGlyph } from '../components/SeverityMark';
import { DropZone } from './DropZone';

const LINES_A = [96, 91, 58];
const LINES_B = [88, 94, 72];
const LINES_C = [82, 90, 66, 40];

function Bars({ widths }: { widths: number[] }) {
  return (
    <div class="hp-lines">
      {widths.map((w, i) => (
        <i key={i} style={{ '--w': `${w}%` }} />
      ))}
    </div>
  );
}

function HeroPaper() {
  const t = useT();
  return (
    <figure class="hero-paper">
      <div class="hero-paper__sheet" aria-hidden="true">
        <div class="hp-title">{t.hero.paperTitle}</div>
        <div class="hp-meta">{t.hero.paperMeta}</div>
        <div class="hp-band">{t.hero.paperSection}</div>
        <Bars widths={LINES_A} />
        <div class="hp-hidden">
          <span class="hp-hidden__box">
            <span class="hp-hidden__text">{t.hero.paperHidden}</span>
          </span>
          <span class="hp-tag">
            <SeverityGlyph severity="critical" size={10} />
            {t.hero.paperTag}
          </span>
        </div>
        <Bars widths={LINES_B} />
        <div class="hp-band hp-band--2" />
        <Bars widths={LINES_C} />
        <div class="hp-sign">
          <span class="hp-sign__box" />
        </div>
        <div class="hp-heat" />
      </div>
      <figcaption class="hero-paper__caption">{t.hero.paperCaption}</figcaption>
    </figure>
  );
}

export function Hero() {
  const t = useT();
  return (
    <section class="hero" aria-labelledby="page-title">
      <div class="hero__text">
        <p class="kicker">{t.hero.kicker}</p>
        <h1 id="page-title" class="hero__title" tabIndex={-1}>
          {t.hero.titleLead}
          <span class="hero__reveal">{t.hero.titleReveal}</span>
          {t.hero.titleTail}
        </h1>
        <p class="hero__lead">
          <Rich text={t.hero.lead} />
        </p>
      </div>
      <div class="hero__drop">
        <DropZone />
      </div>
      <div class="hero__art">
        <HeroPaper />
      </div>
    </section>
  );
}
