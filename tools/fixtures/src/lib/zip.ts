import JSZip from 'jszip';
import { FIXED_DATE } from './constants.ts';

/** A ZIP whose bytes depend only on its entries: fixed timestamps, fixed order, DEFLATE level 9. */
export async function deterministicZip(
  entries: [path: string, content: string][],
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [path, content] of entries)
    zip.file(path, content, { date: FIXED_DATE, createFolders: false });
  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
    platform: 'DOS',
  });
}
