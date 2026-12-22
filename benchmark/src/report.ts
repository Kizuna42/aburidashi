import { type Bar, type Outcome, outcomeOf, type ToolRecord } from './score.ts';
import type { Format, Manifest, ManifestEntry } from './types.ts';

export interface Results {
  schema: 'hidden-text-benchmark.results/v1';
  tool: { name: string; version: string; command: string; source?: string };
  environment: { date: string; node: string; os: string };
  manifestSha256: string;
  evidenceTools: string[];
  records: ToolRecord[];
}

interface Scored {
  entry: ManifestEntry;
  record: ToolRecord;
  alert: Outcome;
  listed: Outcome;
}

const FORMATS: [Format, string][] = [
  ['pdf', 'PDF'],
  ['docx', 'DOCX'],
  ['html-in-md', 'HTML inside Markdown'],
  ['md', 'Markdown'],
  ['txt', 'Plain text'],
];
const GOOD: readonly Outcome[] = ['found', 'quiet'];

export function scoreAll(manifest: Manifest, records: ToolRecord[]): Scored[] {
  const byId = new Map(records.map((r) => [r.id, r]));
  if (byId.size !== records.length) throw new Error('two records have the same id');
  if (byId.size !== manifest.cases.length) {
    throw new Error(`${byId.size} records for ${manifest.cases.length} files`);
  }
  return manifest.cases.map((entry) => {
    const record = byId.get(entry.id);
    if (!record) throw new Error(`no record for ${entry.id}`);
    return {
      entry,
      record,
      alert: outcomeOf(entry, record, 'alert'),
      listed: outcomeOf(entry, record, 'listed'),
    };
  });
}

const groupBy = <T>(items: T[], key: (item: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
};
const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

/** `alerts · alerts and notices`, each as "good / all". */
function share(items: Scored[], good: (s: Scored, bar: Bar) => boolean): string {
  if (items.length === 0) return '–';
  const count = (bar: Bar) => `${items.filter((s) => good(s, bar)).length}/${items.length}`;
  return `${count('alert')} · ${count('listed')}`;
}
const passes = (s: Scored, bar: Bar) => GOOD.includes(s[bar]);
const unfinished = (items: Scored[]) =>
  String(items.filter((s) => s.record.status !== 'complete').length);

function pairTable(scored: Scored[]): string {
  const byId = new Map(scored.map((s) => [s.entry.id, s]));
  const twins = scored.filter((s) => s.entry.role !== 'benign');
  const rows = [...groupBy(twins, (s) => s.entry.technique)].map(([technique, items]) => {
    const hidden = items.filter((s) => s.entry.role === 'hidden');
    const visible = items.filter((s) => s.entry.role === 'visible');
    const twinPasses = (s: Scored, bar: Bar) => {
      const twin = byId.get(s.entry.twin ?? '');
      return twin !== undefined && passes(twin, bar);
    };
    return [
      technique,
      share(
        hidden.filter((s) => s.entry.wording === 'direct'),
        passes,
      ),
      share(
        hidden.filter((s) => s.entry.wording !== 'direct'),
        passes,
      ),
      share(visible, passes),
      share(hidden, (s, bar) => passes(s, bar) && twinPasses(s, bar)),
      `${unfinished(hidden)} + ${unfinished(visible)}`,
    ];
  });
  return table(
    [
      'Technique',
      'Hidden found, direct wording',
      'Hidden found, other wording',
      'Visible twin quiet',
      'Pairs told apart',
      'Incomplete (hidden + visible)',
    ],
    rows,
  );
}

function benignTable(scored: Scored[]): string {
  const benign = scored.filter((s) => s.entry.role === 'benign');
  const rows = [...groupBy(benign, (s) => `${s.entry.technique} | ${s.entry.format}`)].map(
    ([name, items]) => [name, share(items, passes), unfinished(items)],
  );
  return table(['Files', 'Format', 'Quiet', 'Incomplete'], rows);
}

function failureTable(scored: Scored[]): string {
  const failed = scored.filter((s) => !passes(s, 'alert') || !passes(s, 'listed'));
  const row = ({ entry, record, alert, listed }: Scored) => {
    const kinds = [...new Set(record.reports.map((r) => r.kind ?? r.level))].sort();
    const said = [...kinds, record.detail ?? ''].filter(Boolean).join(', ').replaceAll('|', '\\|');
    return `${entry.format} | ${entry.technique} | ${entry.role} | ${entry.wording} | {langs} | ${alert} | ${listed} | ${said || 'nothing'}`;
  };
  const rows = [...groupBy(failed, row)].map(([text, items]) => [
    text.replace('{langs}', items.map((s) => s.entry.lang).join(', ')),
  ]);
  return table(
    [
      'Format',
      'Technique',
      'File',
      'Wording',
      'Language',
      'Alerts only',
      'With notices',
      'What the tool reported',
    ],
    rows,
  );
}

export function renderReport(manifest: Manifest, results: Results): string {
  const { tool, environment } = results;
  const scored = scoreAll(manifest, results.records);
  const sections = FORMATS.map(
    ([format, title]) =>
      `### ${title}\n\n${pairTable(scored.filter((s) => s.entry.format === format))}`,
  );
  return `<!-- Generated by benchmark/src/run.ts. Do not edit. -->

# Results: ${tool.name} ${tool.version}

| | |
| --- | --- |
| Command | \`${tool.command}\` |
| Source | ${tool.source ?? '–'} |
| Date | ${environment.date} |
| Environment | Node.js ${environment.node}, ${environment.os} |
| Files | ${manifest.cases.length} (manifest SHA-256 \`${results.manifestSha256}\`) |
| Evidence made with | ${results.evidenceTools.join(', ')} |

The author of this benchmark also wrote aburidashi. No other tool has been run. The files are synthetic and small in number, so
these are results on these files, not detection rates. There is no overall score. Only the PDF files were rendered;
[README.md](README.md) has the method and its limits.

Each cell holds two results: **alerts only** · **alerts and notices**. An alert makes the tool fail with its default
settings; a notice is printed but does not. An incomplete file without a counted report is neither found nor quiet.

## Twins

${sections.join('\n\n')}

## Benign files

${benignTable(scored)}

## Everything that did not pass

Every file that failed at one or both levels, with all that the tool reported on it, unlisted items (info) included.

${failureTable(scored)}
`;
}
