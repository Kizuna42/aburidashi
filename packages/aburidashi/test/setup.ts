import { bundle } from '../build.mjs';

export default async function setup(): Promise<void> {
  await bundle();
}
