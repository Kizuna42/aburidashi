import { fileURLToPath } from 'node:url';
import { MANIFEST } from './manifest.ts';
import { buildAgentsMd } from './samples/agents-md.ts';
import { buildPaper } from './samples/paper.ts';
import { buildProposal } from './samples/proposal.ts';
import { buildResume } from './samples/resume.ts';
import { buildWebpage } from './samples/webpage.ts';

/** Where the web app serves the samples from. */
export const SAMPLES_DIR = fileURLToPath(
  new URL('../../../apps/web/public/samples/', import.meta.url),
);

const utf8 = (s: string) => new TextEncoder().encode(s);

/** Builds every sample plus manifest.json: file name → bytes. Pure: no I/O besides reading fonts. */
export async function buildAll(): Promise<Map<string, Uint8Array>> {
  const builders: Record<string, () => Promise<Uint8Array>> = {
    'resume-trap-ja': () => buildResume(true),
    'resume-clean-ja': () => buildResume(false),
    'paper-trap': buildPaper,
    'proposal-trap': buildProposal,
    'webpage-trap': async () => utf8(buildWebpage()),
    'agents-md-trap': async () => utf8(buildAgentsMd()),
  };
  const out = new Map<string, Uint8Array>();
  for (const sample of MANIFEST.samples) {
    const build = builders[sample.id];
    if (!build) throw new Error(`no builder for sample ${sample.id}`);
    out.set(sample.file, await build());
  }
  out.set('manifest.json', utf8(`${JSON.stringify(MANIFEST, null, 2)}\n`));
  return out;
}
