import assert from 'node:assert/strict';
import test from 'node:test';
import { colorScore, readColors, RELATED_COLOR, SAME_COLOR, SHADE_OF_COLOR } from '../src/services/tracking/colors.js';
import { compareSpecs, parsePhone } from '../src/services/tracking/phone-spec.js';
import { matchPhones, type OwnPhone, type SiteOffer } from '../src/services/tracking/matcher.js';

const score = (ours: Array<string | null>, site: string[]) => colorScore(readColors(...ours), readColors(...site));
let nextId = 0;
const own = (title: string, color: string | null, colorEn: string | null = null): OwnPhone => ({ id: ++nextId, title, color, colorEn });
const offer = (title: string, ...colorLabels: string[]): SiteOffer => ({ id: ++nextId, productKey: title, title, colorLabels });
const one = (phone: OwnPhone, offers: SiteOffer[], siblings: OwnPhone[] = []) => matchPhones([phone, ...siblings], offers).get(phone.id)!;
const matchedTo = (phone: OwnPhone, target: SiteOffer, offers: SiteOffer[], siblings: OwnPhone[] = []) => {
  const outcome = one(phone, offers, siblings);
  assert.equal(outcome.status, 'matched', `${phone.title} ${phone.color}: ${outcome.gap ?? outcome.candidates[0]?.reason}`);
  assert.equal(outcome.candidates[0]!.itemId, target.id);
};

test('one colour under different names and spellings is the same colour', () => {
  for (const [ours, site] of [
    ['سورمه ای', 'سرمه‌ای (Navy)'], ['سرمه‌ای', 'Navy Blue'], ['نقره ای', 'نقره‌ای'], ['مشکی', 'Jetblack'], ['مشکی', 'Midnight Black'],
    ['نعنایی', 'سبز نعنایی'], ['یاسی', 'بنفش (Lavender)'], ['آبی آسمانی', 'Ice Blue'], ['خاکستری', 'طوسی'], ['زیتونی', 'سبز (Olive)'],
  ] as const) assert.equal(score([ours], [site]), SAME_COLOR, `${ours} = ${site}`);
});

test('a general colour name fits a shade, and two shades never fit each other', () => {
  assert.equal(score(['آبی'], ['آبی روشن']), SHADE_OF_COLOR);
  assert.equal(score(['سورمه ای'], ['آبی روشن']), 0);
  assert.equal(score(['سبز روشن'], ['سبز تیره (Dark Green)']), 0);
  assert.equal(score(['مشکی'], ['سفید']), 0);
});

test('near names are only a possibility, and unknown names say nothing', () => {
  assert.equal(score(['آبی'], ['سبز (Teal)']), RELATED_COLOR);
  assert.equal(score(['گرافیتی'], ['مشکی']), RELATED_COLOR);
  assert.deepEqual(readColors('رنگ ویژه', null, ''), []);
});

test('a titanium phone is its colour; two-tone phones keep both colours', () => {
  assert.equal(score(['تیتانیوم مشکی'], ['مشکی']), SAME_COLOR);
  assert.equal(score(['زرد - مشکی'], ['زرد - آبی']), RELATED_COLOR);
});

test('titles of our shop and both sites read as the same phone', () => {
  const none = new Set<string>();
  for (const [ours, site] of [
    ['Galaxy A07 64/4 GB', 'Galaxy A07 64GB RAM 4GB'],
    ['Redmi Note 15 Pro 4G 256/8 GB Global', 'Xiaomi Redmi Note15 Pro 256GB RAM 8GB'],
    ['Galaxy S25 FE 256/8 GB Vietnam', 'Samsung Galaxy S25 FE 256GB RAM 8 5G Vietnam'],
    ['iPhone 17 256/8 GB CH/A', '(دوسیم)Apple iPhone 17 CH 256GB'],
    ['Galaxy A17 128/4 GB Vietnam', 'سامسونگ گلکسی A17 ظرفیت 128 گیگابایت رم 4 گیگابایت ویتنام'],
    ['iPhone 17 Pro Max 1024/12 GB ZA/A', 'iPhone 17 Pro Max 1TB ZA/A'],
  ] as const) assert.deepEqual(compareSpecs(parsePhone(ours), parsePhone(site), none), { conflict: null, doubts: [] }, `${ours} = ${site}`);
});

test('another model, memory, region or edition is always a conflict', () => {
  for (const [ours, site] of [
    ['Galaxy A07 64/4 GB', 'Galaxy A07 128GB RAM 4GB'],
    ['Galaxy A07 128/4 GB', 'Galaxy A07 128GB RAM 6GB'],
    ['Galaxy A07 64/4 GB', 'Galaxy A07s 64GB RAM 4GB'],
    ['Redmi Note 14 256/8 GB', 'Redmi Note 14S 256GB RAM 8GB'],
    ['Redmi Note 14 256/8 GB', 'Redmi Note 14 Pro 256GB RAM 8GB'],
    ['Galaxy A17 128/4 GB Vietnam', 'Galaxy A17 128GB RAM 4 India'],
    ['iPhone 17 256/8 GB CH/A', 'iPhone 17 256GB ZA/A'],
    ['iPhone 17 256/8 GB CH/A', 'iPhone 17 256GB CH/A Active'],
    ['Redmi 15C 128/4 GB', 'Redmi 15C NFC 128GB RAM 4GB'],
  ] as const) assert.notEqual(compareSpecs(parsePhone(ours), parsePhone(site), new Set()).conflict, null, `${ours} ≠ ${site}`);
});

test('a silent title is the 4G phone when the shop also sells the 5G one', () => {
  const four = offer('Xiaomi Redmi Note 17 256GB RAM 8GB', 'مشکی');
  const phone5 = own('Redmi Note 17 5G 256/8 GB Global', 'مشکی');
  const phone4 = own('Redmi Note 17 256/8 GB Global', 'مشکی');
  assert.equal(one(phone5, [four], [phone4]).gap, 'model_absent');
  matchedTo(phone4, four, [four], [phone5]);
  // With no 4G version anywhere, leaving «5G» out is only shorthand.
  const a57 = offer('Galaxy A57 5G 256GB RAM 8GB Vietnam', 'مشکی');
  matchedTo(own('Galaxy A57 256/8 GB Vietnam', 'مشکی'), a57, [a57]);
});

test('a region or bundle written on one side only goes to a person', () => {
  const plain = offer('Galaxy A17 128GB RAM 6GB', 'مشکی');
  for (const title of ['Galaxy A17 128/6 GB India', 'Galaxy A17 128/6 GB - Big Box']) {
    const outcome = one(own(title, 'مشکی'), [plain]);
    assert.equal(outcome.status, 'review');
    assert.equal(outcome.candidates[0]!.colorOnly, false);
  }
  const exact = offer('Galaxy A17 128GB RAM 6GB India', 'مشکی');
  matchedTo(own('Galaxy A17 128/6 GB India', 'مشکی'), exact, [plain, exact]);
});

test('sibling colours decide what a general name means', () => {
  const light = offer('Galaxy A17 128GB RAM 4GB', 'آبی روشن');
  const navy = offer('Galaxy A17 128GB RAM 4GB', 'سرمه‌ای');
  const blue = own('Galaxy A17 128/4 GB', 'آبی');
  matchedTo(blue, light, [light, navy], [own('Galaxy A17 128/4 GB', 'سورمه ای')]);
  // Without the navy sibling two shades fit equally well: ask.
  assert.equal(one(blue, [light, navy]).status, 'review');
});

test('a related colour is never linked, and a missing colour is named as the reason', () => {
  const teal = offer('Redmi Note 17 256GB RAM 8GB', 'سبز (Teal)');
  const outcome = one(own('Redmi Note 17 256/8 GB', 'آبی'), [teal]);
  assert.equal(outcome.status, 'review');
  assert.equal(outcome.candidates[0]!.colorOnly, true);
  assert.equal(one(own('Redmi Note 17 256/8 GB', 'صورتی'), [teal]).gap, 'color_absent');
  assert.equal(one(own('Redmi Note 17 256/8 GB', null), [teal]).gap, 'own_color_missing');
});

test('people’s answers bind the rules: refused pairs vanish, a confirmed item is held', () => {
  const black = offer('Poco C71 128GB RAM 4GB', 'مشکی');
  const phone = own('Poco C71 128/4 GB', 'مشکی');
  assert.equal(matchPhones([phone], [black], { rejected: new Set([`${phone.id}:${black.id}`]) }).get(phone.id)!.status, 'none');
  const teal = offer('Poco C71 128GB RAM 4GB', 'سبز (Teal)');
  const blue = own('Poco C71 128/4 GB', 'آبی');
  const green = own('Poco C71 128/4 GB', 'سبز');
  assert.equal(matchPhones([blue, green], [teal], { confirmed: new Map([[blue.id, teal.id]]) }).get(green.id)!.gap, 'color_absent');
});
