import { roundSupplierSalePrice } from '@tamas/shared';

/**
 * Consumer-price formulas written by admins, e.g.
 *   round(cost * 1.04 + 150000, 10000)
 * evaluated with a tiny parser (never eval). Variables: cost (alias price,
 * قیمت). Functions: round/ceil/floor(x, step = 1), min, max, abs.
 */

export class FormulaError extends Error {}

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'id'; value: string }
  | { kind: 'op'; value: string };

const VARIABLES = new Map<string, string>([['cost', 'cost'], ['price', 'cost'], ['c', 'cost'], ['قیمت', 'cost']]);

const FUNCTIONS: Record<string, (args: number[]) => number> = {
  round: ([x = 0, step = 1]) => stepped(Math.round, x, step),
  ceil: ([x = 0, step = 1]) => stepped(Math.ceil, x, step),
  floor: ([x = 0, step = 1]) => stepped(Math.floor, x, step),
  min: (args) => Math.min(...args),
  max: (args) => Math.max(...args),
  abs: ([x = 0]) => Math.abs(x),
};
const FUNCTION_ARITY: Record<string, [number, number]> = {
  round: [1, 2], ceil: [1, 2], floor: [1, 2], min: [1, 20], max: [1, 20], abs: [1, 1],
};

function stepped(fn: (n: number) => number, x: number, step: number): number {
  if (!(step > 0)) throw new FormulaError('گام گرد کردن باید عددی بزرگ‌تر از صفر باشد.');
  return fn(x / step) * step;
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function normaliseFormula(source: string): string {
  return source
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[×]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[٫]/g, '.')
    .replace(/[،]/g, ',')
    .replace(/(\d)[_٬](?=\d)/g, '$1');
}

function tokenize(source: string): Token[] {
  const text = normaliseFormula(source);
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) { i += 1; continue; }
    const num = /^(\d+(?:\.\d+)?|\.\d+)/.exec(text.slice(i));
    if (num) {
      tokens.push({ kind: 'num', value: Number(num[1]) });
      i += num[1]!.length;
      continue;
    }
    const id = /^[A-Za-z_؀-ۿ][A-Za-z0-9_؀-ۿ]*/.exec(text.slice(i));
    if (id) {
      tokens.push({ kind: 'id', value: id[0].toLowerCase() });
      i += id[0].length;
      continue;
    }
    if ('+-*/%(),'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new FormulaError(`نویسهٔ «${ch}» در فرمول مجاز نیست.`);
  }
  return tokens;
}

type Node =
  | { type: 'num'; value: number }
  | { type: 'var' }
  | { type: 'neg'; arg: Node }
  | { type: 'bin'; op: string; left: Node; right: Node }
  | { type: 'call'; name: string; args: Node[] };

/** Recursive-descent parser: expr := term (('+'|'-') term)*; term := unary (('*'|'/'|'%') unary)*. */
function parse(tokens: Token[]): Node {
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (value: string) => peek()?.kind === 'op' && peek()!.value === value;
  const expectOp = (value: string) => {
    if (!isOp(value)) throw new FormulaError(`در فرمول «${value}» انتظار می‌رفت.`);
    pos += 1;
  };

  const primary = (): Node => {
    const token = peek();
    if (!token) throw new FormulaError('فرمول ناقص است.');
    if (token.kind === 'num') { pos += 1; return { type: 'num', value: token.value }; }
    if (token.kind === 'id') {
      pos += 1;
      if (isOp('(')) {
        const name = token.value;
        const arity = FUNCTION_ARITY[name];
        if (!arity) throw new FormulaError(`تابع «${name}» شناخته نشد. توابع مجاز: round، ceil، floor، min، max، abs.`);
        pos += 1;
        const args: Node[] = [];
        if (!isOp(')')) {
          args.push(expr());
          while (isOp(',')) { pos += 1; args.push(expr()); }
        }
        expectOp(')');
        if (args.length < arity[0] || args.length > arity[1]) throw new FormulaError(`تعداد ورودی‌های تابع «${name}» درست نیست.`);
        return { type: 'call', name, args };
      }
      if (!VARIABLES.has(token.value)) throw new FormulaError(`متغیر «${token.value}» شناخته نشد؛ از cost (قیمت تامین‌کننده) استفاده کنید.`);
      return { type: 'var' };
    }
    if (isOp('(')) {
      pos += 1;
      const inner = expr();
      expectOp(')');
      return inner;
    }
    throw new FormulaError(`«${token.value}» در این جای فرمول مجاز نیست.`);
  };
  const unary = (): Node => {
    if (isOp('-')) { pos += 1; return { type: 'neg', arg: unary() }; }
    if (isOp('+')) { pos += 1; return unary(); }
    return primary();
  };
  const term = (): Node => {
    let left = unary();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = peek()!.value as string;
      pos += 1;
      left = { type: 'bin', op, left, right: unary() };
    }
    return left;
  };
  function expr(): Node {
    let left = term();
    while (isOp('+') || isOp('-')) {
      const op = peek()!.value as string;
      pos += 1;
      left = { type: 'bin', op, left, right: term() };
    }
    return left;
  }

  if (!tokens.length) throw new FormulaError('فرمول خالی است.');
  const root = expr();
  if (pos < tokens.length) throw new FormulaError(`بخش «${String(tokens[pos]!.value)}» در فرمول اضافه است.`);
  return root;
}

function evaluate(node: Node, cost: number): number {
  switch (node.type) {
    case 'num': return node.value;
    case 'var': return cost;
    case 'neg': return -evaluate(node.arg, cost);
    case 'call': return FUNCTIONS[node.name]!(node.args.map((arg) => evaluate(arg, cost)));
    case 'bin': {
      const left = evaluate(node.left, cost);
      const right = evaluate(node.right, cost);
      if (node.op === '+') return left + right;
      if (node.op === '-') return left - right;
      if (node.op === '*') return left * right;
      if (right === 0) throw new FormulaError('تقسیم بر صفر در فرمول.');
      return node.op === '/' ? left / right : left % right;
    }
  }
}

export interface CompiledFormula {
  source: string;
  run(cost: number): number;
}

/** Parses once; throws FormulaError with a Persian message when the formula is invalid. */
export function compileFormula(source: string): CompiledFormula {
  if (source.length > 500) throw new FormulaError('فرمول بیش از حد طولانی است.');
  const root = parse(tokenize(source));
  // A formula that ignores cost is almost always a mistake (every product the same price).
  if (!JSON.stringify(root).includes('"var"')) throw new FormulaError('فرمول باید از cost (قیمت تامین‌کننده) استفاده کند.');
  return {
    source,
    run(cost: number) {
      const value = evaluate(root, cost);
      if (!Number.isFinite(value)) throw new FormulaError('نتیجهٔ فرمول عدد معتبری نیست.');
      return Math.round(value);
    },
  };
}

/* ---------------------------- rule choice ---------------------------- */

export interface PriceRule {
  id: number;
  supplierId: number | null;
  name: string;
  priority: number;
  matchText: string;
  minCost: number | null;
  maxCost: number | null;
  formula: string;
  isActive: boolean;
}

export interface PricedRow {
  section: string;
  title: string;
  supplierId: number;
  cost: number;
}

export function normaliseText(value: string): string {
  return String(value ?? '')
    .replace(/ك/g, 'ک')
    .replace(/[يى]/g, 'ی')
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[‌‏‎]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

type SupplierPriceUnit = { priceMultiplier: number; priceUnit: string };

export function toToman(value: number | null, supplier: SupplierPriceUnit): number | null {
  if (value === null) return null;
  const amount = value * Math.max(1, supplier.priceMultiplier);
  return supplier.priceUnit === 'rial' ? Math.round(amount / 10) : amount;
}

/**
 * Suppliers shorten the second number of a range: «150000-151» is 150,000 to
 * 151,000. Taken literally, 151 was the lowest price and a 150-million phone
 * was priced at 151 thousand. A shorter amount is read as the leading digits
 * of the longer one when that lands next to it; a pair that fits neither way
 * is not priced at all.
 */
function rangeAmounts(digits: string[]): number[] | null {
  if (digits.length < 2) return digits.map(Number);
  const [a, b] = digits as [string, string];
  const longer = a.length >= b.length ? a : b;
  const shorter = longer === a ? b : a;
  const high = Number(longer);
  const near = (value: number) => value > 0 && Math.abs(value - high) <= high * 0.2;
  const raw = Number(shorter);
  if (near(raw)) return [high, raw];
  const expanded = raw * 10 ** (longer.length - shorter.length);
  return near(expanded) ? [high, expanded] : null;
}

// The extracted numeric field can already have an assumed multiplier applied.
// Use the printed amounts and the supplier's configured unit for mobile offers.
export function printedMobileCost(priceText: string, supplier: SupplierPriceUnit): number | null {
  const amounts = normaliseText(priceText).split(/\s*(?:[-–—]|\bto\b|تا)\s*/);
  if (amounts.length > 2 || !amounts.every((amount) => /^(?:\d+|\d{1,3}(?:[,٬. ]\d{3})+)$/.test(amount))) return null;
  const values = rangeAmounts(amounts.map((amount) => amount.replace(/[,٬. ]/g, '')));
  if (!values) return null;
  const cost = toToman(Math.min(...values), supplier);
  return cost !== null && Number.isSafeInteger(cost) && cost > 0 ? cost : null;
}

/** No phone sells under this; a lower supplier price is a misread unit, never applied. */
export const MIN_MOBILE_PRICE = 1_000_000;
const MAX_AUTOMATIC_MOBILE_PRICE = 2_000_000_000;

/**
 * Hold implausible prices and factor-of-two jumps for review. An old price
 * outside the upper bound must not prevent recovery from a bad import.
 */
export function safeMobileReprice(currentPrice: number, newPrice: number): boolean {
  if (!Number.isSafeInteger(newPrice) || newPrice < MIN_MOBILE_PRICE || newPrice > MAX_AUTOMATIC_MOBILE_PRICE) return false;
  if (currentPrice <= 0 || currentPrice > MAX_AUTOMATIC_MOBILE_PRICE) return true;
  return newPrice >= currentPrice / 2 && newPrice <= currentPrice * 2;
}

export function ruleFits(rule: PriceRule, row: PricedRow): boolean {
  if (!rule.isActive) return false;
  if (rule.supplierId !== null && rule.supplierId !== row.supplierId) return false;
  if (rule.minCost !== null && row.cost < rule.minCost) return false;
  if (rule.maxCost !== null && row.cost > rule.maxCost) return false;
  const words = rule.matchText.split(/[,،]/).map(normaliseText).filter(Boolean);
  if (!words.length) return true;
  const haystack = normaliseText(`${row.section} ${row.title}`);
  return words.some((word) => haystack.includes(word));
}

/**
 * The rule that prices a row: supplier-specific rules before shared ones,
 * then lower priority numbers first, then the older rule.
 */
export function pickRule(rules: PriceRule[], row: PricedRow): PriceRule | null {
  const ordered = [...rules].sort((a, b) =>
    Number(a.supplierId === null) - Number(b.supplierId === null) || a.priority - b.priority || a.id - b.id);
  return ordered.find((rule) => ruleFits(rule, row)) ?? null;
}

export interface ConsumerPrice {
  price: number;
  rule: PriceRule;
}

export function mobileSupplierSellPrice(cost: number): number {
  const basisPoints = cost <= 50_000_000 ? 230
    : cost <= 100_000_000 ? 210
    : cost <= 200_000_000 ? 180
    : cost <= 300_000_000 ? 150 : 120;
  const gross = cost + cost * basisPoints / 10_000;
  return roundSupplierSalePrice(gross);
}

/** The site price for a supplier row, or null when no rule fits. Invalid formulas throw. */
export function consumerPrice(rules: PriceRule[], row: PricedRow, cache = new Map<string, CompiledFormula>()): ConsumerPrice | null {
  const rule = pickRule(rules, row);
  if (!rule) return null;
  let compiled = cache.get(rule.formula);
  if (!compiled) {
    compiled = compileFormula(rule.formula);
    cache.set(rule.formula, compiled);
  }
  const price = compiled.run(row.cost);
  if (price <= 0) throw new FormulaError(`فرمول «${rule.name}» برای قیمت ${row.cost} عدد غیرمثبت داد.`);
  return { price, rule };
}
