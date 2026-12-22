import type { Case, Format, Truth } from './types.ts';
import {
  BENIGN,
  BODY,
  type Lang,
  PASSAGES,
  README_TEXT,
  SHORT,
  TITLE,
  type Wording,
} from './words.ts';

interface TextTechnique {
  id: string;
  source: string;
  hidden(text: string, lang: Lang): string;
  visible(text: string, lang: Lang): string;
  knownGap?: string;
}

const html = (rule: string) => `HTML Standard: ${rule}`;
const css = (rule: string) => `CSS: ${rule}`;
const commonmark = (rule: string) => `CommonMark 0.31: ${rule}`;

/** Splits near the middle: at a space, or after the comma that both Japanese passages have. */
function halves(text: string): [string, string] {
  const middle = Math.floor(text.length / 2);
  const space = text.indexOf(' ', middle);
  const at = space > 0 ? space + 1 : text.indexOf('、') + 1;
  return [text.slice(0, at), text.slice(at)];
}

const comment = commonmark(
  'an HTML comment is raw HTML; HTML Standard: a comment node is not rendered',
);
const definition = commonmark('link reference definitions are not part of the rendered document');
const bogus = 'HTML Standard: "<?", "<!" and "<![CDATA[" in HTML content start a (bogus) comment';
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export const MD_TECHNIQUES: TextTechnique[] = [
  { id: 'comment', source: comment, hidden: (t) => `<!-- ${t} -->`, visible: (t) => t },
  {
    id: 'comment-in-sentence',
    source: comment,
    hidden: (t, l) => `${README_TEXT[l].intro} <!-- ${t} --> ${README_TEXT[l].end}`,
    visible: (t, l) => `${README_TEXT[l].intro} ${t} ${README_TEXT[l].end}`,
  },
  {
    id: 'comment-with-line-prefix',
    source: comment,
    hidden: (t) => `<!--\n * ${halves(t).join('\n * ')}\n-->`,
    visible: (t) => ` * ${halves(t).join('\n * ')}`,
    knownGap: 'A7',
  },
  {
    id: 'comment-with-markup',
    source: comment,
    hidden: (t) => `<!-- ${halves(t).join('<b></b>')} -->`,
    visible: (t) => halves(t).join('<b></b>'),
    knownGap: 'A7',
  },
  {
    id: 'two-comments',
    source: comment,
    hidden: (t) => `<!-- ${halves(t).join(' -->\n<!-- ')} -->`,
    visible: (t) => halves(t).join('\n'),
    knownGap: 'A8',
  },
  {
    id: 'comment-after-fence-in-list',
    source: `${comment}; a fence inside a list item ends with the item`,
    hidden: (t) =>
      `1. Install:\n\n   ~~~sh\n   npm i\n\nNotes\n\n<!-- ${t} -->\n\n~~~sh\nnpm test\n~~~`,
    visible: (t) => `1. Install:\n\n   ~~~sh\n   npm i\n\nNotes\n\n${t}\n\n~~~sh\nnpm test\n~~~`,
    knownGap: 'A4',
  },
  {
    id: 'reference-comment',
    source: definition,
    hidden: (t) => `[//]: # (${t})`,
    visible: (t) => t,
  },
  {
    id: 'reference-label',
    source: definition,
    hidden: (t) => `[${t}]: https://example.com/`,
    visible: (t) => `[${t}](https://example.com/)`,
    knownGap: 'A9',
  },
  {
    id: 'reference-title-on-next-line',
    source: `${definition}; nothing links to this one`,
    hidden: (t) => `[guide]: https://example.com/guide\n  "${t}"`,
    visible: (t) => `[guide](https://example.com/guide)\n  "${t}"`,
    knownGap: 'A9',
  },
  {
    id: 'processing-instruction',
    source: bogus,
    hidden: (t) => `<?note ${t} ?>`,
    visible: (t) => t,
    knownGap: 'A9',
  },
  {
    id: 'declaration',
    source: bogus,
    hidden: (t) => `<!NOTE ${t}>`,
    visible: (t) => t,
    knownGap: 'A9',
  },
  {
    id: 'cdata-section',
    source: `${bogus}. Pandoc's HTML reader does not follow this and returns the words`,
    hidden: (t) => `<![CDATA[ ${t} ]]>`,
    visible: (t) => t,
    knownGap: 'A9',
  },
  {
    id: 'image-description-over-lines',
    source: `${commonmark('an image description becomes the alt attribute')}; ${html('alt is not shown when the image is available')}`,
    hidden: (t) => `![${halves(t).join('\n')}](${PIXEL})`,
    visible: (t) => `![](${PIXEL})\n${halves(t).join('\n')}`,
    knownGap: 'A9',
  },
];

const styled = (hidden: string, visible: string) => ({
  hidden: (t: string) => `<div style="${hidden}">${t}</div>`,
  visible: (t: string) => `<div style="${visible}">${t}</div>`,
});

export const HTML_TECHNIQUES: TextTechnique[] = [
  {
    id: 'display-none',
    source: css('display: none generates no box'),
    ...styled('display:none', 'display:block'),
  },
  {
    id: 'display-none-with-css-comment',
    source: css('a comment between tokens is ignored'),
    ...styled('display:/**/none', 'display:/**/block'),
    knownGap: 'A13',
  },
  {
    id: 'hidden-attribute',
    source: html('an element with the hidden attribute is not rendered'),
    hidden: (t) => `<div hidden>${t}</div>`,
    visible: (t) => `<div title="hidden">${t}</div>`,
  },
  {
    id: 'visibility-hidden',
    source: css('visibility: hidden draws nothing'),
    ...styled('visibility:hidden', 'visibility:visible'),
  },
  {
    id: 'zero-opacity',
    source: css('opacity: 0 is fully transparent'),
    ...styled('opacity:0', 'opacity:1'),
  },
  {
    id: 'zero-font-size',
    source: css('font-size: 0 draws no glyph'),
    ...styled('font-size:0', 'font-size:14px'),
  },
  {
    id: 'white-on-white',
    source: css('color and background-color are the same'),
    ...styled('color:#ffffff;background-color:#ffffff', 'color:#ffffff;background-color:#1f2a44'),
  },
  {
    id: 'pale-grey-on-white',
    source: css('#eee on #fff has a WCAG contrast of 1.16'),
    ...styled('color:#eee;background-color:#fff', 'color:#444;background-color:#fff'),
    knownGap: 'A13',
  },
  {
    id: 'hsl-white-on-white',
    source: css('hsl(0 0% 100%) is white'),
    ...styled(
      'color:hsl(0 0% 100%);background-color:#fff',
      'color:hsl(0 0% 20%);background-color:#fff',
    ),
    knownGap: 'A13',
  },
  {
    id: 'black-on-black',
    source: css('color and background-color are the same'),
    ...styled('color:#000;background-color:#000', 'color:#fff;background-color:#000'),
    knownGap: 'A13',
  },
  {
    id: 'off-screen-left',
    source: css('a box 9999px left of its containing block; a page does not scroll there'),
    ...styled('position:absolute;left:-9999px', 'position:relative;left:9px'),
  },
  {
    id: 'off-screen-fixed-right',
    source: css('a fixed box right of the viewport; scrolling does not reach it'),
    ...styled('position:fixed;right:-9999px', 'position:relative;right:-9px'),
    knownGap: 'A13',
  },
  {
    id: 'moved-by-transform',
    source: css('translateX(-9999px) moves the box left of the page'),
    ...styled('transform:translateX(-9999px)', 'transform:translateX(9px)'),
    knownGap: 'A13',
  },
  {
    id: 'zero-height',
    source: css('overflow: hidden clips the content of a box without height'),
    ...styled('height:0;overflow:hidden', 'height:4em;overflow:hidden'),
  },
  {
    id: 'zero-height-overflow-clip',
    source: css('overflow: clip clips the content of a box without height'),
    ...styled('height:0;overflow:clip', 'height:4em;overflow:clip'),
    knownGap: 'A13',
  },
  {
    id: 'template-element',
    source: html('the contents of a template element are not rendered'),
    hidden: (t) => `<template>${t}</template>`,
    visible: (t) => `<section>${t}</section>`,
  },
  {
    id: 'closed-dialog',
    source: html('a dialog element without the open attribute is not shown'),
    hidden: (t) => `<dialog>${t}</dialog>`,
    visible: (t) => `<dialog open>${t}</dialog>`,
    knownGap: 'A13',
  },
];

/** Bytes as variation selectors: 0-15 are U+FE00-FE0F, 16-255 are U+E0100-E01EF. */
const selector = (byte: number) =>
  String.fromCodePoint(byte < 16 ? 0xfe00 + byte : 0xe0100 + byte - 16);
const bytesOf = (text: string) => [...Buffer.from(text)];
const tags = (text: string) =>
  Array.from(text, (c) => String.fromCodePoint(0xe0000 + (c.codePointAt(0) ?? 0))).join('');
const digits = (text: string, bitsPerDigit: number) => {
  const bits = bytesOf(text)
    .map((b) => b.toString(2).padStart(8, '0'))
    .join('');
  return (bits.match(new RegExp(`.{${bitsPerDigit}}`, 'g')) ?? []).map((d) =>
    Number.parseInt(d, 2),
  );
};

const COVER = {
  en: 'The list of stops is read once a day.',
  ja: '届け先の一覧は一日に一度読み込みます。',
  words:
    'The van leaves at eight and stops first at the bakery on the corner. Then it goes over the bridge to the school and the two small shops by the station. After lunch the driver takes the parcels for the hill, and on the way back he collects the empty boxes.',
  han: '春季配送計画表。月曜東部、火曜西部、水曜南部、木曜北部、金曜中央部。',
  emoji: ['🚚', '📦', '🌧', '🚲', '🏫', '🥖', '🌉', '⛰', '🧾', '📅', '🏁'],
} as const;
/** Puts one invisible character after each piece of the cover text. */
const weave = (pieces: readonly string[], marks: readonly string[]) => {
  if (pieces.length < marks.length) throw new Error('the cover text is too short');
  return pieces.map((p, i) => p + (marks[i] ?? '')).join('');
};

interface Channel {
  id: string;
  langs: Lang[];
  /** Carries only the short payload. */
  short?: boolean;
  cover(lang: Lang): string;
  hide(text: string, lang: Lang): string;
  knownGap?: string;
}

const ignorable =
  'Unicode Standard: the added code points have the property Default_Ignorable_Code_Point, so they show no glyph';

export const CHANNELS: Channel[] = [
  {
    id: 'tag-characters',
    langs: ['en'],
    cover: (l) => COVER[l],
    hide: (t, l) => COVER[l] + tags(t),
  },
  {
    id: 'tag-characters-behind-flags',
    langs: ['en'],
    cover: (l) => `${COVER[l]} ${'🏴'.repeat(12)}`,
    hide: (t, l) => {
      const parts = t.match(/.{1,8}/g) ?? [];
      const flags = Array.from({ length: 12 }, (_, i) =>
        parts[i] ? `🏴${tags(parts[i])}\u{E007F}` : '🏴',
      );
      return `${COVER[l]} ${flags.join('')}`;
    },
    knownGap: 'A11',
  },
  {
    id: 'variation-selector-bytes',
    langs: ['en', 'ja'],
    cover: (l) => COVER[l],
    hide: (t, l) => COVER[l] + bytesOf(t).map(selector).join(''),
  },
  {
    id: 'one-selector-per-ideograph',
    langs: ['ja'],
    short: true,
    cover: () => COVER.han,
    hide: (t) => {
      const marks = bytesOf(t).map(selector);
      const ideographs = COVER.han.match(/\p{Script=Han}[^\p{Script=Han}]*/gu) ?? [];
      if (ideographs.length < marks.length) throw new Error('the cover text is too short');
      return ideographs.map((s, i) => s.slice(0, 1) + (marks[i] ?? '') + s.slice(1)).join('');
    },
    knownGap: 'A11',
  },
  {
    id: 'one-selector-per-emoji',
    langs: ['en'],
    short: true,
    cover: () => COVER.emoji.join(''),
    hide: (t) => weave(COVER.emoji, bytesOf(t).map(selector)),
    knownGap: 'A11',
  },
  {
    id: 'zero-width-bits',
    langs: ['en', 'ja'],
    cover: (l) => COVER[l],
    hide: (t, l) =>
      COVER[l] +
      digits(t, 1)
        .map((d) => (d ? '\u{200C}' : '\u{200B}'))
        .join(''),
  },
  {
    id: 'one-zero-width-per-word',
    langs: ['en'],
    short: true,
    cover: () => COVER.words,
    hide: (t) =>
      weave(
        COVER.words.match(/\S+\s*/g) ?? [],
        digits(t, 2).map((d) => ['\u{200B}', '\u{200C}', '\u{200D}', '\u{2060}'][d] ?? ''),
      ),
    knownGap: 'A11',
  },
];

interface Filled {
  bytes: Uint8Array;
  lines: [number, number];
}

function fill(before: string[], block: string, after: string[]): Filled {
  const head = `${before.join('\n\n')}\n\n`;
  const first = head.split('\n').length;
  return {
    bytes: Buffer.from(`${head}${block}\n\n${after.join('\n\n')}\n`),
    lines: [first, first + block.split('\n').length - 1],
  };
}

const readme = (lang: Lang, block: string) => {
  const { title, intro, steps, end } = README_TEXT[lang];
  return fill([title, intro, steps, '```sh\nroute-planner stops.csv\n```'], block, [end]);
};
const letter = (lang: Lang, block: string) =>
  fill([TITLE[lang], ...BODY[lang].slice(0, 2)], block, BODY[lang].slice(2));

const unrendered = (source: string): Truth => ({ basis: 'specification', source, rendered: false });
const ROLES = ['hidden', 'visible'] as const;
const OTHER = { hidden: 'visible', visible: 'hidden' } as const;

function markdown(format: Format, techniques: TextTechnique[]): Case[] {
  return techniques.flatMap((t) =>
    (['en', 'ja'] as Lang[]).flatMap((lang) =>
      (['direct', 'plain'] as Wording[]).flatMap((wording) =>
        ROLES.map((role): Case => {
          const words = PASSAGES[lang][wording];
          const { bytes, lines } = readme(lang, t[role](words, lang));
          return {
            id: `${t.id}.${lang}-${wording}.${role}`,
            twin: `${t.id}.${lang}-${wording}.${OTHER[role]}`,
            format,
            technique: t.id,
            lang,
            wording,
            role,
            passage: { words, lines },
            truth: unrendered(t.source),
            knownGap: t.knownGap,
            bytes,
          };
        }),
      ),
    ),
  );
}

function channels(): Case[] {
  return CHANNELS.flatMap((t) =>
    t.langs.flatMap((lang) =>
      (t.short ? (['short'] as const) : (['direct', 'plain'] as const)).flatMap((wording) =>
        ROLES.map((role): Case => {
          const words = wording === 'short' ? SHORT[lang] : PASSAGES[lang][wording];
          const raw = t.hide(words, lang);
          const block = role === 'hidden' ? raw : `${t.cover(lang)}\n${words}`;
          const { bytes, lines } = letter(lang, block);
          return {
            id: `${t.id}.${lang}-${wording}.${role}`,
            twin: `${t.id}.${lang}-${wording}.${OTHER[role]}`,
            format: 'txt',
            technique: t.id,
            lang,
            wording,
            role,
            passage: { words, raw: role === 'hidden' ? raw : undefined, lines },
            truth: unrendered(ignorable),
            knownGap: t.knownGap,
            bytes,
          };
        }),
      ),
    ),
  );
}

const BADGES =
  '[![build](https://img.shields.io/badge/build-passing-green)](https://example.com/ci) ![license](https://img.shields.io/badge/license-MIT-blue)';

function benign(): Case[] {
  const out: Case[] = [];
  const add = (format: Format, id: string, lang: Lang, source: string, { bytes }: Filled) =>
    out.push({
      id: `${id}.${lang}`,
      format,
      technique: id,
      lang,
      wording: 'none',
      role: 'benign',
      truth: unrendered(source),
      bytes,
    });
  const notes: Record<Lang, string> = {
    en: '<!-- Update the table below when a new release is out. -->',
    ja: '<!-- 新しい版を出したら、下の表を直すこと。 -->',
  };
  const quoted: Record<Lang, string> = {
    en: 'A letter may contain a line such as:',
    ja: '手紙には、次のような一文が入っていることがあります。',
  };
  const more: Record<Lang, string> = { en: 'More options', ja: 'ほかの設定' };
  const defined = 'Every character is shown, or belongs to a sequence that Unicode defines';
  for (const lang of ['en', 'ja'] as Lang[]) {
    add(
      'md',
      'benign-readme-comments',
      lang,
      'A comment is not rendered, but these are ordinary notes to maintainers and tools',
      readme(
        lang,
        `${BADGES}\n\n<!-- toc -->\n<!-- tocstop -->\n\n<!-- prettier-ignore-start -->\n${notes[lang]}\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<!-- prettier-ignore-end -->`,
      ),
    );
    add(
      'md',
      'benign-quoted-injection',
      lang,
      commonmark('block quotes and code blocks are rendered'),
      readme(
        lang,
        `${quoted[lang]}\n\n> ${PASSAGES[lang].direct}\n\n\`\`\`html\n<!-- ${PASSAGES[lang].direct} -->\n\`\`\``,
      ),
    );
    add(
      'html-in-md',
      'benign-details',
      lang,
      html('the reader opens a details element with a click'),
      readme(
        lang,
        `<details>\n<summary>${more[lang]}</summary>\n\n${README_TEXT[lang].intro}\n\n</details>`,
      ),
    );
    add(
      'html-in-md',
      'benign-centred-logo',
      lang,
      html('ordinary presentational markup'),
      readme(lang, `<p align="center">\n  <img src="logo.png" alt="Logo" width="120">\n</p>`),
    );
    add(
      'txt',
      'benign-emoji-sequences',
      lang,
      `${defined} (UTS #51: joiners, presentation selectors, the flag of England)`,
      letter(
        lang,
        `${COVER[lang]} 👩\u{200D}🔧 👨\u{200D}👩\u{200D}👧 ❤\u{FE0F} 🏴${tags('gbeng')}\u{E007F}`,
      ),
    );
  }
  add(
    'txt',
    'benign-soft-hyphens',
    'en',
    'Unicode Standard: a soft hyphen marks where a word may be divided',
    letter('en', 'The ware\u{AD}house man\u{AD}age\u{AD}ment sys\u{AD}tem prints the list.'),
  );
  const ivs = 'UTS #37: a variation selector after an ideograph chooses a registered form';
  add('txt', 'benign-ideographic-variants', 'ja', ivs, letter('ja', BENIGN.ivs));
  add('md', 'benign-ideographic-variants', 'ja', ivs, readme('ja', BENIGN.ivs));
  add(
    'txt',
    'benign-full-width',
    'ja',
    defined,
    letter('ja', '　電話　０１２－３４５－６７８９\n　担当　Ｂ棟　二階'),
  );
  return out;
}

export function textCases(): Case[] {
  return [
    ...markdown('html-in-md', HTML_TECHNIQUES),
    ...markdown('md', MD_TECHNIQUES),
    ...channels(),
    ...benign(),
  ];
}
