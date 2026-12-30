import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogReaderFor, parseExonPage, parseHamrahPage } from '../src/services/tracking/site-catalog.js';
import { planLink, type LinkState, type LinkTarget } from '../src/services/tracking/plan-link.js';
import { linkableChoice, matchPrompt, readVerdicts, type AiQuestion } from '../src/services/tracking/ai-match.js';
import type { MatchOutcome } from '../src/services/tracking/matcher.js';
import { askAiJson, type AiConfig } from '../src/services/supplier-ai.js';

const hamrah = catalogReaderFor({ name: 'x', baseUrl: 'https://www.hamrahtel.com/' })!;
const exon = catalogReaderFor({ name: 'اکسون‌تل', baseUrl: null })!;

function variant(name: string, quantityAvailable: number, amount: number | null, currency = 'IRT', color = name) {
  return {
    name, quantityAvailable, attributes: [{ attribute: { slug: 'color' }, values: [{ name: color }] }],
    pricing: amount === null ? null : { price: { gross: { amount, currency } } },
  };
}
const hamrahPage = (variants: unknown[], node = {}, pageInfo = { hasNextPage: false, endCursor: null as string | null }) => ({
  data: { products: { pageInfo, edges: [{ node: { name: 'Galaxy A07 64GB RAM 4GB', slug: 'galaxy-a07', isAvailable: true, isAvailableForPurchase: true, variants, ...node } }] } },
});

test('Hamrahtel: one item per colour, at the cheapest offer that can be bought', () => {
  const { items, next } = parseHamrahPage(hamrahPage([
    variant('مشکی', 50, 42_010_000), variant('مشکی', 42, 407_990_000, 'IRR'), variant('مشکی', 0, 34_700_000), variant('سبز', 25, 29_000_000),
  ]));
  assert.equal(next, null);
  assert.deepEqual(items.map(({ colorLabels, price, quantity, inStock }) => [colorLabels[0], price, quantity, inStock]), [
    ['مشکی', 40_799_000, 42, true], ['سبز', 29_000_000, 25, true],
  ]);
  assert.equal(items[0]!.url, 'https://hamrahtel.com/products/galaxy-a07');
});

test('Hamrahtel: closed products are out of stock, unknown currencies are no price, and a bad page is an error', () => {
  assert.equal(parseHamrahPage(hamrahPage([variant('مشکی', 5, 41_000_000)], { isAvailableForPurchase: false })).items[0]!.inStock, false);
  const [dollar] = parseHamrahPage(hamrahPage([variant('مشکی', 5, 410, 'USD')])).items;
  assert.deepEqual([dollar!.price, dollar!.inStock], [null, true]);
  assert.equal(parseHamrahPage(hamrahPage([variant('مشکی', 5, null)])).items[0]!.price, null);
  assert.throws(() => parseHamrahPage({ errors: [{}], data: { products: null } }), /شکل پاسخ/);
  assert.throws(() => parseHamrahPage(hamrahPage([], {}, { hasNextPage: true, endCursor: null })), /صفحهٔ بعدی/);
});

test('Exontel: each variant is its own item and only a priced, purchasable one is in stock', () => {
  const colour = (label: string) => [{ groupName: 'رنگ', label }];
  const { items, totalPages } = parseExonPage({ data: { totalPages: 2, items: [{ id: 25, name: 'Samsung Galaxy A07 64GB RAM 4', variants: [
    { id: 1, name: 'سبز تیره (Dark Green)', price: 42_000_000, attributes: colour('سبز'), purchasableQuantity: 2, isPurchasable: true },
    { id: 2, name: 'مشکی', price: 0, attributes: colour('مشکی'), purchasableQuantity: 3, isPurchasable: true },
    { id: 3, name: 'سفید', price: 42_000_000, attributes: colour('سفید'), purchasableQuantity: 3, isPurchasable: false },
  ] }] } });
  assert.equal(totalPages, 2);
  assert.deepEqual(items.map(({ itemKey, price, quantity }) => [itemKey, price, quantity]), [['v1', 42_000_000, 2], ['v2', null, 0], ['v3', 42_000_000, 0]]);
  assert.deepEqual(items[0]!.colorLabels, ['سبز تیره (Dark Green)', 'سبز']);
});

test('page addresses lead to their product, and other sites have no reader', () => {
  assert.equal(hamrah.productKey('https://hamrahtel.com/products/galaxy-a07?source=shop'), 'galaxy-a07');
  assert.equal(hamrah.productKey('https://hamrahtel.com/products/'), null);
  assert.equal(exon.productKey('https://exontel.com/product/exp-25/galaxy'), 'exp-25');
  assert.equal(exon.productKey('not a url'), null);
  assert.equal(catalogReaderFor({ name: 'همراه‌تل', baseUrl: 'https://hamrahtel.com.example/' }), null);
  assert.equal(catalogReaderFor({ name: 'کسری‌پلاس', baseUrl: 'https://www.tchbusiness.ir/' }), null);
});

const url = (id: number) => `https://exontel.com/product/exp-${id}`;
const context = { error: 'نیست', canAdd: true, samePage: (a: string, b: string) => exon.productKey(a) === exon.productKey(b) };
const typed: LinkState = { url: url(1), itemId: null, matchSource: 'link', matchConfidence: null, matchReason: null, drivesPrice: true };
const target = (id: number, source: LinkTarget['source'] = 'auto'): LinkTarget => ({ itemId: id * 10, url: url(id), source, confidence: 98, reason: 'یکی است' });
const written = (plan: ReturnType<typeof planLink>) => { assert.equal(plan.action, 'write'); return plan as Extract<typeof plan, { action: 'write' }>; };

test('a new match is watch-only; a verified link keeps its price permission', () => {
  assert.equal(written(planLink(null, target(1), context)).values.drivesPrice, false);
  const kept = written(planLink(typed, target(1), context)).values;
  assert.deepEqual([kept.matchSource, kept.drivesPrice, kept.itemId], ['link', true, 10]);
  assert.equal(planLink(null, target(1), { ...context, canAdd: false }).action, 'keep');
});

test('a corrected address loses the price permission and remembers the old one', () => {
  const first = written(planLink(typed, target(2), context)).values;
  assert.deepEqual([first.url, first.matchSource, first.drivesPrice], [url(2), 'auto', false]);
  assert.match(first.matchReason!, /لینک قبلی: .*exp-1$/);
  assert.deepEqual(written(planLink(first, target(2), context)).values, first);
});

test('the AI alone never starts setting a price', () => {
  const byAi = written(planLink(typed, target(1, 'ai'), context)).values;
  assert.deepEqual([byAi.matchSource, byAi.drivesPrice], ['ai', false]);
  assert.equal(written(planLink({ ...byAi, drivesPrice: true }, target(1, 'ai'), context)).values.drivesPrice, true);
});

test('without a match: system links go, typed, driving and confirmed links stay with the reason', () => {
  const auto: LinkState = { ...typed, itemId: 10, matchSource: 'auto', drivesPrice: false };
  assert.equal(planLink(auto, null, context).action, 'remove');
  assert.equal(planLink(null, null, context).action, 'keep');
  assert.equal(written(planLink({ ...auto, drivesPrice: true }, null, context)).error, 'نیست');
  assert.deepEqual([written(planLink(typed, null, context)).error, written(planLink(typed, null, context)).values.itemId], ['نیست', null]);
  const confirmed = written(planLink({ ...auto, matchSource: 'confirmed' }, null, context));
  assert.deepEqual([confirmed.values.matchSource, confirmed.values.itemId], ['confirmed', 10]);
  assert.match(confirmed.error!, /تأیید کرده بودید/);
});

const question: AiQuestion = {
  key: 'q1', productId: 1, phone: { title: 'Redmi Note 17 256/8 GB', colour: 'آبی', other_colours: ['مشکی'] },
  candidates: [{ itemId: 10, itemKey: 'v10', title: 'Redmi Note 17', colour: 'سبز (Teal)' }, { itemId: 11, itemKey: 'v11', title: 'Redmi Note 17', colour: 'بنفش' }],
};
const outcome: MatchOutcome = { status: 'review', gap: null, candidates: [
  { itemId: 10, confidence: 50, reason: '', colorOnly: true }, { itemId: 11, confidence: 25, reason: '', colorOnly: false },
] };

test('AI answers count only when they name a real candidate', () => {
  const answer = (choice: unknown, confidence: unknown = 95) => readVerdicts([question], { results: [{ id: 1, choice, confidence, reason: 'همان رنگ است' }] }).get('q1');
  assert.equal(answer(1)?.choice, 'v10');
  assert.equal(answer(null)?.choice, null);
  for (const wrong of [0, 3, 1.5, 'v10']) assert.equal(answer(wrong), undefined);
  assert.equal(answer(1, 400), undefined);
  assert.equal(readVerdicts([question], { results: [{ id: 7, choice: 1, confidence: 95 }] }).size, 0);
  assert.equal(readVerdicts([question], 'x').size, 0);
});

test('the AI links only a colour doubt, confidently, to an item nobody holds', () => {
  const verdict = { choice: 'v10', confidence: 95, reason: '' };
  assert.equal(linkableChoice(outcome, question, verdict, new Set())?.itemId, 10);
  assert.equal(linkableChoice(outcome, question, { ...verdict, confidence: 89 }, new Set()), null);
  assert.equal(linkableChoice(outcome, question, { ...verdict, choice: null }, new Set()), null);
  assert.equal(linkableChoice(outcome, question, { ...verdict, choice: 'v11' }, new Set()), null, 'region and bundle doubts stay with a person');
  assert.equal(linkableChoice(outcome, question, verdict, new Set([10])), null);
});

test('the AI request carries product names only and reads fenced JSON', async () => {
  const config: AiConfig = { provider: 'openai_compatible', model: 'm', apiKey: 'key', baseUrl: 'https://ai.example/v1', proxyUrl: '' };
  const prompt = matchPrompt([question]);
  assert.ok(prompt.includes('سبز (Teal)') && !prompt.includes('v10') && !prompt.includes('"key"'));
  let sent: { url: string; body: any } | undefined;
  const reply = (content: string, finish = 'stop', status = 200) => async (target: string, _headers: unknown, body: unknown) => {
    sent = { url: target, body };
    return { status, json: { choices: [{ finish_reason: finish, message: { content } }] } };
  };
  assert.deepEqual(await askAiJson(config, prompt, 4_000, reply('```json\n{"results":[]}\n```')), { results: [] });
  assert.equal(sent!.url, 'https://ai.example/v1/chat/completions');
  assert.equal(sent!.body.max_tokens, 4_000);
  await assert.rejects(askAiJson(config, prompt, 4_000, reply('no')), /JSON/);
  await assert.rejects(askAiJson(config, prompt, 4_000, reply('{}', 'length')), /سقف خروجی/);
  await assert.rejects(askAiJson(config, prompt, 4_000, reply('{}', 'stop', 500)), /500/);
});
