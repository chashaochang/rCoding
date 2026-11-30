import test from 'node:test';
import assert from 'node:assert/strict';
import { piImageHeader } from './pi-agent-image-header.js';

test('Pi 图像头解析JPEG、GIF和三种WebP编码，损坏或截断头不通过', () => {
  const gif = Buffer.alloc(10); gif.write('GIF89a'); gif.writeUInt16LE(20, 6); gif.writeUInt16LE(30, 8);
  assert.deepEqual(piImageHeader(gif), { mimeType: 'image/gif', width: 20, height: 30 });
  const jpeg = Buffer.from([255,216,255,224,0,2,255,192,0,7,8,0,30,0,20]);
  assert.deepEqual(piImageHeader(jpeg), { mimeType: 'image/jpeg', width: 20, height: 30 });
  const webp = Buffer.alloc(30); webp.write('RIFF'); webp.write('WEBP', 8); webp.write('VP8X', 12);
  webp.writeUIntLE(19, 24, 3); webp.writeUIntLE(29, 27, 3);
  assert.deepEqual(piImageHeader(webp), { mimeType: 'image/webp', width: 20, height: 30 });
  webp.fill(0, 20); webp.write('VP8L', 12); webp[20] = 47; webp.writeUInt32LE(19 | (29 << 14), 21);
  assert.equal(piImageHeader(webp)?.height, 30);
  webp.fill(0, 20); webp.write('VP8 ', 12); Buffer.from([157,1,42]).copy(webp, 23);
  webp.writeUInt16LE(20, 26); webp.writeUInt16LE(30, 28);
  assert.equal(piImageHeader(webp)?.width, 20);
  for (let i = 0; i < jpeg.length; i++) assert.equal(piImageHeader(jpeg.subarray(0, i)), undefined);
  assert.equal(piImageHeader(Buffer.from('not an image')), undefined);
});
