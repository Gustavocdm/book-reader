import test from 'node:test';
import assert from 'node:assert/strict';
import { createBlobRangeTransport } from '../src/pdf-source.mjs';

test('reads only requested PDF bytes and ignores completed reads after abort', async () => {
  class Transport {
    constructor(length) { this.length = length; this.chunks = []; }
    onDataRange(begin, data) { this.chunks.push([begin, Array.from(data)]); }
  }
  const range = createBlobRangeTransport({ PDFDataRangeTransport: Transport }, new Blob(['abcdefgh']));
  await range.requestDataRange(2, 5);
  assert.equal(range.length, 8);
  assert.deepEqual(range.chunks, [[2, [99, 100, 101]]]);
  range.abort();
  await range.requestDataRange(5, 8);
  assert.equal(range.chunks.length, 1);
});
