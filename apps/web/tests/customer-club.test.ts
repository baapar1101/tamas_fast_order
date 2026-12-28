import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { LoyaltyStatusDTO, ProductDTO } from '@tamas/shared';
import { shopHref } from '../src/storefront/landing/shopLinks.ts';
import { clubOrderNotes, clubPriceKey } from '../src/storefront/club/club.ts';
import { productIdsMissingPrice, useCart } from '../src/store/cart.ts';

type Benefits = NonNullable<LoyaltyStatusDTO['benefits']>;
const benefits = (patch: Partial<Benefits>) => ({
  benefits: { tier: 'vip', mobileDiscountPercent: 0.5, accessoryDiscountPercent: 3, stacking: 'best', ...patch } as Benefits,
});

test('a banner linked to the club page is left as it is', () => {
  assert.equal(shopHref('/club'), '/club');
});

test('the price key follows the account, the level and its discounts', () => {
  assert.equal(clubPriceKey(null, undefined), '');
  assert.equal(clubPriceKey(7, { benefits: null }), 'regular');
  assert.equal(clubPriceKey(7, benefits({ tier: 'bronze', mobileDiscountPercent: 0, accessoryDiscountPercent: 0 })), 'regular');
  const vip = clubPriceKey(7, benefits({}));
  assert.notEqual(vip, clubPriceKey(8, benefits({})), 'another account');
  assert.notEqual(vip, clubPriceKey(7, benefits({ mobileDiscountPercent: 0 })), 'the phone month has ended');
  assert.notEqual(vip, clubPriceKey(7, benefits({ tier: 'gold', mobileDiscountPercent: 0, accessoryDiscountPercent: 2 })));
});

test('the cart is priced again only when the price key changes', () => {
  const product = {
    productId: 'CH1', title: 'شارژر', color: null, colorCode: null, imageUrl: null, price: 1_000_000,
    stock: 10, kermanStock: 10, tehranStock: 0, status: 'active', categoryName: 'Chargers',
  } as unknown as ProductDTO;
  const cart = useCart.getState();
  assert.equal(cart.add(product, 'kerman').ok, true);
  assert.deepEqual(productIdsMissingPrice(useCart.getState().lines), []);
  cart.setPriceKey('regular');
  assert.deepEqual(productIdsMissingPrice(useCart.getState().lines), [], 'regular prices need no refresh');
  cart.setPriceKey('7:vip:0.5:3:best');
  assert.deepEqual(productIdsMissingPrice(useCart.getState().lines), ['CH1']);
  assert.equal(useCart.getState().lines[0]!.price, 1_000_000, 'the old price stays until the new one arrives');
  const key = useCart.getState().lines[0]!.key;
  cart.fillPrices({ [key]: 970_000 });
  assert.equal(useCart.getState().lines[0]!.price, 970_000);
  assert.deepEqual(productIdsMissingPrice(useCart.getState().lines), []);
});

test('an order names only the benefits it got', () => {
  assert.deepEqual(clubOrderNotes(null), []);
  const club = { tier: 'bronze', label: 'برنزی', discountAmount: 0, extension: null, freeShipping: true } as never;
  assert.deepEqual(clubOrderNotes(club), ['ارسال رایگان با ماهکس']);
});

test('the club page keeps the approved wording', () => {
  const page = readFileSync(new URL('../src/storefront/club/ClubPage.tsx', import.meta.url), 'utf8');
  for (const line of [
    'باشگاه مشتریان تماس مارکت',
    'بیشتر خرید کن، بیشتر سود کن!',
    'خرید بیشتر از تماس مارکت، یعنی دسترسی به مزایای بیشتر!',
    'ما در تماس مارکت برای قدردانی از مشتریان وفادارمون، باشگاه مشتریان رو راه‌اندازی کردیم.',
    'از این پس، میزان خرید شما از دو گروه موبایل و کالاهای غیرموبایلی، سطح عضویت شما رو مشخص می‌کنه و با ارتقای سطح، از مزایای اختصاصی بیشتری بهره‌مند می‌شید.',
    'عضویت در باشگاه مشتریان کاملاً رایگانه!',
    'چهار سطح عضویت، چهار تجربه متفاوت',
    'برای دریافت هر سطح، باید حد نصاب خرید هر دو گروه کالایی رو به‌صورت هم‌زمان تکمیل کنید.',
    'بالاترین سطح مزایای تماس مارکت',
    'ویژه مشتریان فعال و وفادار',
    'یک قدم جلوتر در خرید عمده',
    'اولین قدم برای دریافت مزایای ویژه',
    'برای ورود به هر سطح، باید حد نصاب خرید موبایل و کالاهای غیرموبایلی را هم‌زمان تکمیل کنید.',
    'خرید هر گروه به‌تنهایی برای دریافت سطح کافی نیست.',
    'یکی از جذاب‌ترین مزایای باشگاه مشتریان، دسترسی به قیمت‌های اختصاصی بر اساس سطح عضویت شماست.',
    'با ورود به حساب کاربری، قیمت محصولات متناسب با سطح شما نمایش داده می‌شود.',
    'دیگه نیازی به وارد کردن کد تخفیف نیست!',
    'تخفیف‌های فعال به‌صورت خودکار روی قیمت محصولات اعمال می‌شوند و می‌تونید قیمت اختصاصی خودتون رو در سایت مشاهده کنید.',
    'در پنل کاربری و بخش «باشگاه مشتریان من» می‌تونی همیشه وضعیت خودت رو مشاهده کنی:',
    'با هر خرید جدید، وضعیت شما به‌صورت خودکار به‌روزرسانی می‌شه.',
    'مثلاً اگر برای رسیدن به سطح طلایی، ۵۰۰ میلیون تومان خرید موبایل و ۱۵۰ میلیون تومان خرید غیرموبایلی نیاز داشته باشی، این ارقام رو در پنل خودت مشاهده می‌کنی.',
    'برای عضویت در باشگاه مشتریان تماس مارکت نیازی به پرداخت حق اشتراک نداری.',
    'فقط کافیه در بازه تعیین‌شده خرید کنی و با تکمیل شرایط هر سطح، از مزایای اختصاصی اون بهره‌مند بشی.',
    'تماس مارکت؛ بیشتر از یک تأمین‌کننده، همراه رشد کسب‌وکار شما.',
    'همین حالا وارد حساب کاربری خودت شو و وضعیتت رو در باشگاه مشتریان ببین!',
  ]) assert.ok(page.includes(line), line);
});
