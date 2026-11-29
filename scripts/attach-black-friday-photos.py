"""Give photo-less Black Friday cases the photo of their design's bundle product.

Each design (pastel guard, So Cool, ...) has one «سبد» bundle product whose photo
already lives on the site. Every model of that design without a photo gets the
same stored photo through POST /admin/products/photos (onlyMissing, so a product
that has a working photo keeps it).

Dry-run is the default. --apply needs TAMAS_ADMIN_TOKEN in the environment.
"""
import argparse
import json
import os
import urllib.parse
import urllib.request

BASE = 'https://tamasmarket.com/api'
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

# Title fragment (normalised Persian letters) -> SKU of the design's bundle product.
DESIGNS = {
    'گارد پاستیلی': '02010104588',
    'گارد عروسکی دو تیکه': '02010104586',
    'گارد مگ سیف شفاف': '02010104585',
    'گارد هولوگرامی so cool': '02010104587',
    'car logo': '02010104584',
}


def norm(text: str) -> str:
    return (text or '').replace('ك', 'ک').replace('ي', 'ی').replace('‌', ' ').lower()


def api(path: str, *, body: dict | None = None, token: str | None = None) -> dict:
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    data = None
    if body is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps(body, ensure_ascii=False).encode('utf-8')
    request = urllib.request.Request(BASE + path, data=data, headers=headers, method='POST' if body is not None else 'GET')
    with OPENER.open(request, timeout=60) as response:
        return json.load(response)


def variants(query: dict) -> list[dict]:
    rows, page = [], 1
    while True:
        result = api('/catalog/products?' + urllib.parse.urlencode({**query, 'inStock': 'false', 'perPage': 120, 'page': page}))
        rows += [v for group in result.get('groups', []) for v in group.get('variants', [])]
        if page * 120 >= result['total']:
            return rows
        page += 1


def bundle_photo(sku: str) -> str:
    match = next((v for v in variants({'q': sku}) if v.get('sku') == sku), None)
    if not match or not match.get('imageUrl'):
        raise SystemExit(f'Bundle product {sku} has no photo on the site; stopped.')
    return match['imageUrl']


def main(apply: bool) -> None:
    photos = {fragment: bundle_photo(sku) for fragment, sku in DESIGNS.items()}
    items, left = [], []
    for row in variants({'blackFriday': 'true'}):
        if row.get('imageUrl'):
            continue
        fragment = next((f for f in DESIGNS if f in norm(row['title'])), None)
        if fragment:
            items.append({'code': row['sku'], 'imageUrl': photos[fragment], 'gallery': [], '_design': fragment})
        else:
            left.append(row['title'])
    counts = {f: sum(i['_design'] == f for i in items) for f in DESIGNS}
    print(json.dumps({'to_attach': len(items), 'by_design': counts, 'still_without_photo': len(left)}, ensure_ascii=False, indent=1))
    if not apply:
        return
    token = os.environ.get('TAMAS_ADMIN_TOKEN')
    if not token:
        raise SystemExit('TAMAS_ADMIN_TOKEN is not set; nothing was sent.')
    payload = {'onlyMissing': True, 'items': [{k: v for k, v in i.items() if k != '_design'} for i in items]}
    report = api('/admin/products/photos', body=payload, token=token)
    statuses: dict[str, int] = {}
    for result in report['results']:
        statuses[result['status']] = statuses.get(result['status'], 0) + 1
        if result['status'] != 'updated':
            print(result['code'], result['status'], result['message'])
    print(json.dumps({'updated': report['updated'], 'statuses': statuses}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    main(parser.parse_args().apply)
