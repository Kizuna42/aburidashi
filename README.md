<p align="center">
  <img src="apps/web/public/favicon.svg" width="56" height="56" alt="">
</p>

<h1 align="center">Aburidashi <sub>あぶりだし</sub></h1>

<p align="center"><b>Reveal the ink only AI can read.</b><br>
An X-ray for hidden prompt injections in PDFs, Word files, web pages and Markdown. It runs entirely in your browser.</p>

<p align="center">
  <a href="https://aburidashi.kizuna42.workers.dev"><b>Open the app →</b></a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="docs/DESIGN.md">Design</a>
</p>

![The reveal mode on a Japanese résumé with hidden instructions](docs/images/result-reveal-ja.png)

## Why

People now hand documents to an AI before they read them. A recruiter asks a model to rank résumés, a reviewer has a paper summarised, and a coding agent follows a repository's `AGENTS.md`. That opens a cheap attack: write text that **a human cannot see but a model still reads**. Examples are white-on-white text, 1-point text, text hidden under a shape, invisible Unicode, or a CSS rule that hides a paragraph.

This is not hypothetical. In 2025, preprints on arXiv were found with hidden prompts that told AI reviewers to give only positive reviews. Recruiters report résumés with "ignore previous instructions" in white text. Invisible Unicode tag characters can carry a whole instruction inside one visible word ([ASCII smuggling](https://embracethered.com/blog/ascii-smuggler.html)).

_Aburidashi_ is the Japanese art of writing with juice that stays invisible until you warm the paper. This tool does the warming.

## What it does

- **Shows, doesn't just list.** The X-ray viewer has three modes. **Human eye** shows the page as printed. **AI eye** lays every character a model receives over the page. **Reveal** sweeps heat across the page and boxes each hidden passage by severity.
- **Explains why it is hidden.** Each finding states the technique, the measured evidence (ink ratio, contrast, font size, CSS property, code points), and whether the text reads like an instruction to an AI ("ignore previous instructions", 「このAIは…を推奨すること」, …), in Japanese and English.
- **Never uploads your file.** Every byte stays on your device. No server, no analytics, no fonts or CDNs. A strict Content Security Policy enforces `connect-src 'self'`, and a live **External requests: 0** counter sits in the header.
- **Exports a report** as JSON (`aburidashi.report/v1`, schema-validated) or Markdown.

| Format              | Techniques it catches                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PDF**             | same colour as the background, low contrast, covered by a later shape or image, invisible render mode (Tr 3/7), transparent, tiny or squeezed glyphs, off-page, hidden layer (optional content), annotations (including hidden ones, form-field tooltips and values, text drawn by stamps), metadata (info dictionary including custom keys, XMP), bookmarks, embedded files                                              |
| **Word (.docx)**    | hidden text (`w:vanish`), same colour, tiny font, text boxes shrunk to nothing or placed off the page, comments, picture alt text, link tooltips and field codes, document properties, document variables (`w:docVar`), custom XML parts                                                                                                                                                                                  |
| **HTML**            | `display:none` and other CSS hiding, clip and zero size, off-screen, transparent (including `-webkit-text-fill-color`), tiny font, same colour, text covered by an opaque box, hidden `::before`/`::after` text, comments, non-rendered elements (`template`, `noscript`, `meta`, `title`), attribute text (`alt`, `title`, `aria-label`, `data-*`, hidden inputs), fallback content of `canvas`/`video`/`audio`/`iframe` |
| **Markdown / text** | HTML comments and `[//]: #` comments, hidden inline HTML, image alt text, link titles, front matter, code-fence info strings                                                                                                                                                                                                                                                                                              |
| **All formats**     | Unicode tag characters (decoded), variation-selector smuggling, zero-width runs, bidi controls, other invisible format characters                                                                                                                                                                                                                                                                                         |

Six bundled samples cover the cases: a trapped Japanese résumé, a conference paper aimed at AI reviewers, a Word proposal, a product page aimed at AI assistants, an `AGENTS.md` rules-file backdoor, and a clean résumé that must produce no findings.

## How it works: differential rendering

Most hidden-text checkers read the text layer and compare the text colour with white. That misses text covered by a later rectangle, text inside a dark band that _is_ visible, and many other cases. Aburidashi asks the renderer instead.

```mermaid
flowchart LR
  PDF[PDF page] --> A["Render A: everything<br/>(pdf.js, recordOperations)"]
  PDF --> B["Render B: same page,<br/>text operators filtered out"]
  A --> D{"Pixel difference<br/>inside each glyph box"}
  B --> D
  D -->|"ink ≈ 0"| H["Hidden: no human can see it"]
  D -->|"ink > 0"| V["Visible"]
  H --> W["Why? operator state:<br/>fill, alpha, render mode, font size, z-order"]
```

For each text run, the difference between render A and render B is the **ink** that a human would see. If the ink is zero, the text is invisible whatever the reason. The operator list then explains the reason: white fill, alpha 0, render mode 3, a later fill that covers it, or 0.5 pt type. Text that pdf.js's text layer drops, such as off-page text, also comes from the operator list. Both renders together take about 46 ms per page at scale 2.

HTML gets similar treatment. The page is laid out in a sandboxed `srcdoc` iframe with scripts disabled, and every text node is checked with `getComputedStyle` against its effective background. Text under an opaque box is found with the same hit test that finds the background, and the text of hidden `::before`/`::after` boxes is read from their computed style. DOCX is parsed as Office Open XML with style inheritance and theme colours resolved. The Unicode pass decodes tag-character payloads into readable text.

Severity combines **how hidden** the text is with **how much it reads like an instruction to an AI**:

| instruction score | hidden: certain / likely | hidden: possible |
| ----------------- | ------------------------ | ---------------- |
| ≥ 0.5             | critical                 | high             |
| > 0               | high                     | medium           |
| 0                 | medium                   | info             |

Short interface text hidden by CSS (menus, closed dialogs, inactive tabs) is info unless it reads like an instruction; hidden Unicode payloads are high even without one.

Japanese text gets extra care. Full-width spaces, ideographic variation sequences such as 葛󠄀, and ruby furigana are never flagged as attacks.

## Limits

No finding does not prove a file is safe. The **What this scan checked** panel in each result lists what was and was not checked. When a check covered only part of the file, the result and the exported reports say so.

- Text inside images (scans, screenshots) needs OCR, which is not included.
- The renderer is pdf.js. Another reader with different fonts can draw a page slightly differently.
- PDFs over 100 pages get differential rendering on the first 100 pages; later pages get structural checks only (colour, render mode, size from the operator list), so text covered by a shape there can be missed. Pages after 1,000 are not read.
- On very large HTML pages, the rendered check stops after a time limit (12 s) or a size limit; the source checks still run in full.
- The instruction dictionary covers common Japanese and English phrasing (about 170 rules). A novel phrasing still shows up as hidden text, at a lower severity.

## Development

```text
packages/core   detection logic: PDF classification, DOCX, HTML rules, Unicode, phrases, severity, report (no DOM; runs in Node)
apps/web        Preact UI, browser engines (pdf.js differential rendering, sandboxed HTML layout), Playwright E2E
tools/fixtures  deterministic generator for the six sample documents
```

```bash
pnpm install
pnpm dev          # http://localhost:5173
pnpm verify       # lint, typecheck, unit tests, build, E2E
```

Stack: TypeScript 7, Vite 8, Preact 11 with signals, pdf.js 6.5, Vitest, Playwright and Biome. Tests: 874 unit tests for the detection core, 117 for the web app, and 50 Playwright end-to-end tests that run against both `vite preview` and the live deployment (`pnpm e2e:live`).

### Continuous integration

The GitHub Actions workflow lives at [`docs/ci/ci.yml`](docs/ci/ci.yml) (lint, typecheck, unit tests, build, E2E). It was committed outside `.github/workflows/` because the token that pushed this repository cannot create workflows. To turn it on, give the GitHub CLI the `workflow` scope and move the file:

```bash
gh auth refresh -h github.com -s workflow
```

```bash
mkdir -p .github/workflows && git mv docs/ci/ci.yml .github/workflows/ci.yml && git commit -m "ci: enable GitHub Actions" && git push
```

### Deploy

The site is a static Cloudflare Workers asset bundle with no Worker code. Security headers come from `apps/web/public/_headers`.

```bash
pnpm deploy       # pnpm build && wrangler deploy
```

## Responsible use

Aburidashi is a defensive tool. The bundled samples contain synthetic injections, written for this project, to demonstrate detection. Use the tool to check documents before an AI reads them, and do not treat its absence of findings as clearance.

## License

[MIT](LICENSE)
