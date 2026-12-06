import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from '@e965/xlsx';
import { matchImportHeaders, normalizeImportValues, PRODUCT_IMPORT_TRACKING_SITES, productWriteSchema, type ProductImportRowResult } from '@tamas/shared';
import { buildResultWorkbook, buildTemplateWorkbook, parseImportWorkbook, PRODUCTS_SHEET } from '../src/admin/components/productImportExcel';

test('headers are recognised by label, alias or key, loosely', () => {
  const match = matchImportHeaders(['کد محصول *', 'عنوان كالا', 'قیمت فروش (تومان)', 'یادداشت من', 'موجودی', 'Price', '']);
  assert.deepEqual(match.columns.map((c) => c.key), ['productId', 'title']);
  assert.deepEqual(match.ignored, ['قیمت فروش (تومان)', 'یادداشت من', 'موجودی', 'Price']);
  assert.deepEqual(match.duplicates, []);
  assert.deepEqual(match.missingRequired, []);
  assert.deepEqual(matchImportHeaders(['قیمت']).missingRequired, ['productId', 'title']);
});

test('cell values are cleaned into what the product schema accepts', () => {
  const values = normalizeImportValues({
    productId: '۱۰۴۰۰۱۲۳۴۵',
    title: '  قاب  ',
    promotion: 'بله',
    status: 'غیرفعال',
    gallery: 'https://a.test/1.webp | https://a.test/2.webp',
    color: '',
  });
  assert.deepEqual(values, {
    productId: '1040012345', title: 'قاب', promotion: true, status: 'inactive',
    gallery: ['https://a.test/1.webp', 'https://a.test/2.webp'],
  });
  const parsed = productWriteSchema.parse(values);
  assert.equal(parsed.price, 0);
  assert.equal(parsed.stock, 0);
  assert.deepEqual(normalizeImportValues({ ...{ price: 1250000, stock: 25 }, title: 'قاب' }), { title: 'قاب' });
  assert.equal(parsed.promotion, true);
  // A product code typed as a number keeps all its digits.
  assert.equal(normalizeImportValues({ productId: 1040012345 }).productId, '1040012345');
  // Unreadable numbers stay as text so validation names the column.
  assert.equal(productWriteSchema.safeParse(normalizeImportValues({ productId: '1040012345', title: 'x', weight: 'زیاد' })).success, false);
});

test('template → filled file → import rows → result file that can be imported again', () => {
  const template = buildTemplateWorkbook(XLSX, ['categoryName'], {
    categories: [{ name: 'case', faName: 'قاب' }],
    brands: [{ name: 'samsung', faName: 'سامسونگ' }],
  });
  const book = XLSX.read(template, { type: 'array' });
  assert.deepEqual(book.SheetNames, [PRODUCTS_SHEET, 'راهنما', 'دسته‌بندی‌ها', 'برندها']);
  const headers = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[PRODUCTS_SHEET]!, { header: 1 })[0];
  assert.deepEqual(headers, ['کد محصول *', 'عنوان کالا *', 'دسته‌بندی']);

  // The admin fills two rows, leaves a blank line and adds a note column.
  const sheet = book.Sheets[PRODUCTS_SHEET]!;
  XLSX.utils.sheet_add_aoa(sheet, [
    ['1040012345', 'قاب A57', 'قاب', 'یادداشت'],
    [],
    ['abc', 'قاب A18', 'قاب'],
  ], { origin: 'A2' });
  XLSX.utils.sheet_add_aoa(sheet, [['توضیح من']], { origin: 'D1' });
  const filled = XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as Uint8Array;

  const parsed = parseImportWorkbook(XLSX, filled);
  assert.equal(parsed.sheetName, PRODUCTS_SHEET);
  assert.deepEqual(parsed.match.ignored, ['توضیح من']);
  assert.deepEqual(parsed.rows.map((row) => row.rowNumber), [2, 4]);
  assert.deepEqual(parsed.rows[0]!.values, { productId: '1040012345', title: 'قاب A57', categoryName: 'قاب' });

  const results: ProductImportRowResult[] = [
    { rowNumber: 2, status: 'created', productId: '1040012345', title: 'قاب A57', id: 77, message: 'کالا ساخته شد.' },
    { rowNumber: 4, status: 'error', productId: 'abc', title: 'قاب A18', message: 'ستون «کد محصول»: کد محصول باید فقط عدد باشد.' },
  ];
  const resultFile = buildResultWorkbook(XLSX, parsed, results);
  const resultBook = XLSX.read(resultFile, { type: 'array' });
  const resultRows = XLSX.utils.sheet_to_json<unknown[]>(resultBook.Sheets[resultBook.SheetNames[0]!]!, { header: 1 });
  assert.deepEqual(resultRows[0]!.slice(0, 4), ['ردیف در فایل', 'نتیجه', 'توضیح', 'شناسه در سایت']);
  assert.deepEqual(resultRows[1]!.slice(0, 5), [2, 'ایجاد شد', 'کالا ساخته شد.', 77, '1040012345']);
  assert.equal(resultRows[2]![1], 'خطا');

  // Re-importing the result file reads the product columns and ignores the outcome columns.
  const again = parseImportWorkbook(XLSX, resultFile);
  assert.deepEqual(again.match.columns.map((c) => c.key), ['productId', 'title', 'categoryName']);
  assert.equal(again.rows.length, 2);
  assert.equal(again.rows[1]!.values.productId, 'abc');
});

test('a sheet without known headers is rejected with a clear message', () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2]]), 'Sheet1');
  assert.throws(() => parseImportWorkbook(XLSX, XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as Uint8Array), /سطر عنوان ستون‌ها/);
});

test('the template drops down the site categories and brands and flags typos', () => {
  const file = buildTemplateWorkbook(XLSX, ['categoryName', 'brandName'], {
    categories: [{ name: 'case', faName: 'قاب' }, { name: 'glass', faName: 'گلس' }],
    brands: [{ name: 'samsung', faName: 'سامسونگ' }],
  });
  const zip = XLSX.CFB.read(file, { type: 'array' });
  const text = (path: string) => new TextDecoder().decode(XLSX.CFB.find(zip, path)!.content as Uint8Array);
  const sheet = text('/xl/worksheets/sheet1.xml');
  // Columns: A code, B title, C category, D brand.
  assert.match(sheet, /<dataValidations count="2">/);
  assert.match(sheet, /sqref="C2:C5001"><formula1>'دسته‌بندی‌ها'!\$A\$2:\$A\$3<\/formula1>/);
  assert.match(sheet, /sqref="D2:D5001"><formula1>'برندها'!\$A\$2:\$A\$2<\/formula1>/);
  assert.match(sheet, /<conditionalFormatting sqref="C2:C5001">.*COUNTIF\('دسته‌بندی‌ها'!\$A\$2:\$A\$3,TRIM\(C2\)\)/);
  assert.ok(sheet.indexOf('<dataValidations') > sheet.indexOf('</sheetData>'));
  assert.ok(sheet.indexOf('<dataValidations') < sheet.indexOf('<ignoredErrors'));
  assert.match(sheet, /rightToLeft="1"/);
  assert.match(text('/xl/styles.xml'), /<dxfs count="1">/);
  // The file still reads back as a normal template.
  const book = XLSX.read(file, { type: 'array' });
  assert.deepEqual(XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[PRODUCTS_SHEET]!, { header: 1 })[0], ['کد محصول *', 'عنوان کالا *', 'دسته‌بندی', 'برند']);
  assert.deepEqual(XLSX.utils.sheet_to_json<unknown[]>(book.Sheets['دسته‌بندی‌ها']!, { header: 1 })[1], ['قاب', 'case']);
  // Without those columns the file is left as SheetJS wrote it.
  const plain = buildTemplateWorkbook(XLSX, [], { categories: [{ name: 'case', faName: 'قاب' }], brands: [] });
  assert.doesNotMatch(new TextDecoder().decode(XLSX.CFB.find(XLSX.CFB.read(plain, { type: 'array' }), '/xl/worksheets/sheet1.xml')!.content as Uint8Array), /dataValidation/);
});

test('update workbook reads a different image source on each row, including hyperlinks', () => {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['کد محصول', 'لینک دیجی‌کالا', 'گالری', 'عکس', 'قیمت فروش', 'موجودی'],
    ['01010113073', 'صفحه محصول', null, null, 900, 12],
    ['01010113074', null, '/uploads/one.webp | /uploads/two.webp'],
    ['01010113075', null, null, 'https://images.example.com/model.webp'],
  ]);
  sheet.B2!.l = { Target: 'https://www.digikala.com/product/dkp-123456/' };
  XLSX.utils.book_append_sheet(book, sheet, PRODUCTS_SHEET);
  const parsed = parseImportWorkbook(XLSX, XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as Uint8Array, 'update');
  assert.deepEqual(parsed.match.missingRequired, []);
  assert.deepEqual(parsed.match.ignored, ['قیمت فروش', 'موجودی']);
  assert.deepEqual(parsed.rows.map((row) => normalizeImportValues(row.values)), [
    { productId: '01010113073', digikalaLink: 'https://www.digikala.com/product/dkp-123456/' },
    { productId: '01010113074', gallery: ['/uploads/one.webp', '/uploads/two.webp'] },
    { productId: '01010113075', imageUrl: 'https://images.example.com/model.webp' },
  ]);
});

test('tracking template is edit-only and reads populated supplier links and Excel hyperlinks', () => {
  const keys = PRODUCT_IMPORT_TRACKING_SITES.map(({ key }) => key);
  const taxonomy = { categories: [], brands: [] };
  const create = XLSX.read(buildTemplateWorkbook(XLSX, keys, taxonomy), { type: 'array' });
  const headers = (book: XLSX.WorkBook) => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[PRODUCTS_SHEET]!, { header: 1 })[0];
  assert.deepEqual(headers(create), ['کد محصول *', 'عنوان کالا *']);
  const book = XLSX.read(buildTemplateWorkbook(XLSX, keys, taxonomy, 'update'), { type: 'array' });
  assert.deepEqual(headers(book), ['کد محصول *', 'لینک رهگیری اکسون‌تل', 'لینک رهگیری همراه‌تل', 'لینک رهگیری کسری‌پلاس']);
  const sheet = book.Sheets[PRODUCTS_SHEET]!;
  XLSX.utils.sheet_add_aoa(sheet, [['01010113073', 'https://exontel.com/product/42', 'همراه‌تل', null]], { origin: 'A2' });
  sheet.C2!.l = { Target: 'https://hamrahtel.com/product/72' };
  const read = parseImportWorkbook(XLSX, XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as Uint8Array, 'update');
  assert.deepEqual(read.match.missingRequired, []);
  assert.deepEqual(normalizeImportValues(read.rows[0]!.values), {
    productId: '01010113073', exonTrackingUrl: 'https://exontel.com/product/42', hamrahTrackingUrl: 'https://hamrahtel.com/product/72',
  });
});
