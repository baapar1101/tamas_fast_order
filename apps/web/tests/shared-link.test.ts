import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanSharedLink } from '../src/lib/sharedLink';

const clean = (url: string) => cleanSharedLink(new URL(url, 'https://tamasmarket.com'));

test('drops what a chat app sticks to the end of a link', () => {
  assert.equal(clean('/Prices*'), '/Prices');
  assert.equal(clean('/Prices%2A'), '/Prices');
  assert.equal(clean('/prices،'), '/prices');
  assert.equal(clean('/prices)»'), '/prices');
  assert.equal(clean('/prices\u200f'), '/prices');
  assert.equal(clean('/p/02030100271*'), '/p/02030100271');
  assert.equal(clean('/prices?list=samsung*'), '/prices?list=samsung');
  assert.equal(clean('/Prices*?fbclid=abc'), '/Prices?fbclid=abc');
  assert.equal(clean('/*'), '/');
});

test('leaves real addresses alone', () => {
  for (const url of ['/', '/prices', '/p/01010113771', '/shop?q=a*b', '/p/a%20b', '/shop?q=%DA%AF%D9%88%D8%B4%DB%8C', '/p/%E0%A4%A', '/shop#top*']) {
    assert.equal(clean(url), null, url);
  }
});

test('keeps the encoding of the part it does not cut', () => {
  assert.equal(clean('/shop?q=%DA%AF%D9%88%D8%B4%DB%8C*'), '/shop?q=%DA%AF%D9%88%D8%B4%DB%8C');
});
