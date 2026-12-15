import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { brandWriteSchema, catalogQuerySchema, categoryWriteSchema, idSchema, installmentReceiptWriteSchema, orderItemsReplaceSchema, patchSchema, productCodeSchema, productPatchSchema, sheetBool } from '../src/schemas.js';

describe('shared schemas', () => {
  it('coerces positive integer ids and rejects invalid ids', () => {
    assert.equal(idSchema.parse('42'), 42);
    for (const value of [0, -1, 1.5, '3.14']) assert.throws(() => idSchema.parse(value));
  });

  it('normalizes spreadsheet boolean values', () => {
    for (const value of [true, 1, -1, 'TRUE', ' yes ', 'بله']) assert.equal(sheetBool.parse(value), true);
    for (const value of [false, 0, 'FALSE', 'no', '', null, undefined]) assert.equal(sheetBool.parse(value), false);
  });

  it('accepts existing and new numeric product codes without requiring a leading zero', () => {
    assert.equal(productCodeSchema.parse(' 01010112982 '), '01010112982');
    assert.equal(productCodeSchema.parse('1010112982'), '1010112982');
    assert.equal(productCodeSchema.parse('09190015'), '09190015');
    for (const value of ['ABC-01', '0', '', '1234567', '1234567890123']) {
      assert.throws(() => productCodeSchema.parse(value));
    }
  });

  it('parses the catalog stock switch from URL query strings', () => {
    assert.equal(catalogQuerySchema.parse({}).inStock, true);
    assert.equal(catalogQuerySchema.parse({ inStock: 'true' }).inStock, true);
    assert.equal(catalogQuerySchema.parse({ inStock: 'false' }).inStock, false);
    assert.equal(catalogQuerySchema.parse({ inStock: false }).inStock, false);
  });

  it('accepts a large curated bundle without allowing unbounded items', () => {
    const items = Array.from({ length: 100 }, (_, index) => ({ productId: `0${index + 1}`, qty: 1 }));
    assert.equal(productPatchSchema.parse({ bundleItems: items }).bundleItems?.length, 100);
    assert.throws(() => productPatchSchema.parse({ bundleItems: Array.from({ length: 201 }, () => items[0]) }));
  });

  it('patches only the fields that are sent, without write defaults', () => {
    assert.deepEqual(productPatchSchema.parse({ title: 'x' }), { title: 'x' });
    assert.deepEqual(productPatchSchema.parse({ price: '1200' }), { price: 1200 });
    assert.deepEqual(patchSchema(categoryWriteSchema).parse({ name: 'a' }), { name: 'a' });
    assert.deepEqual(patchSchema(brandWriteSchema).parse({ sortOrder: '3' }), { sortOrder: 3 });
    assert.equal(categoryWriteSchema.parse({ name: 'a', faName: 'ب' }).sortOrder, 0);
  });

  it('validates complete order item replacements', () => {
    assert.deepEqual(orderItemsReplaceSchema.parse({
      items: [{ productId: '01010113528', warehouse: 'kerman', qty: '2' }],
    }).items, [{ productId: '01010113528', warehouse: 'kerman', qty: 2 }]);
    assert.throws(() => orderItemsReplaceSchema.parse({ items: [] }));
    assert.throws(() => orderItemsReplaceSchema.parse({
      items: [{ productId: '01010113528', warehouse: 'kerman', qty: 0 }],
    }));
  });

  it('accepts stored receipt files and rejects unsafe receipt links', () => {
    assert.equal(installmentReceiptWriteSchema.parse({ receiptUrl: '/uploads/receipt.jpg' }).receiptUrl, '/uploads/receipt.jpg');
    assert.equal(installmentReceiptWriteSchema.parse({ receiptUrl: 'https://cdn.example.com/receipt.pdf' }).receiptUrl, 'https://cdn.example.com/receipt.pdf');
    assert.throws(() => installmentReceiptWriteSchema.parse({ receiptUrl: 'javascript:alert(1)' }));
  });
});

describe('creditManualGrantSchema', () => {
  it('accepts a customer, a whole-toman limit and a guarantee description', async () => {
    const { creditManualGrantSchema } = await import('../src/schemas.js');
    const parsed = creditManualGrantSchema.parse({ userId: '12', assignedCreditLimit: '50000000', guaranteeNote: ' چک صیادی ۱۲۳ بانک ملت ' });
    assert.equal(parsed.userId, 12);
    assert.equal(parsed.assignedCreditLimit, 50_000_000);
    assert.equal(parsed.guaranteeNote, 'چک صیادی ۱۲۳ بانک ملت');
  });

  it('refuses a zero limit and a missing guarantee', async () => {
    const { creditManualGrantSchema } = await import('../src/schemas.js');
    assert.equal(creditManualGrantSchema.safeParse({ userId: 1, assignedCreditLimit: 0, guaranteeNote: 'چک ضمانت' }).success, false);
    assert.equal(creditManualGrantSchema.safeParse({ userId: 1, assignedCreditLimit: 1000, guaranteeNote: ' ' }).success, false);
    assert.equal(creditManualGrantSchema.safeParse({ assignedCreditLimit: 1000, guaranteeNote: 'چک ضمانت' }).success, false);
  });
});

describe('creditManualGrantSchema credit kinds', () => {
  it('allows both kinds by default and needs at least one', async () => {
    const { creditManualGrantSchema } = await import('../src/schemas.js');
    const base = { userId: 1, assignedCreditLimit: 1000, guaranteeNote: 'چک ضمانت' };
    const parsed = creditManualGrantSchema.parse(base);
    assert.equal(parsed.allowCheque, true);
    assert.equal(parsed.allowWeekly, true);
    assert.equal(creditManualGrantSchema.parse({ ...base, allowWeekly: false }).allowWeekly, false);
    assert.equal(creditManualGrantSchema.safeParse({ ...base, allowCheque: false, allowWeekly: false }).success, false);
  });
});
