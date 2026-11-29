"""End the 2026 Black Friday sale: put the 242 products back as they were.

Restores price, old price, discount, ribbon and sell type from the snapshot
taken before the sale (outputs/black-friday-2026-plan-original-before-apply.csv).
The discount percent comes from the old server's export of the same day where
available, otherwise 0. Status and stock are never touched: products stay.

Dry-run is the default and writes a CSV plan. --apply needs that plan's
SHA-256 and an admin Bearer token in TAMAS_ADMIN_TOKEN (never printed).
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
BASE = 'https://tamasmarket.com/api'
RIBBON = 'ویژه بلک فرایدی'
CASH_ONLY = 'فقط نقدی'
SNAPSHOT = ROOT / 'outputs/black-friday-2026-plan-original-before-apply.csv'
OLD_SERVER = ROOT / 'outputs/black_friday_products_2026-11-25.csv'
PLAN = ROOT / 'outputs/black-friday-2026-end-plan.csv'
FIELDS = ['action', 'id', 'productId', 'sku', 'title',
          'live_price', 'live_old_price', 'live_discount', 'live_ribbon', 'live_sell_type',
          'restore_price', 'restore_old_price', 'restore_discount', 'restore_ribbon', 'restore_sell_type']

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def api(path, *, method='GET', body=None, token=None):
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    if body is not None:
        headers['Content-Type'] = 'application/json'
    request = urllib.request.Request(
        BASE + path,
        data=json.dumps(body, ensure_ascii=False).encode('utf-8') if body is not None else None,
        headers=headers, method=method,
    )
    with OPENER.open(request, timeout=30) as response:
        return json.load(response)


def live(product_id):
    return api('/catalog/products/' + urllib.parse.quote(product_id, safe=''))['product']


def state(product):
    return (int(product.get('price') or 0), product.get('oldPrice') or '', int(product.get('discount') or 0),
            product.get('ribbon') or '', product.get('sellType') or '')


def build_rows():
    snapshot = list(csv.DictReader(SNAPSHOT.open(encoding='utf-8-sig')))
    if len(snapshot) != 242 or len({row['sku'] for row in snapshot}) != 242:
        raise SystemExit('the pre-sale snapshot must hold exactly 242 unique SKUs')
    old_discount = {row['sku']: int(row['discount'] or 0)
                    for row in csv.DictReader(OLD_SERVER.open(encoding='utf-8-sig')) if not row['deleted_at']}
    with ThreadPoolExecutor(max_workers=6) as executor:
        products = list(executor.map(lambda row: live(row['productId']), snapshot))
    rows = []
    for original, product in zip(snapshot, products):
        if int(product['id']) != int(original['id']) or product.get('sku') != original['sku']:
            raise SystemExit(f"SKU {original['sku']} no longer matches its product id; review by hand")
        target = (int(original['regular_price']),
                  int(original['current_old_price']) if original['current_old_price'] else '',
                  old_discount.get(original['sku'], 0), '', original['current_sell_type'])
        current = state(product)
        if current == target:
            action = 'already_restored'
        elif current[0] == int(original['sale_price']) and current[3] == RIBBON:
            action = 'restore'
        else:
            action = 'changed_by_someone_skip'
        rows.append({
            'action': action, 'id': original['id'], 'productId': original['productId'],
            'sku': original['sku'], 'title': original['title'],
            'live_price': current[0], 'live_old_price': current[1], 'live_discount': current[2],
            'live_ribbon': current[3], 'live_sell_type': current[4],
            'restore_price': target[0], 'restore_old_price': target[1], 'restore_discount': target[2],
            'restore_ribbon': target[3], 'restore_sell_type': target[4],
        })
    return rows


def csv_bytes(rows):
    stream = io.StringIO(newline='')
    writer = csv.DictWriter(stream, fieldnames=FIELDS)
    writer.writeheader()
    writer.writerows(rows)
    return ('﻿' + stream.getvalue()).encode('utf-8')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--approved-plan-sha256')
    args = parser.parse_args()
    rows = build_rows()
    data = csv_bytes(rows)
    digest = hashlib.sha256(data).hexdigest()
    count = lambda name: sum(row['action'] == name for row in rows)
    if not args.apply:
        PLAN.write_bytes(data)
        print(json.dumps({'restore': count('restore'), 'already_restored': count('already_restored'),
                          'changed_by_someone_skip': count('changed_by_someone_skip'),
                          'plan_sha256': digest, 'plan_file': str(PLAN)}, ensure_ascii=False))
        return
    if not args.approved_plan_sha256 or not re.fullmatch('[0-9a-f]{64}', args.approved_plan_sha256):
        raise SystemExit('--apply needs --approved-plan-sha256 from the dry run')
    if digest != args.approved_plan_sha256:
        raise SystemExit('The live catalogue changed since the dry run. Run the dry run again.')
    token = os.environ.get('TAMAS_ADMIN_TOKEN')
    if not token:
        raise SystemExit('TAMAS_ADMIN_TOKEN is not set; nothing was sent.')
    done = 0
    for index, row in enumerate(rows, start=1):
        if row['action'] != 'restore':
            continue
        body = {
            'price': row['restore_price'],
            'oldPrice': row['restore_old_price'] or None,
            'discount': row['restore_discount'],
            'ribbon': None,
            'sellType': row['restore_sell_type'] or None,
        }
        try:
            updated = api(f"/admin/products/{row['id']}", method='PATCH', body=body, token=token)['product']
        except urllib.error.HTTPError as error:
            raise SystemExit(f"PATCH failed for SKU {row['sku']} with HTTP {error.code}; {done} restored so far. "
                             'Run the dry run again to continue.') from None
        expected = (row['restore_price'], row['restore_old_price'], row['restore_discount'], '', row['restore_sell_type'])
        if state(updated) != expected:
            raise SystemExit(f"SKU {row['sku']} saved differently than planned; stopped after {done + 1} for review.")
        done += 1
        print(f"{index}/{len(rows)} SKU {row['sku']} restored")
    print(f'done: {done} restored')


if __name__ == '__main__':
    main()
