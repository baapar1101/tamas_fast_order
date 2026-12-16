import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { compileFormula, consumerPrice, FormulaError, mobileSupplierSellPrice, pickRule, printedMobileCost, type PriceRule } from '../src/services/supplier-pricing.js';
import { bestMatch, matchScore, sameSupplierPhone, supplierMatchKey } from '../src/services/supplier-matching.js';
import { verifiedPhoneSnapshot } from '../src/services/target-tracking.js';
import { extractPriceList, parseExtraction, requestFor, responseText, type AiConfig } from '../src/services/supplier-ai.js';
import { gramProxy, isOriginalFileFor, isPriceListPost, type ChannelPost } from '../src/services/supplier-telegram.js';
import { toToman } from '../src/services/suppliers.js';

test('mobile price lists use the printed amounts and apply the supplier unit only once', () => {
  const format = { priceMultiplier: 1000, priceUnit: 'toman' };
  assert.equal(printedMobileCost('52500-53000', format), 52_500_000);
  assert.equal(printedMobileCost('۵۳٬۰۰۰ تا ۵۲٬۵۰۰', format), 52_500_000);
  assert.equal(printedMobileCost('١٩٠٬٠٠٠', format), 190_000_000);
  assert.equal(printedMobileCost('1,900,000,000', { priceMultiplier: 1, priceUnit: 'rial' }), 190_000_000);
  assert.equal(printedMobileCost('ناموجود', format), null);
  assert.equal(printedMobileCost('128/4', format), null);
  assert.equal(printedMobileCost('52,500-?', format), null);
});

/* ------------------------------ formulas ------------------------------ */

test('mobile supplier tiers are inclusive and round to the nearest price ending in 99,000', () => {
  assert.equal(mobileSupplierSellPrice(37_268_426), 38_099_000);
  assert.equal(mobileSupplierSellPrice(37_337_000), 38_199_000);
  assert.equal(mobileSupplierSellPrice(50_000_000), 51_199_000);
  assert.equal(mobileSupplierSellPrice(50_000_001), 51_099_000);
  assert.equal(mobileSupplierSellPrice(100_000_000), 102_099_000);
  assert.equal(mobileSupplierSellPrice(100_000_001), 101_799_000);
  assert.equal(mobileSupplierSellPrice(200_000_000), 203_599_000);
  assert.equal(mobileSupplierSellPrice(200_000_001), 202_999_000);
  assert.equal(mobileSupplierSellPrice(300_000_000), 304_499_000);
  assert.equal(mobileSupplierSellPrice(300_000_001), 303_599_000);
});

test('formulas use cost, arithmetic and rounding to a step', () => {
  assert.equal(compileFormula('cost * 1.05').run(10_000_000), 10_500_000);
  assert.equal(compileFormula('round(cost * 1.04 + 150000, 10000)').run(12_345_000), 12_990_000);
  assert.equal(compileFormula('ceil(cost + cost * 3 / 100, 100000)').run(20_010_000), 20_700_000);
  assert.equal(compileFormula('max(cost + 300000, cost * 1.02)').run(10_000_000), 10_300_000);
  assert.equal(compileFormula('قیمت × ۱٫۱').run(1000), 1100);
  assert.equal(compileFormula('(cost + 1_000) * 2').run(500), 3000);
  assert.equal(compileFormula('-(-cost)').run(7), 7);
});

test('formulas never run code and explain mistakes in Persian', () => {
  for (const bad of ['process.exit()', 'cost; 1', 'cost * ', 'foo(cost)', 'bar + 1', '12000', 'round(cost, 0)', '']) {
    assert.throws(() => compileFormula(bad).run(1000), FormulaError, bad);
  }
  assert.throws(() => compileFormula('cost / (cost - cost)').run(5), FormulaError);
});

const rule = (over: Partial<PriceRule>): PriceRule => ({
  id: 1, supplierId: null, name: 'پایه', priority: 100, matchText: '', minCost: null, maxCost: null, formula: 'cost * 1.05', isActive: true, ...over,
});

test('the supplier-specific, most urgent fitting rule prices a row', () => {
  const rules = [
    rule({ id: 1, name: 'همه', formula: 'cost * 1.05' }),
    rule({ id: 2, name: 'آیفون', matchText: 'iphone, آیفون', priority: 10, formula: 'cost + 2000000' }),
    rule({ id: 3, name: 'فرداد', supplierId: 7, priority: 500, minCost: 50_000_000, formula: 'cost * 1.02' }),
    rule({ id: 4, name: 'خاموش', priority: 1, isActive: false, formula: 'cost * 9' }),
  ];
  const row = { section: 'IPHONE', title: '17 Pro Max 256 CH', supplierId: 3, cost: 120_000_000 };
  assert.equal(pickRule(rules, row)?.name, 'آیفون');
  assert.equal(pickRule(rules, { ...row, supplierId: 7 })?.name, 'فرداد');
  assert.equal(pickRule(rules, { ...row, supplierId: 7, cost: 10_000_000 })?.name, 'آیفون');
  assert.equal(pickRule(rules, { section: 'GALAXY A', title: 'A17', supplierId: 3, cost: 10_000_000 })?.name, 'همه');
  assert.deepEqual(consumerPrice(rules, row)?.price, 122_000_000);
  assert.equal(consumerPrice([rule({ matchText: 'xiaomi' })], row), null);
});

test('supplier numbers become toman with the list multiplier and unit', () => {
  assert.equal(toToman(190_000, { priceMultiplier: 1000, priceUnit: 'toman' }), 190_000_000);
  assert.equal(toToman(1_900_000_000, { priceMultiplier: 1, priceUnit: 'rial' }), 190_000_000);
  assert.equal(toToman(null, { priceMultiplier: 1000, priceUnit: 'toman' }), null);
});

/* ------------------------------ matching ------------------------------ */

test('structured tracking reads the selected colour and rejects wrong variants and generic pages', () => {
  const product = { name: 'Samsung Galaxy A07 128GB RAM 4', attributes: [
    { name: 'مشکی', price: 48_000_000, purchasableQuantity: 2, isPurchasable: true },
    { name: 'سبز تیره (Dark Green)', price: 47_400_000, purchasableQuantity: 1, isPurchasable: true },
  ] };
  const html = `<script>self.__next_f.push([1,${JSON.stringify(`22:${JSON.stringify(['$', '$L1', null, { product }])}\n`)}])</script>`;
  const phone = { title: 'GALAXY A07 128/4 GB', color: 'مشکی', colorEn: null };
  assert.equal(verifiedPhoneSnapshot(html, 'exontel.com', phone)?.price, 48_000_000);
  assert.equal(verifiedPhoneSnapshot(html, 'exontel.com', phone)?.quantity, 2);
  assert.equal(verifiedPhoneSnapshot(html, 'exontel.com', { ...phone, color: 'سبز' }), null);
  assert.equal(verifiedPhoneSnapshot(html, 'exontel.com', { ...phone, title: 'Galaxy A07 128/6 GB' }), null);
  assert.equal(verifiedPhoneSnapshot(html, 'hamrahtel.com', phone), null);
  assert.equal(sameSupplierPhone('A16 4/128 VN', 'Galaxy A16 128/4 GB Vietnam'), true);
  assert.equal(sameSupplierPhone('Redmi A07 128/4 GB', phone.title), false);
});

const site = [
  { id: 1, title: 'Galaxy A17 128/6 GB Vietnam', color: 'مشکی', model: 'GALAXY A17 128/6 GB Vietnam' },
  { id: 2, title: 'Galaxy A17 128/6 GB Vietnam', color: 'خاکستری', model: null },
  { id: 3, title: 'Galaxy A17 128/4 GB Vietnam', color: 'مشکی', model: null },
  { id: 4, title: 'Galaxy A17 128/6 GB India', color: 'مشکی', model: null },
  { id: 5, title: 'كاور متفرقه مدل گارد پاستيلي گوشي Samsung Galaxy A17ميكس', color: null, model: null },
  { id: 6, title: 'iPhone 17 Pro 5G 256/12 GB CH/A', color: 'نارنجی', model: null },
  { id: 7, title: 'iPhone 17 Pro Max 5G 256/12 GB CH/A', color: 'نارنجی', model: null },
  { id: 8, title: 'Galaxy A17 5G 128/6 GB Vietnam', color: 'آبی', model: null },
];

test('a supplier row matches the one product with the same model, memory, region and colour', () => {
  assert.equal(bestMatch({ section: 'GALAXY A', title: 'A17 6/128 Vietnam', color: 'Black' }, site)?.productId, 1);
  assert.equal(bestMatch({ section: 'GALAXY A', title: 'A17 6/128 Vietnam', color: 'Gray' }, site)?.productId, 2);
  assert.equal(bestMatch({ section: 'GALAXY A', title: 'A17 4/128 Vietnam', color: 'Black' }, site)?.productId, 3);
  assert.equal(bestMatch({ section: 'GALAXY A', title: 'A17 6/128 India', color: 'مشکی' }, site)?.productId, 4);
  assert.equal(bestMatch({ section: 'IPHONE', title: '17 Pro 256 CH', color: 'Cosmic Orange' }, site)?.productId, 6);
  assert.equal(bestMatch({ section: 'IPHONE', title: '17 Pro Max 256 CH', color: 'Orange' }, site)?.productId, 7);
});

test('covers, other variants and ambiguous rows are never matched automatically', () => {
  assert.equal(matchScore({ section: 'GALAXY A', title: 'A17 6/128', color: '' }, site[4]!), 0);
  assert.equal(matchScore({ section: 'IPHONE', title: '17 Pro 256', color: '' }, site[6]!), 0);
  // No colour and no region: several A17 6/128 products fit equally.
  assert.equal(bestMatch({ section: 'GALAXY A', title: 'A17 6/128', color: '' }, site), null);
  assert.equal(bestMatch({ section: 'GALAXY A', title: 'A18 6/128 Vietnam', color: 'Black' }, site), null);
});

test('the match key is stable across Arabic/Persian letters and spacing', () => {
  assert.equal(supplierMatchKey({ section: 'GALAXY A', title: 'A17  6/128', color: 'مشكي' }), supplierMatchKey({ section: 'galaxy a', title: 'A17 6/128', color: 'مشکی' }));
});

/* ------------------------------ AI ------------------------------ */

test('the model answer is parsed leniently and duplicates from slice overlap dropped', () => {
  const list = parseExtraction('```json\n{"date":"۱۴۰۵/۰۹/۰۷","items":[' +
    '{"section":"GALAXY A","title":"A17 6/128","color":"Black","price":"۱۲٬۴۵۰٬۰۰۰","price_text":"12,450,000","in_stock":true},' +
    '{"section":"GALAXY A","title":"A17 6/128","color":"Black","price":"12450000","price_text":"12,450,000"},' +
    '{"section":"IPHONE","title":"17 Pro","color":"","price":null,"price_text":"❌","in_stock":false},' +
    '{"title":""}]}\n```');
  assert.equal(list.date, '۱۴۰۵/۰۹/۰۷');
  assert.equal(list.items.length, 2);
  assert.equal(list.items[0]!.price, 12_450_000);
  assert.equal(list.items[1]!.price, null);
  assert.equal(list.items[1]!.inStock, false);
  assert.throws(() => parseExtraction('sorry, I cannot read this'));
});

const configs: AiConfig[] = [
  { provider: 'anthropic', model: 'claude-sonnet-5-5', apiKey: 'YOUR_API_KEY', baseUrl: 'https://api.anthropic.com/v1', proxyUrl: '' },
  { provider: 'openai', model: 'gpt-4.1', apiKey: 'YOUR_API_KEY', baseUrl: 'https://api.openai.com/v1', proxyUrl: '' },
  { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'YOUR_API_KEY', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', proxyUrl: '' },
  { provider: 'openai_compatible', model: 'gpt-4.1', apiKey: 'YOUR_API_KEY', baseUrl: 'https://api.example.ir/v1', proxyUrl: '' },
];

const answers: Record<string, unknown> = {
  anthropic: { content: [{ type: 'text', text: '{"date":"","items":[{"title":"A17","price":"100"}]}' }] },
  openai: { choices: [{ message: { content: '{"date":"","items":[{"title":"A17","price":"100"}]}' } }] },
  gemini: { candidates: [{ content: { parts: [{ text: '{"date":"","items":[{"title":"A17","price":"100"}]}' }] } }] },
  openai_compatible: { choices: [{ message: { content: '{"date":"","items":[{"title":"A17","price":"100"}]}' } }] },
};

test('every provider gets its own request shape, key outside the URL, and its answer is read', async () => {
  const image = await sharp({ create: { width: 400, height: 1400, channels: 3, background: '#ffffff' } }).png().toBuffer();
  for (const config of configs) {
    const seen: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
    const list = await extractPriceList(image, config, async (url, headers, body) => {
      seen.push({ url, headers, body });
      return { status: 200, json: answers[config.provider] };
    });
    assert.equal(list.items[0]!.title, 'A17', config.provider);
    assert.equal(seen.length, 1);
    assert.ok(!seen[0]!.url.includes('YOUR_API_KEY'), `${config.provider} key must not be in the URL`);
    assert.ok(Object.values(seen[0]!.headers).some((v) => v.includes('YOUR_API_KEY')));
    const text = JSON.stringify(seen[0]!.body);
    // A tall image is sent as several slices.
    assert.ok((text.match(/base64/g)?.length ?? 0) + (text.match(/"data":"/g)?.length ?? 0) >= 2, config.provider);
  }
  assert.equal(responseText('anthropic', { content: [{ type: 'thinking' }, { type: 'text', text: 'x' }] }), 'x');
  assert.equal(requestFor(configs[3]!, []).url, 'https://api.example.ir/v1/chat/completions');
});

test('a provider error is reported without the key', async () => {
  const image = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  await assert.rejects(
    extractPriceList(image, configs[0]!, async () => ({ status: 401, json: { error: { message: 'invalid x-api-key' } } })),
    (error: Error) => error.message.includes('401') && !error.message.includes('YOUR_API_KEY'),
  );
});

/* ------------------------------ Telegram ------------------------------ */

const post = (over: Partial<ChannelPost>): ChannelPost => ({ id: 100, date: new Date('2026-11-28T17:00:00Z'), caption: '', kind: 'photo', mimeType: 'image/jpeg', ...over });

test('only image posts whose caption has the keyword are price lists', () => {
  assert.equal(isPriceListPost(post({ caption: '🔥لیست قیمت مجموعه فردادهمراه🔥\n📆 تاریخ :1405/09/07' }), 'لیست قيمت'), true);
  assert.equal(isPriceListPost(post({ caption: 'Honor 600 lite 8/256', kind: 'none', mimeType: '' }), 'لیست قیمت'), false);
  assert.equal(isPriceListPost(post({ caption: 'سلام' }), 'لیست قیمت'), false);
  assert.equal(isPriceListPost(post({ caption: 'لیست قیمت', kind: 'document', mimeType: 'application/pdf' }), 'لیست قیمت'), false);
});

test('an uncaptioned image file soon after the list is its original copy', () => {
  const list = { postedAt: new Date('2026-11-28T17:00:00Z'), telegramMessageId: 100 };
  assert.equal(isOriginalFileFor(post({ id: 106, kind: 'document', mimeType: 'image/png', date: new Date('2026-11-28T17:38:00Z') }), list), true);
  assert.equal(isOriginalFileFor(post({ id: 106, kind: 'document', mimeType: 'image/png', date: new Date('2026-11-28T20:00:00Z') }), list), false);
  assert.equal(isOriginalFileFor(post({ id: 106, kind: 'photo', date: new Date('2026-11-28T17:10:00Z') }), list), false);
  assert.equal(isOriginalFileFor(post({ id: 99, kind: 'document', mimeType: 'image/png' }), list), false);
});

test('a SOCKS proxy URL becomes GramJS proxy options', () => {
  assert.deepEqual(gramProxy('socks5://127.0.0.1:10808'), { ip: '127.0.0.1', port: 10808, socksType: 5 });
  assert.deepEqual(gramProxy('socks5://u:p%40ss@10.0.0.2:1080'), { ip: '10.0.0.2', port: 1080, socksType: 5, username: 'u', password: 'p@ss' });
  assert.equal(gramProxy('http://proxy:8080'), undefined);
  assert.equal(gramProxy(''), undefined);
});

/* ------------------------------ settings view ------------------------------ */

test('the settings view shows whether secrets are set, never the secrets', async () => {
  const { configView, isSupplierSettingKey, proxyHint, secretHint } = await import('../src/services/supplier-config.js');
  const set = (value: string, source: 'panel' | 'env' | 'default' | null = 'panel') => ({ value, source });
  const view = configView({
    provider: 'anthropic',
    model: '',
    ai: {
      anthropic: { apiKey: set('sk-ant-SECRET-1234'), baseUrl: set('https://relay.example.ir/anthropic/v1') },
      openai: { apiKey: set('sk-OPENAI-SECRET-9999', 'env'), baseUrl: set('https://api.openai.com/v1', 'default') },
      gemini: { apiKey: set('', null), baseUrl: set('https://generativelanguage.googleapis.com/v1beta', 'default') },
      openai_compatible: { apiKey: set('compat-SECRET-5555'), baseUrl: set('', null) },
    },
    aiProxyUrl: set('socks5://user:PROXYPASS@10.0.0.1:1080'),
    telegram: { apiId: set('123456'), apiHash: set('abcdefSECRETHASH0000'), session: set('1BVtsSESSIONSECRET'), proxyUrl: set('', null) },
  });
  const json = JSON.stringify(view);
  for (const secret of ['sk-ant-SECRET', 'sk-OPENAI-SECRET', 'compat-SECRET', 'PROXYPASS', 'SECRETHASH', 'SESSIONSECRET']) assert.ok(!json.includes(secret), secret);
  assert.equal(view.providers.find((p) => p.id === 'anthropic')?.keyHint, '…1234');
  assert.equal(view.providers.find((p) => p.id === 'anthropic')?.baseUrl, 'https://relay.example.ir/anthropic/v1');
  assert.equal(view.providers.find((p) => p.id === 'openai_compatible')?.ready, false);
  assert.equal(view.providers.find((p) => p.id === 'gemini')?.ready, false);
  assert.equal(view.telegram.hasSession, true);
  assert.equal(view.aiProxy.hint, 'socks5://***@10.0.0.1:1080');
  assert.equal(secretHint(''), '');
  assert.equal(proxyHint('http://proxy:8080'), 'http://proxy:8080');
  assert.equal(isSupplierSettingKey('private_AI_OPENAI_API_KEY'), true);
  assert.equal(isSupplierSettingKey('private_TG_USER_SESSION'), true);
  assert.equal(isSupplierSettingKey('store_name'), false);
});

test('the AI test is a tiny text request to the configured address', async () => {
  const { pingAi, pingRequest } = await import('../src/services/supplier-ai.js');
  const relay = { provider: 'openai' as const, model: 'gpt-4.1', apiKey: 'YOUR_API_KEY', baseUrl: 'https://relay.example.ir/v1', proxyUrl: '' };
  assert.equal(pingRequest(relay).url, 'https://relay.example.ir/v1/chat/completions');
  assert.equal(pingRequest({ ...relay, provider: 'anthropic', baseUrl: 'https://relay.example.ir/anthropic/v1' }).url, 'https://relay.example.ir/anthropic/v1/messages');
  const result = await pingAi(relay, async () => ({ status: 200, json: { choices: [{ message: { content: 'OK' } }] } }));
  assert.equal(result.reply, 'OK');
  await assert.rejects(pingAi(relay, async () => ({ status: 404, json: { error: { message: 'model not found' } } })), /404/);
});

test('gateway models: no made-up default, an explicit output budget, and an error that says what to fix', async () => {
  const { DEFAULT_MODELS, EXTRACTION_MAX_TOKENS, pingAi, providerError } = await import('../src/services/supplier-ai.js');
  assert.equal(DEFAULT_MODELS.openai_compatible, '', 'a gateway names its own models');
  const tars: AiConfig = { provider: 'openai_compatible', model: 'claude-sonnet-5-5', apiKey: 'YOUR_API_KEY', baseUrl: 'https://api.tars.chat/v1', proxyUrl: '' };
  assert.equal((requestFor(tars, []).body as { max_tokens?: number }).max_tokens, EXTRACTION_MAX_TOKENS);
  assert.equal((requestFor({ ...tars, provider: 'openai', baseUrl: 'https://api.openai.com/v1' }, []).body as { max_tokens?: number }).max_tokens, undefined);

  let called = false;
  await assert.rejects(pingAi({ ...tars, model: '' }, async () => { called = true; return { status: 200, json: {} }; }), /نام مدل تنظیم نشده/);
  assert.equal(called, false, 'no request without a model');

  const refused = providerError(403, { error: { message: 'This model or output limit is not permitted for your Tars key, plan or client.', code: 'plan_model_or_output_limit' } }, 'gpt-4.1');
  assert.match(refused.message, /مدل gpt-4\.1/);
  assert.match(refused.message, /فهرست مدل‌های همان سرویس/);
  assert.doesNotMatch(providerError(500, { error: { message: 'upstream down' } }, 'x').message, /فهرست مدل/);
});

test('compact grouped rows are read, the old shape still works, and a cut-off answer says so', async () => {
  const { EXTRACTION_PROMPT, hitOutputLimit } = await import('../src/services/supplier-ai.js');
  assert.match(EXTRACTION_PROMPT, /"sections"/);
  const list = parseExtraction('{"date":"1405/09/22","sections":[{"name":"GALAXY A","rows":[["A17 6/128 Vietnam","Black","12450000","12,450,000",1],["A17 6/128 Vietnam","Blue",null,"ناموجود",0]]},{"name":"XIAOMI","rows":[["Redmi 15 8/256","","9800000","9,800,000 - 9,900,000",1]]}]}');
  assert.equal(list.date, '1405/09/22');
  assert.deepEqual(list.items.map((item) => [item.section, item.title, item.color, item.price, item.priceText, item.inStock]), [
    ['GALAXY A', 'A17 6/128 Vietnam', 'Black', 12450000, '12,450,000', true],
    ['GALAXY A', 'A17 6/128 Vietnam', 'Blue', null, 'ناموجود', false],
    ['XIAOMI', 'Redmi 15 8/256', '', 9800000, '9,800,000 - 9,900,000', true],
  ]);
  assert.equal(parseExtraction('{"date":"","items":[{"section":"S","title":"A17","price":"100","in_stock":true}]}').items[0]!.price, 100);

  assert.equal(hitOutputLimit('openai_compatible', { choices: [{ finish_reason: 'length' }] }), true);
  assert.equal(hitOutputLimit('anthropic', { stop_reason: 'max_tokens' }), true);
  assert.equal(hitOutputLimit('gemini', { candidates: [{ finishReason: 'MAX_TOKENS' }] }), true);
  assert.equal(hitOutputLimit('openai_compatible', { choices: [{ finish_reason: 'stop' }] }), false);

  const image = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#fff' } }).png().toBuffer();
  const tars: AiConfig = { provider: 'openai_compatible', model: 'claude-sonnet-5-5', apiKey: 'YOUR_API_KEY', baseUrl: 'https://api.tars.chat/v1', proxyUrl: '' };
  await assert.rejects(
    extractPriceList(image, tars, async () => ({ status: 200, json: { choices: [{ finish_reason: 'length', message: { content: '{"date":"","sections":[{"name":"A","rows":[["A17"' } }] } })),
    /سقف خروجی/,
  );
});

test('reading a list waits for a slow gateway; a connection test does not', async () => {
  const { EXTRACTION_TIMEOUT_MS, DEFAULT_AI_TIMEOUT_MS, pingAi } = await import('../src/services/supplier-ai.js');
  const image = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#fff' } }).png().toBuffer();
  const tars: AiConfig = { provider: 'openai_compatible', model: 'claude-sonnet-5-5', apiKey: 'YOUR_API_KEY', baseUrl: 'https://api.tars.chat/v1', proxyUrl: '' };
  const timeouts: Array<number | undefined> = [];
  await extractPriceList(image, tars, async (_url, _headers, _body, _proxy, timeoutMs) => {
    timeouts.push(timeoutMs);
    return { status: 200, json: { choices: [{ finish_reason: 'stop', message: { content: '{"date":"","sections":[{"name":"A","rows":[["A17","","100","100",1]]}]}' } }] } };
  });
  await pingAi(tars, async (_url, _headers, _body, _proxy, timeoutMs) => {
    timeouts.push(timeoutMs);
    return { status: 200, json: { choices: [{ message: { content: 'OK' } }] } };
  });
  assert.equal(timeouts[0], EXTRACTION_TIMEOUT_MS);
  assert.equal(timeouts[1], undefined, 'the test keeps the default');
  assert.ok(EXTRACTION_TIMEOUT_MS > DEFAULT_AI_TIMEOUT_MS);
});

test('shortened ranges: «150000-151» is 150-151 thousand, not 151', async () => {
  const fardad = { priceMultiplier: 1000, priceUnit: 'toman' };
  assert.equal(printedMobileCost('150000-151', fardad), 150_000_000);
  assert.equal(printedMobileCost('176000-177', fardad), 176_000_000);
  assert.equal(printedMobileCost('134500-136', fardad), 134_500_000);
  assert.equal(printedMobileCost('9900-10200', fardad), 9_900_000, 'a real range across a digit boundary stays as printed');
  assert.equal(printedMobileCost('52500-53000', fardad), 52_500_000);
  assert.equal(printedMobileCost('150000-9', fardad), null, 'a pair that fits neither way is not priced');
});

test('automatic phone repricing never applies a misread unit or a collapse in price', async () => {
  const { MIN_MOBILE_PRICE, safeMobileReprice } = await import('../src/services/supplier-pricing.js');
  assert.equal(safeMobileReprice(182_999_000, 199_000), false, 'the Poco X8 Pro case');
  assert.equal(safeMobileReprice(0, 199_000), false, 'below the floor even without a current price');
  assert.equal(safeMobileReprice(0, 64_799_000), true);
  assert.equal(safeMobileReprice(50_099_000, 41_899_000), true, 'ordinary drops still apply');
  assert.equal(safeMobileReprice(100_000_000, 49_000_000), false, 'more than half off waits for the admin');
  assert.equal(safeMobileReprice(41_599_000, 41_899_000), true);
  assert.equal(safeMobileReprice(74_299_000, 150_000_000), false);
  const corruptA17Price = mobileSupplierSellPrice(12_450_000_000);
  assert.equal(corruptA17Price, 12_599_399_000);
  assert.equal(safeMobileReprice(73_999_000, corruptA17Price), false);
  assert.equal(safeMobileReprice(0, corruptA17Price), false);
  assert.equal(safeMobileReprice(corruptA17Price, 74_299_000), true);
  assert.ok(MIN_MOBILE_PRICE >= 1_000_000);
});
