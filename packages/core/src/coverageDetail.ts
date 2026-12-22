import type { Lang } from './types';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** A human-readable view of the engine's coverage notes. The JSON report keeps the original values. */
export function describeCoverage(detail: string | undefined, lang: Lang): string {
  const text = detail?.trim() ?? '';
  const ja = lang === 'ja';
  let m = /^pages (?:1-)?(\d+) of (\d+)$/.exec(text);
  if (m) {
    const [, n, total] = m;
    if (n === '0') return ja ? `全 ${total} ページとも未実施` : `none of ${total} pages`;
    return ja ? `全 ${total} ページ中 1〜${n} ページ` : `pages 1–${n} of ${total}`;
  }
  // The page range and the font note can apply together.
  m = /^(?:(pages .+?); )?(\d+) runs use fonts not embedded in the file$/.exec(text);
  if (m) {
    const n = Number(m[2]);
    const fonts = ja
      ? `ファイルに埋め込まれていないフォントを使う文字列 ${n} 件は、描画の差分で確かめられません`
      : `${count(n, 'run')} ${n === 1 ? 'uses a font' : 'use fonts'} not embedded in the file`;
    if (!m[1]) return fonts;
    return `${describeCoverage(m[1], lang)}${ja ? '。' : '; '}${fonts}`;
  }
  m = /^pages ([\d, -]+?)( and (\d+) more)? are images with little or no text$/.exec(text);
  if (m) {
    const [, list = '', , more] = m;
    if (ja) {
      const pages = list.replaceAll(', ', '、').replaceAll('-', '〜');
      return `${pages} ページ${more ? `（ほか ${more} ページ）` : ''}は、文字がないかわずかしかない画像です。画像の中の文字は読めません`;
    }
    if (/^\d+$/.test(list) && !more) return `page ${list} is an image with little or no text`;
    return text.replaceAll('-', '–');
  }
  m = /^(\d+) embedded parts not scanned: (.+)$/.exec(text);
  if (m)
    return ja
      ? `埋め込みファイル ${m[1]} 件は未検査（${m[2]}）`
      : `${count(Number(m[1]), 'embedded part')} not scanned: ${m[2]}`;
  m = /^(\d+) comments?$/.exec(text);
  if (m) return ja ? `コメント ${m[1]} 件` : count(Number(m[1]), 'comment');
  m = /^(\d+) fields?$/.exec(text);
  if (m) return ja ? `項目 ${m[1]} 件` : count(Number(m[1]), 'field');
  m = /^(\d+) hidden of (\d+)$/.exec(text);
  if (m?.[1] === '0' && m[2] === '0') return ja ? 'レイヤーなし' : 'no layers';
  if (m)
    return ja
      ? `${m[2]} レイヤー中 ${m[1]} 件が非表示`
      : `${m[1]} of ${count(Number(m[2]), 'layer')} hidden`;

  m = /^(\d+) paragraphs? in (\d+) parts?(?:; unreadable: (.+))?$/.exec(text);
  if (m) {
    const parts = ja
      ? `${m[2]} パート・${m[1]} 段落`
      : `${count(Number(m[1]), 'paragraph')} in ${count(Number(m[2]), 'part')}`;
    // An unreadable DOCX part is a package path. Preserve it even if it contains a separator.
    if (!m[3]) return parts;
    return ja ? `${parts}（${m[3]} を読み取れませんでした）` : `${parts}; unreadable: ${m[3]}`;
  }
  if (!ja) return text;
  if (text === 'optional content unreadable') return 'レイヤー情報を読み取れませんでした';
  if (text === 'document did not render') return '文書を描画できませんでした';
  if (text === 'invalid UTF-8 replaced with U+FFFD')
    return 'UTF-8 で読めない箇所を U+FFFD に置き換えました';
  m = /^([\w-]+) BOM removed$/.exec(text);
  if (m) return `${m[1]} の先頭の BOM を除きました`;
  m = /^decoded as ([\w-]+)$/.exec(text);
  if (m) return `${m[1]} で読み込みました`;
  if (text.startsWith('outline ')) return pdfExtras(text);
  if (text === 'load timed out') return '読み込み時間の上限に達しました';
  const prefix = 'load timed out; ';
  if (text.startsWith(prefix))
    return `読み込み時間の上限に達しました。${htmlLimit(text.slice(prefix.length))}`;
  return htmlLimit(text);
}

function pdfExtras(text: string): string {
  const m =
    /^outline (unreadable|\d+\+?), attachments (unreadable|\d+)(?:, (\d+) attachment bodies not read in full)?$/.exec(
      text,
    );
  if (!m) return text;
  const [, outline = '', attachments, skipped] = m;
  if (outline === 'unreadable' && attachments === 'unreadable')
    return 'しおりと添付ファイルを読み取れませんでした';
  const titles =
    outline === 'unreadable'
      ? 'しおりを読み取れませんでした'
      : `しおり ${outline.replace('+', '')} 件${outline.endsWith('+') ? '以上' : ''}`;
  const files =
    attachments === 'unreadable'
      ? '添付ファイルを読み取れませんでした'
      : `添付ファイル ${attachments} 件`;
  const note = skipped ? `（うち ${skipped} 件は本文の一部または全部を未検査）` : '';
  return `${titles}、${files}${note}`;
}

function htmlLimit(text: string): string {
  let m = /^(\d+) elements, rendered check skipped$/.exec(text);
  if (m) return `要素数が上限を超えたため、表示状態の検査を省略しました（${m[1]} 件）`;
  m = /^first (\d+) text nodes( \(time limit\))?$/.exec(text);
  if (m)
    return m[2]
      ? `テキストノードを先頭から ${m[1]} 件検査した時点で制限時間に達しました`
      : `先頭のテキストノード ${m[1]} 件を検査`;
  m = /^first (\d+) hit tests$/.exec(text);
  if (m) return `表示位置の照合は先頭の ${m[1]} 件まで`;
  m = /^(\d+) hit tests \(time limit\)$/.exec(text);
  if (m) return `表示位置を ${m[1]} 回照合した時点で時間上限に達しました`;
  return text;
}
