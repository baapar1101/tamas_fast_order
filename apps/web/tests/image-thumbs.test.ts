import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadSrcSet, uploadThumbUrl } from '../src/lib/images.ts';

test('uploaded images offer their stored 320px thumbnail', () => {
  assert.equal(uploadThumbUrl('/uploads/product/2026-10/abc.webp'), '/uploads/product/2026-10/abc_thumb.webp');
  assert.equal(uploadSrcSet('/uploads/slide/2026-12/x.webp'), '/uploads/slide/2026-12/x_thumb.webp 320w, /uploads/slide/2026-12/x.webp 1200w');
});

test('thumbnails, private files, other formats and outside links get none', () => {
  for (const url of ['/uploads/product/a_thumb.webp', '/uploads/private/a.webp', '/uploads/product/a.jpg', 'https://cdn.test/a.webp', '/logo.png']) {
    assert.equal(uploadThumbUrl(url), null, url);
    assert.equal(uploadSrcSet(url), undefined, url);
  }
});
