/**
 * Pictures for apps: made from a description through the gateway, or supplied
 * by the person. Both are kept in .pictures/ under a hash of what they are, so
 * the same description is only paid for once.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GATEWAY_KEY, GATEWAY_URL, IMAGE_MODEL, PICTURES_DIR } from './config.js';
import { setOutput, withSpan } from './telemetry.js';

export type Shape = 'square' | 'wide';
const SIZES: Record<Shape, string> = { square: '1024x1024', wide: '1536x1024' };
export const FILE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };

const STYLE = 'Editorial photograph for a website, natural light, uncluttered. No text, lettering, logos or watermarks, and nobody recognisable.';

const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex').slice(0, 24);
const fileFor = (about: string, shape: Shape) => `${hash(`${IMAGE_MODEL}\n${shape}\n${about}`)}.webp`;
const making = new Map<string, Promise<string>>();

function keep(name: string, data: Buffer): string {
  fs.mkdirSync(PICTURES_DIR, { recursive: true });
  fs.writeFileSync(path.join(PICTURES_DIR, name), data);
  return `/pictures/${name}`;
}

export const keepFile = (data: Buffer, type: string): string => keep(`${hash(data)}.${FILE_TYPES[type]}`, data);

export function findPicture(about: string, shape: Shape): string | undefined {
  const name = fileFor(about, shape);
  return fs.existsSync(path.join(PICTURES_DIR, name)) ? `/pictures/${name}` : undefined;
}

export function makePicture(about: string, shape: Shape): Promise<string> {
  if (IMAGE_MODEL === 'off') return Promise.reject(new Error('Making pictures is turned off on this server.'));
  const name = fileFor(about, shape);
  const under = making.get(name);
  if (under) return under;
  const made = withSpan('make picture', 'TOOL', { 'tool.name': 'picture', 'input.value': about }, async (span) => {
    const response = await fetch(`${GATEWAY_URL}/v1/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${GATEWAY_KEY}` },
      body: JSON.stringify({ model: IMAGE_MODEL, prompt: `${about}. ${STYLE}`, size: SIZES[shape], quality: 'low', output_format: 'webp', output_compression: 75, n: 1 }),
      signal: AbortSignal.timeout(90_000),
    });
    const body = (await response.json().catch(() => ({}))) as { data?: Array<{ b64_json?: string }>; error?: { message?: string } };
    const data = body.data?.[0]?.b64_json;
    if (!response.ok || !data) throw new Error(body.error?.message ?? `The picture model answered ${response.status}.`);
    const url = keep(name, Buffer.from(data, 'base64'));
    setOutput(span, url);
    return url;
  }).finally(() => making.delete(name));
  making.set(name, made);
  return made;
}
