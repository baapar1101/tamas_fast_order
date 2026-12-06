import assert from 'node:assert/strict';
import test from 'node:test';
import { multipartFileHeader } from '../src/services/telegram.js';

const header = (fileName: string, field = 'photo') => multipartFileHeader('B', field, fileName, 'image/jpeg').toString('utf8');

test('file parts carry a plain filename, or Telegram reads them as a URL string', () => {
  const photo = header('mobile-day.jpg');
  assert.match(photo, /name="photo"; filename="mobile-day\.jpg"; filename\*=UTF-8''mobile-day\.jpg\r\n/);
  assert.match(photo, /\r\nContent-Type: image\/jpeg\r\n\r\n$/);
});

test('Persian file names keep the extension in the ASCII fallback and the full name in filename*', () => {
  const excel = header('لیست قیمت موبایل.xlsx', 'document');
  assert.match(excel, /filename="file\.xlsx"/);
  assert.ok(excel.includes(`filename*=UTF-8''${encodeURIComponent('لیست قیمت موبایل.xlsx')}`));
  // Quotes and line breaks never reach the header.
  const odd = header('price list "A"\r\n.jpg');
  assert.match(odd, /filename="price_list__A\.jpg"/);
  assert.equal(odd.split('\r\n').length, 5, 'no injected header lines');
});
