import assert from 'node:assert/strict';
import test from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import { orderFilterQuery, orderFilters, orderSearch, orderSorting, searchWords } from '../src/services/order-list.js';

const render = (part: Parameters<PgDialect['sqlToQuery']>[0]) => new PgDialect().sqlToQuery(part);

test('one name typed with Arabic letters, Persian digits or a joiner searches the same', () => {
  assert.deepEqual(searchWords(' صفي  نتاج '), ['صفی', 'نتاج']);
  assert.deepEqual(searchWords('۰۹۱۲٣٤'), ['091234']);
  assert.deepEqual(searchWords('علی\u200cرضا'), ['علی', 'رضا']);
});

test('every searched word must match, and wildcards are plain characters', () => {
  assert.equal(orderSearch('  '), undefined);
  const { params } = render(orderSearch('محمد 50%_')!);
  assert.equal(params.filter((p) => p === '%محمد%').length, 4);
  assert.equal(params.filter((p) => p === '%50\\%\\_%').length, 4);
});

test('deleted orders never show and status «all» adds no filter', () => {
  assert.equal(render(orderFilters({ status: 'all' })!).sql, '"orders"."deleted_at" is null');
  assert.deepEqual(render(orderFilters({ status: 'new' })!).params, ['new']);
});

test('the default order is newest first and every sort ends in a stable order', () => {
  const q = orderFilterQuery.parse({});
  assert.deepEqual(orderSorting(q).map((s) => render(s).sql), ['"orders"."created_at" desc', '"orders"."id" desc']);
  assert.deepEqual(orderSorting({ sort: 'total', dir: 'asc' }).map((s) => render(s).sql),
    ['"orders"."total" asc', '"orders"."created_at" desc', '"orders"."id" desc']);
  assert.throws(() => orderFilterQuery.parse({ sort: 'phone' }));
});
