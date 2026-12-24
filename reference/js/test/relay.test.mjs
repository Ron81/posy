import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFrame, grantDeclaration } from '../dist/index.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../testvectors/relay');
const load = (name) => JSON.parse(readFileSync(join(DIR, name), 'utf8')).vectors;

test('relay vectors: frames', () => {
  for (const v of load('frames.json')) {
    const bytes = Uint8Array.from(v.frame === '' ? [] : v.frame.split(' ').map((h) => parseInt(h, 16)));
    assert.equal(checkFrame(bytes, v.allowed, v.extra_counts ?? undefined), v.counts_as ?? 'forward', v.name);
  }
});

test('relay vectors: grants', () => {
  for (const v of load('grants.json')) {
    const { sends, extra } = v.declaration;
    const got = grantDeclaration(sends, extra && { bones: extra.bones.length, values: extra.values.length }, { grants: v.server.grants, extraMax: v.server.extra_max });
    assert.deepEqual(got, v.allowed, v.name);
  }
});
