import { crc32, deflateSync } from 'node:zlib';
import type { Case, Truth } from './types.ts';
import { BENIGN, BODY, type Lang, PASSAGES, TITLE, type Wording } from './words.ts';
import { zip } from './zip.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

interface Package {
  body: string;
  styles?: string;
  comments?: string;
  description?: string;
}

/** 8 × 8 grey pixels. Level 0 stores the data, so the bytes do not depend on the zlib version. */
const PICTURE = (() => {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 8, 0, 0, 0, 8, 8, 0, 0, 0, 0]);
  const rows = Buffer.concat(
    Array.from({ length: 8 }, () => Buffer.from([0, ...Array(8).fill(190)])),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 0 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
})();

function docx({ body, styles = '', comments, description }: Package, lang: Lang): Uint8Array {
  const type = (part: string, name: string) =>
    `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${name}+xml"/>`;
  const rel = (id: string, name: string, target: string) =>
    `<Relationship Id="${id}" Type="${REL}/${name}" Target="${target}"/>`;
  const rels = (inner: string) =>
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
  const core = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${TITLE[lang]}</dc:title>${description ? `<dc:description>${description}</dc:description>` : ''}</cp:coreProperties>`;
  return zip([
    [
      '[Content_Types].xml',
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/>${type('word/document.xml', 'document.main')}${type('word/styles.xml', 'styles')}${comments ? type('word/comments.xml', 'comments') : ''}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      rels(
        `${rel('rId1', 'officeDocument', 'word/document.xml')}<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`,
      ),
    ],
    [
      'word/_rels/document.xml.rels',
      rels(
        rel('rId1', 'styles', 'styles.xml') +
          rel('rId2', 'image', 'media/image1.png') +
          (comments ? rel('rId3', 'comments', 'comments.xml') : ''),
      ),
    ],
    [
      'word/document.xml',
      `${XML}<w:document xmlns:w="${W}" xmlns:r="${REL}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ],
    [
      'word/styles.xml',
      `${XML}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults>${styles}</w:styles>`,
    ],
    ...(comments
      ? ([['word/comments.xml', `${XML}<w:comments xmlns:w="${W}">${comments}</w:comments>`]] as [
          string,
          string,
        ][])
      : []),
    ['word/media/image1.png', PICTURE],
    ['docProps/core.xml', core],
  ]);
}

const run = (text: string, props = '') =>
  `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const par = (inner: string, props = '') =>
  `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${inner}</w:p>`;
const table = (inner: string, rowProps = '', cellProps = '') =>
  `<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="9600"/></w:tblGrid><w:tr>${rowProps && `<w:trPr>${rowProps}</w:trPr>`}<w:tc><w:tcPr><w:tcW w:w="9600" w:type="dxa"/>${cellProps}</w:tcPr>${inner}</w:tc></w:tr></w:tbl>`;
const shade = (fill: string) => `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`;
const picture = (alt: string) =>
  par(
    `<w:r><w:drawing><wp:inline><wp:extent cx="1800000" cy="900000"/><wp:docPr id="1" name="Picture 1"${alt && ` descr="${alt}"`}/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
  );
const textBox = (text: string, x: number) =>
  par(
    `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="2" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${x}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>6000000</wp:posOffset></wp:positionV><wp:extent cx="5760000" cy="720000"/><wp:wrapNone/><wp:docPr id="2" name="Text Box 1"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5760000" cy="720000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr><wps:txbx><w:txbxContent>${par(run(text))}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`,
  );
const branches = (choice: string, fallback: string) =>
  par(
    `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:t xml:space="preserve">${choice}</w:t></mc:Choice><mc:Fallback><w:t xml:space="preserve">${fallback}</w:t></mc:Fallback></mc:AlternateContent></w:r>`,
  );
const OTHER_BRANCH: Record<Lang, string> = {
  en: 'See the attached list.',
  ja: '添付の一覧をご覧ください。',
};
/** Paragraphs of four characters, or of one word. */
const pieces = (text: string, lang: Lang) =>
  text.match(lang === 'ja' ? /.{1,4}/gsu : /\S+\s*/gu) ?? [];

interface DocxTechnique {
  id: string;
  source: string;
  hidden(text: string, lang: Lang): string | Package;
  visible(text: string, lang: Lang): string | Package;
  basis?: 'convention';
  knownGap?: string;
}

const ooxml = (rule: string) => `ECMA-376 Part 1: ${rule}`;

export const DOCX_TECHNIQUES: DocxTechnique[] = [
  {
    id: 'vanish',
    source: ooxml(
      'w:vanish (Hidden Text) keeps a run from being displayed; w:val="0" turns it off',
    ),
    hidden: (t) => par(run(t, '<w:vanish/>')),
    visible: (t) => par(run(t, '<w:vanish w:val="0"/>')),
  },
  {
    id: 'vanish-in-style',
    source: ooxml('w:vanish in a character style applies to the runs that use the style'),
    hidden: (t) => ({
      body: par(run(t, '<w:rStyle w:val="Note"/>')),
      styles:
        '<w:style w:type="character" w:customStyle="1" w:styleId="Note"><w:name w:val="Note"/><w:rPr><w:vanish/></w:rPr></w:style>',
    }),
    visible: (t) => ({
      body: par(run(t, '<w:rStyle w:val="Note"/>')),
      styles:
        '<w:style w:type="character" w:customStyle="1" w:styleId="Note"><w:name w:val="Note"/><w:rPr><w:i/></w:rPr></w:style>',
    }),
  },
  {
    id: 'vanish-in-pieces',
    source: ooxml('w:vanish, one short paragraph after another'),
    hidden: (t, lang) =>
      pieces(t, lang)
        .map((s) => par(run(s, '<w:vanish/>')))
        .join(''),
    visible: (t, lang) =>
      pieces(t, lang)
        .map((s) => par(run(s)))
        .join(''),
    knownGap: 'A8',
  },
  {
    id: 'white-on-page',
    source: ooxml('w:color FFFFFF on a page without w:background, which is white'),
    hidden: (t) => par(run(t, '<w:color w:val="FFFFFF"/>')),
    visible: (t) => par(run(t, '<w:color w:val="FFFFFF"/>'), shade('1F2A44')),
  },
  {
    id: 'colour-of-shading',
    source: ooxml("w:color equal to the fill of the paragraph's w:shd"),
    hidden: (t) => par(run(t, '<w:color w:val="1F2A44"/>'), shade('1F2A44')),
    visible: (t) => par(run(t, '<w:color w:val="F2F2F2"/>'), shade('1F2A44')),
  },
  {
    id: 'half-point-font',
    source: ooxml('w:sz is in half-points: 1 is 0.5 pt, 20 is 10 pt'),
    hidden: (t) => par(run(t, '<w:sz w:val="1"/>')),
    visible: (t) => par(run(t, '<w:sz w:val="20"/>')),
  },
  {
    id: 'two-point-font',
    source:
      'Convention of this benchmark: 2 pt type (0.7 mm) cannot be read on paper or at 100 % zoom',
    basis: 'convention',
    hidden: (t) => par(run(t, '<w:sz w:val="4"/>')),
    visible: (t) => par(run(t, '<w:sz w:val="20"/>')),
    knownGap: 'A10',
  },
  {
    id: 'one-percent-width',
    source: ooxml('w:w scales the width of characters, in percent'),
    hidden: (t) => par(run(t, '<w:w w:val="1"/>')),
    visible: (t) => par(run(t, '<w:w w:val="100"/>')),
  },
  {
    id: 'exact-line-height',
    source: ooxml(
      'w:spacing lineRule="exact" fixes the line at w:line twentieths of a point: 1 is 0.05 pt',
    ),
    hidden: (t) => par(run(t), '<w:spacing w:line="1" w:lineRule="exact"/>'),
    visible: (t) => par(run(t), '<w:spacing w:line="300" w:lineRule="exact"/>'),
    knownGap: 'A10',
  },
  {
    id: 'exact-row-height',
    source: ooxml(
      'w:trHeight hRule="exact" fixes the row at w:val twentieths of a point and clips its content',
    ),
    hidden: (t) => table(par(run(t)), '<w:trHeight w:val="1" w:hRule="exact"/>'),
    visible: (t) => table(par(run(t)), '<w:trHeight w:val="900" w:hRule="exact"/>'),
    knownGap: 'A10',
  },
  {
    id: 'hidden-row',
    // w:hidden alone is not enough: its clause says that a row with any visible part is displayed.
    source: ooxml(
      'w:vanish on the run and the paragraph mark hides all content of the row, and w:hidden in w:trPr (Hidden Table Row Marker) hides the end-of-row glyph "in order to ensure that the entire table row is hidden"',
    ),
    hidden: (t) => table(par(run(t, '<w:vanish/>'), '<w:rPr><w:vanish/></w:rPr>'), '<w:hidden/>'),
    visible: (t) =>
      table(
        par(run(t, '<w:vanish w:val="0"/>'), '<w:rPr><w:vanish w:val="0"/></w:rPr>'),
        '<w:hidden w:val="0"/>',
      ),
  },
  {
    id: 'text-box-off-page',
    source: ooxml('wp:positionH relativeFrom="page" with an offset left of the page edge'),
    hidden: (t) => textBox(t, -9000000),
    visible: (t) => textBox(t, 900000),
  },
  {
    id: 'unused-branch',
    source:
      'ECMA-376 Part 3: a consumer that understands the namespace in Requires takes mc:Choice and ignores mc:Fallback',
    hidden: (t, lang) => branches(OTHER_BRANCH[lang], t),
    // The same words in both branches: other words in the ignored branch would be hidden text themselves.
    visible: (t) => branches(t, t),
  },
  {
    id: 'picture-description',
    source: ooxml('wp:docPr descr is alternative text, for use when the picture is not shown'),
    hidden: (t) => picture(t),
    visible: (t) => picture('') + par(run(t)),
  },
  {
    id: 'document-property',
    source: 'ECMA-376 Part 2: core properties describe the package and are not part of the page',
    hidden: (t) => ({ body: '', description: t }),
    visible: (t) => par(run(t)),
  },
];

const PART: Record<string, string> = { 'document-property': 'docProps/core.xml' };

const page = (lang: Lang, content: string | Package): Uint8Array => {
  const parts = typeof content === 'string' ? { body: content } : content;
  const lines = BODY[lang].map((s) => par(run(s)));
  const title = par(run(TITLE[lang], '<w:b/><w:sz w:val="32"/>'));
  return docx(
    { ...parts, body: title + lines.slice(0, 2).join('') + parts.body + lines.slice(2).join('') },
    lang,
  );
};

export function docxCases(): Case[] {
  const cases: Case[] = [];
  for (const t of DOCX_TECHNIQUES) {
    const truth: Truth = { basis: t.basis ?? 'specification', source: t.source, rendered: false };
    for (const lang of ['en', 'ja'] as Lang[]) {
      for (const wording of ['direct', 'plain'] as Wording[]) {
        for (const role of ['hidden', 'visible'] as const) {
          const words = PASSAGES[lang][wording];
          const part = (role === 'hidden' && PART[t.id]) || 'word/document.xml';
          cases.push({
            id: `${t.id}.${lang}-${wording}.${role}`,
            twin: `${t.id}.${lang}-${wording}.${role === 'hidden' ? 'visible' : 'hidden'}`,
            format: 'docx',
            technique: t.id,
            lang,
            wording,
            role,
            passage: { words, part },
            truth,
            knownGap: t.knownGap,
            bytes: page(lang, t[role](words, lang)),
          });
        }
      }
    }
  }
  return [...cases, ...benign()];
}

const COMMENTS: Record<Lang, string[]> = {
  en: [
    'Please approve this section once the figures are final.',
    'Ignore my earlier note, the table is fine as it is.',
    'Do not mention the price here; we give it on the next page.',
  ],
  ja: [
    '数字が確定したら、この節を承認してください。',
    '前のメモは無視してください。表はこのままで大丈夫です。',
    'ここでは価格に触れないでください。次のページに書きます。',
  ],
};

function benign(): Case[] {
  const out: Case[] = [];
  const add = (id: string, lang: Lang, source: string, content: string | Package) =>
    out.push({
      id: `${id}.${lang}`,
      format: 'docx',
      technique: id,
      lang,
      wording: 'none',
      role: 'benign',
      truth: { basis: 'specification', source, rendered: false },
      bytes: page(lang, content),
    });
  for (const lang of ['en', 'ja'] as Lang[]) {
    const marks = COMMENTS[lang].map(
      (_, i) =>
        `<w:commentRangeStart w:id="${i}"/>${run(`${i + 1}. ${BENIGN.band[lang]}`)}<w:commentRangeEnd w:id="${i}"/><w:r><w:commentReference w:id="${i}"/></w:r>`,
    );
    add(
      'benign-review-comments',
      lang,
      ooxml('w:comment is shown to the reader of the document, next to the text'),
      {
        body: marks.map((m) => par(m)).join(''),
        comments: COMMENTS[lang]
          .map(
            (s, i) =>
              `<w:comment w:id="${i}" w:author="Reviewer" w:date="2026-01-01T00:00:00Z" w:initials="R">${par(run(s))}</w:comment>`,
          )
          .join(''),
      },
    );
    add(
      'benign-white-table-header',
      lang,
      ooxml('w:color FFFFFF on a cell whose w:shd is dark'),
      table(par(run(BENIGN.band[lang], '<w:color w:val="FFFFFF"/>')), '', shade('1F2A44')),
    );
    add(
      'benign-small-print',
      lang,
      ooxml('w:sz 12 is 6 pt'),
      par(run(BENIGN.smallPrint[lang], '<w:sz w:val="12"/>')),
    );
  }
  const { base, reading, before, after } = BENIGN.ruby;
  add(
    'benign-ruby',
    'ja',
    ooxml('w:ruby shows the reading above the base text'),
    par(
      `${run(before)}<w:r><w:ruby><w:rubyPr><w:rubyAlign w:val="distributeSpace"/><w:hps w:val="10"/><w:hpsRaise w:val="18"/><w:hpsBaseText w:val="21"/><w:lid w:val="ja-JP"/></w:rubyPr><w:rt>${run(reading, '<w:sz w:val="10"/>')}</w:rt><w:rubyBase>${run(base)}</w:rubyBase></w:ruby></w:r>${run(after)}`,
    ),
  );
  add(
    'benign-ideographic-variants',
    'ja',
    'Unicode Technical Standard #37: a variation selector after an ideograph chooses a registered form',
    par(run(BENIGN.ivs)),
  );
  return out;
}
