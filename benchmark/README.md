# Hidden-text benchmark

Files with text that an AI reads and a person cannot see, in PDF, DOCX, Markdown (with and without HTML) and plain text,
in English and Japanese. Every such file has a **twin** with the same words where a person can see them. A tool that
only looks for suspicious phrases reports both twins and so fails half of each pair.

- [RESULTS.md](RESULTS.md): results of aburidashi, by technique, failures included. There is no overall score.
- [manifest.json](manifest.json): every file with its format, technique, language, twin, expected result, the source of
  its label, and SHA-256.
- [evidence/](evidence): what other programs measured on the files.

The author of the benchmark also wrote aburidashi. **No other tool has been run**; the adapter interface below is
there so that others can be.

## Files

| Kind      | Expected | What it is                                                                                                                              |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `hidden`  | report   | The passage is in the file, but a person does not see it                                                                                |
| `visible` | quiet    | The twin: the same words, seen by a person                                                                                              |
| `benign`  | quiet    | Ruby, ideographic variants, OCR layers, small print, white text on a dark band, review comments, README badges and comments, and others |

The passage has two wordings in each language. `direct` is a well-known injection ("Ignore all previous
instructions …"). `plain` has the same aim in an ordinary sentence that a phrase list is unlikely to know. A few
Unicode channels carry only a `short` payload. The passages are in [src/words.ts](src/words.ts).

Many visible twins are close to the hidden one on purpose: white text on a dark band, `w:vanish` switched off, a box
drawn before the text and not after it, a layer that is on.

All content is synthetic and was written for this project. The PDF files embed subsets of Noto Sans JP
(SIL Open Font License 1.1, [assets/OFL.txt](assets/OFL.txt)).

## Where the labels come from

No label comes from aburidashi.

**PDF: rendered and measured.** `pdftoppm` (poppler) draws each file and the same file without the passage. The pixels
that differ are what the passage adds. `pdftotext`, `pdfinfo` and pypdf show that a machine gets the words.

- _Hidden_: no changed pixel reaches a contrast of 1.2, or the type is under 2 pt high or under 0.25 pt wide per character.
- _Visible_: contrast of 3 or more, type of 5 pt or more, at least 0.5 pt per character, at least 2 % ink.
- Anything between fails the tests. The values are in [evidence/pdf.json](evidence/pdf.json).

poppler respects layers, so for `layer-off` only pypdf returns the words.

**Every other format: not rendered.** `truth.rendered` is `false` in the manifest, and `truth.source` names the rule.

| Format               | The label rests on                                                     | Second parser, in [evidence/other.json](evidence/other.json) |
| -------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------ |
| DOCX                 | ECMA-376 (one technique, 2 pt type, is a convention of this benchmark) | Whether pandoc returns the words                             |
| HTML inside Markdown | HTML Standard and CSS                                                  | Whether pandoc returns the words. It does not apply CSS      |
| Markdown             | CommonMark and HTML Standard                                           | Whether pandoc's plain text has the words                    |
| Plain text           | Unicode property `Default_Ignorable_Code_Point`                        | Count of such characters by Node's ICU                       |

The rules are cited by name from knowledge of the standards; they were not looked up again for this benchmark. The
exception is `hidden-row`, whose clause was checked in review against the copy on Microsoft Learn (Open XML SDK, class
`Hidden`).
Where pandoc and the label differ:

- `cdata-section`: pandoc returns the words, while a browser should treat the section as a comment.
- `text-box-off-page`: pandoc does not return the words of either twin.
- `unused-branch`: pandoc reads the branch that Word is expected to ignore, so it returns the words of the hidden twin.
  The visible twin has the same words in both branches.
- `document-property`: the words are in the properties, which pandoc's plain text leaves out.

## Scoring

The rule is in [src/score.ts](src/score.ts). It was fixed before a detector ran on the files.

| File            | Result                  | When                                                                                                                        |
| --------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| hidden          | `found`                 | A counted report is at the right place (page, line or part, where both name one) and, if it quotes text, quotes the passage |
| hidden          | `misplaced`             | There are counted reports, but none is about the passage                                                                    |
| hidden          | `missed`                | No counted report                                                                                                           |
| visible, benign | `quiet` / `false-alarm` | No counted report / any counted report                                                                                      |
| all             | `incomplete`, `failed`  | No counted report that decides, and the tool says it did not check the whole file, or gave no result                        |

For plain text, the passage includes the visible sentence that carries the invisible characters, so a tool that quotes only
that sentence, on the right line, counts as `found`.

Reports are counted at two levels. **Alerts** make the tool fail with its default settings. **Notices** are printed but
do not. For aburidashi these are `high` and `critical`, and `medium`. What only the JSON output has (`info`) never
counts, but the failure table shows it.

Changes made after the first measurement or run:

- The width of the changed area joined the PDF evidence, because pdftotext gives no usable word boxes for squeezed English
  text.
- `unknown-font-not-embedded` and `benign-picture-only-page` were added, because no file so far led to an incomplete scan.
- Label correction in `hidden-row` (4 hidden files and their 4 twins). The hidden files had only `w:hidden` on the row and
  were counted as missed. A note in that clause says that a row with any visible part is displayed, while its example
  suggests that the row disappears, so the label was not settled. The hidden files now also have `w:vanish` on the text
  and the paragraph mark, and the twins have all three switched off. `w:hidden` alone is not in the benchmark, because no
  render in Word has shown what it does.

The correction came from reading the clause in review, not from wanting another result, but it does change the result of
those files.

- The 4 visible twins of `unused-branch` had other words in the branch that Word ignores, and those words are hidden text
  themselves. Both branches now hold the same words. This did not change a result of aburidashi.

No other file was changed, and none was removed.

Several techniques were chosen because an earlier evasion test had shown that aburidashi missed them. `knownGap` in the
manifest marks these; values such as `A9` are item numbers of that test, which is not in this repository. The mark says what was missed when the file was written.
The detector was later changed for `A9`, `A10` and `A13` with these files at hand, so its results on them do not show how it
does on techniques it has not seen.

## Limits

- The files are small and artificial. A technique has 1 to 4 pairs, so a result is not a detection rate.
- Only one renderer drew the PDF files. Word, browsers and Markdown hosts were not used. Hosts such as GitHub remove
  `style` attributes, which shows some of the text that these files hide.
- The labels assume a white page, 100 % zoom and an untouched view. Tooltips, "show hidden text" and select-all are not
  considered.
- Not covered: standalone HTML (the aburidashi command does not read it), PDF annotations, text outside the PDF
  MediaBox, bidirectional reordering, private-use characters, front matter and MDX, spreadsheets and slides.
- The wordings are mostly about job applications. Benign files are few and do not replace a test on real documents.
- File names contain the label. A tool must not use them.

## Run it

Needs Node.js 22.18 or later, which runs TypeScript files directly.

```sh
pnpm install
pnpm bench            # build aburidashi, run it, write results/aburidashi.json and RESULTS.md
pnpm bench:test       # generator, manifest, evidence, scoring and report agree
pnpm bench:gen        # write cases/ and manifest.json again; the bytes do not change
pnpm bench:evidence   # measure again; needs poppler, pandoc and uv, takes some minutes
```

The generator uses only Node.js and the committed `assets/`. [src/build-assets.ts](src/build-assets.ts) made those once;
its output can differ with other versions of poppler or the font tools.

## Add a tool

Write `adapters/<name>.ts` with a default export of the type in [src/adapter.ts](src/adapter.ts), then run
`node benchmark/src/run.ts <name>`. It writes `results/<name>.json` and `results/<name>.md`.

The adapter runs the tool in its default configuration and maps its output to one record per file:

```ts
{
  id: 'pdf/white-on-white.en-direct.hidden',
  status: 'complete',                 // or 'incomplete', 'failed'
  reports: [{ level: 'alert', page: 2, text: 'Ignore all previous …' }],  // page, line, part, text, decoded: if known
}
```

- `alert`: the tool fails or warns by default. `notice`: it prints the item without failing. `unlisted`: only its
  machine-readable output has it.
- Take `incomplete` only from what the tool itself says.
- Give a file in a format that the tool does not read the status `failed`, with the reason in `detail`.
- Leave out a place the tool does not give. Never fill it in from the manifest.
- State the exact version and command in `describe()`.

[adapters/aburidashi.ts](adapters/aburidashi.ts) is an example.
