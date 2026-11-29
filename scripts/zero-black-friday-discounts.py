"""Zero only the discount field of the 2026 Black Friday products via admin API.

Dry-run writes a CSV plan. Applying requires its SHA-256 and TAMAS_ADMIN_TOKEN.
Price, old price, ribbon, sell type, stock and active status are never patched.
"""
import argparse
import csv
import hashlib
import io
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'outputs/black-friday-2026-plan-original-before-apply.csv'
PLAN = ROOT / 'outputs/black-friday-2026-zero-discount-plan.csv'
BASE = 'https://tamasmarket.com/api'
RIBBON = 'ویژه بلک فرایدی'
FIELDS = ['action', 'id', 'productId', 'sku', 'title', 'price_unchanged', 'old_price_unchanged',
          'current_discount', 'new_discount', 'ribbon_unchanged', 'sell_type_unchanged']


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, file_pointer, code, message, headers, new_url):
        raise urllib.error.HTTPError(request.full_url, code, 'API redirect refused', headers, file_pointer)


OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def api(path, *, method='GET', body=None, token=None):
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    if body is not None:
        headers['Content-Type'] = 'application/json'
    request = urllib.request.Request(
        BASE + path,
        data=json.dumps(body, ensure_ascii=False).encode('utf-8') if body is not None else None,
        headers=headers,
        method=method,
    )
    with OPENER.open(request, timeout=30) as response:
        return json.load(response)


def variants(response):
    return [variant for group in response.get('groups', []) for variant in group.get('variants', [])]


def catalog():
    first = api('/catalog/products?inStock=false&sort=title&perPage=120&page=1')
    page_count = (first['total'] + 119) // 120
    with ThreadPoolExecutor(max_workers=6) as executor:
        pages = list(executor.map(
            lambda page: api(f'/catalog/products?inStock=false&sort=title&perPage=120&page={page}'),
            range(2, page_count + 1),
        ))
    result = {}
    for page in [first, *pages]:
        for product in variants(page):
            sku = str(product.get('sku') or '')
            if sku:
                if sku in result and result[sku]['id'] != product['id']:
                    raise RuntimeError(f'duplicate live SKU {sku}')
                result[sku] = product
    return result


def product_state(product):
    return (
        int(product.get('price') or 0), int(product.get('oldPrice') or 0),
        product.get('ribbon') or '', product.get('sellType') or '',
    )


def plan_rows(source, live):
    source_skus = {row['sku'] for row in source}
    extra = sorted(sku for sku, product in live.items() if product.get('ribbon') == RIBBON and sku not in source_skus)
    if extra:
        raise RuntimeError(f'{len(extra)} extra Black Friday SKUs require review: {extra[:10]}')
    rows = []
    for original in source:
        sku = original['sku']
        product = live.get(sku)
        if not product:
            raise RuntimeError(f'SKU {sku} missing from live catalogue')
        if int(product['id']) != int(original['id']) or product['productId'] != original['productId'] or product.get('status') != 'active':
            raise RuntimeError(f'SKU {sku} identity or status changed')
        expected = (int(original['sale_price']), int(original['regular_price']), RIBBON, 'فقط نقدی')
        if product_state(product) != expected:
            raise RuntimeError(f'SKU {sku} campaign price or terms changed; manual review required')
        discount = int(product.get('discount') or 0)
        if discount < 0 or discount > 100:
            raise RuntimeError(f'SKU {sku} has an invalid discount')
        rows.append({
            'action': 'zero_discount' if discount else 'already_zero',
            'id': original['id'], 'productId': original['productId'], 'sku': sku, 'title': original['title'],
            'price_unchanged': expected[0], 'old_price_unchanged': expected[1],
            'current_discount': discount, 'new_discount': 0,
            'ribbon_unchanged': expected[2], 'sell_type_unchanged': expected[3],
        })
    return rows


def csv_bytes(rows):
    stream = io.StringIO(newline='')
    writer = csv.DictWriter(stream, fieldnames=FIELDS)
    writer.writeheader()
    writer.writerows(rows)
    return ('\ufeff' + stream.getvalue()).encode('utf-8')


def apply_rows(rows, token):
    for index, row in enumerate(rows, start=1):
        if row['action'] == 'already_zero':
            continue
        sku = row['sku']
        detail = api('/catalog/products/' + urllib.parse.quote(row['productId'], safe=''))['product']
        expected = (int(row['price_unchanged']), int(row['old_price_unchanged']), row['ribbon_unchanged'], row['sell_type_unchanged'])
        if (detail.get('sku') != sku or int(detail.get('id') or 0) != int(row['id']) or
                detail.get('status') != 'active' or product_state(detail) != expected or
                int(detail.get('discount') or 0) != int(row['current_discount'])):
            raise RuntimeError(f'SKU {sku} changed after review; stopped before update {index}')
        try:
            updated = api(f"/admin/products/{row['id']}", method='PATCH', body={'discount': 0}, token=token)['product']
        except urllib.error.HTTPError as error:
            raise RuntimeError(f'PATCH failed for SKU {sku}: HTTP {error.code}; stopped after {index - 1} rows') from None
        if product_state(updated) != expected or int(updated.get('discount') or 0) != 0:
            raise RuntimeError(f'PATCH response mismatch for SKU {sku}; stopped after {index} rows')
        print(f'{index}/{len(rows)} SKU {sku} discount zeroed')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--approved-plan-sha256')
    args = parser.parse_args()
    with SOURCE.open(encoding='utf-8-sig', newline='') as file:
        source = list(csv.DictReader(file))
    if len(source) != 242 or len({row['sku'] for row in source}) != 242:
        raise RuntimeError('the original campaign snapshot must contain exactly 242 unique SKUs')
    rows = plan_rows(source, catalog())
    data = csv_bytes(rows)
    digest = hashlib.sha256(data).hexdigest()
    if not args.apply:
        PLAN.write_bytes(data)
        print(json.dumps({
            'products': len(rows), 'to_zero': sum(row['action'] == 'zero_discount' for row in rows),
            'already_zero': sum(row['action'] == 'already_zero' for row in rows),
            'plan_sha256': digest, 'plan_file': str(PLAN),
        }, ensure_ascii=False))
        return
    if not args.approved_plan_sha256 or not re.fullmatch('[0-9a-f]{64}', args.approved_plan_sha256):
        raise SystemExit('--apply requires the approved plan SHA-256')
    if not PLAN.exists() or hashlib.sha256(PLAN.read_bytes()).hexdigest() != digest or digest != args.approved_plan_sha256:
        raise SystemExit('The live catalogue or reviewed CSV changed. Run dry-run again and review the new plan.')
    token = os.environ.get('TAMAS_ADMIN_TOKEN')
    if not token:
        raise SystemExit('TAMAS_ADMIN_TOKEN is not set; no updates sent.')
    apply_rows(rows, token)


if __name__ == '__main__':
    main()
