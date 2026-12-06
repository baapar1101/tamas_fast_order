"""Extracts the price-list image template from the designer's layered PSDs.

Usage (needs `pip install psd-tools pillow`):
    python scripts/price-list-template/extract_assets.py DAY.psd NIGHT.psd

Writes apps/api/assets/price-list/{day,night}/*.png, background.jpg and
manifest.json. Every layer of the PSD is a full-canvas raster, so the text
that changes (date, product names, prices) is erased from the pills and the
API draws it again (services/price-list-image.ts).
"""
import colorsys
import json
import os
import sys

from PIL import Image
from psd_tools import PSDImage

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'apps', 'api', 'assets', 'price-list')


def layers_by_name(psd):
    found = {}
    for layer in psd:
        image = layer.topil()
        if image is not None:
            found[layer.name] = image.convert('RGBA')
    return found


def crop(image, pad=0):
    box = image.getchannel('A').getbbox()
    left, top, right, bottom = box
    box = (max(0, left - pad), max(0, top - pad), min(image.width, right + pad), min(image.height, bottom + pad))
    return image.crop(box), box


def blank_pill(image, sample_x, x_from, x_to):
    """Erase text from a pill whose fill is uniform horizontally: copy one clean column across."""
    pixels = image.load()
    for y in range(image.height):
        source = pixels[sample_x, y]
        for x in range(x_from, x_to):
            pixels[x, y] = source
    return image


def recolour(image, hue, saturation_scale=1.0):
    """The Samsung band in another hue: the band for brands without a designed band."""
    pixels = image.load()
    for y in range(image.height):
        for x in range(image.width):
            r, g, b, a = pixels[x, y]
            if a == 0:
                continue
            h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
            if s < 0.25:
                continue
            nr, ng, nb = colorsys.hsv_to_rgb(hue, min(1, s * saturation_scale), v)
            pixels[x, y] = (round(nr * 255), round(ng * 255), round(nb * 255), a)
    return image


def export(mode, psd_path):
    psd = PSDImage.open(psd_path)
    layers = layers_by_name(psd)
    folder = os.path.join(OUT, mode)
    os.makedirs(folder, exist_ok=True)
    placed = {}

    def save(name, image, box):
        image.save(os.path.join(folder, f'{name}.png'), optimize=True)
        placed[name] = {'left': box[0], 'top': box[1], 'width': image.width, 'height': image.height}

    # The PSD's merged image is the background alone.
    psd.composite().convert('RGB').save(os.path.join(folder, 'background.jpg'), quality=92)

    for name, key in [
        ('header_panel', 'Header panel'), ('header_logo', 'Header logo'), ('header_title', 'Header title text'),
        ('status_badge', 'Status badge online'), ('band_samsung', 'SAMSUNG brand band + logo'),
        ('band_xiaomi', 'XIAOMI brand band + logo'), ('note1_panel', 'Note 1 panel'), ('note1_content', 'Note 1 icon+text'),
        ('note2_panel', 'Note 2 panel'), ('note2_content', 'Note 2 icon+text'), ('note3_panel', 'Note 3 panel'),
        ('note3_content', 'Note 3 icon+text'), ('footer', 'Footer site pill'), ('card', 'SAMSUNG card'),
    ]:
        image, box = crop(layers[key])
        save(name, image, box)

    # Date pill: erase «۱۴ آذر · ساعت ۱۸:۵۹», keep the pill.
    image, box = crop(layers['Date pill'])
    left = box[0]
    save('date_pill', blank_pill(image, 100 - left, 101 - left, 386 - left), box)

    # Price pill of row 01: erase the digits.
    image, box = crop(layers['SAMSUNG row 01 price'])
    left = box[0]
    save('price_pill', blank_pill(image, 575 - left, 576 - left, 742 - left), box)

    # A band for any other brand: the Samsung band without its logo, in the header's teal.
    image, box = crop(layers['SAMSUNG brand band + logo'])
    blank_pill(image, 40 - box[0], 41 - box[0], 770 - box[0])
    save('band_generic', recolour(image, 192 / 360, 0.75), box)

    return placed


def main():
    day_psd, night_psd = sys.argv[1], sys.argv[2]
    manifest = {
        'canvas': {'width': 1600, 'height': 1476},
        'layout': {
            # Geometry of the designer's template, in canvas pixels.
            'columns': [0, 790],
            'rowTop': 289,
            'rowPitch': 54,
            'rowHeight': 56,
            'stripe': {'left': 31, 'right': 779},
            'nameLeft': 54,
            'dotCenterX': 499.5,
            'dotDiameter': 38,
            'pricePillLeft': 549,
            'pricePillTop': 294,
            'templateRows': 16,
            'cardBottom': 1216,
        },
        'modes': {
            'day': {
                'layers': export('day', day_psd),
                'colors': {'name': '#222f39', 'price': '#6b2f00', 'date': '#0f2a44', 'stripe': 'rgba(54,91,145,0.055)', 'brand': '#ffffff', 'title': '#ffffff'},
            },
            'night': {
                'layers': export('night', night_psd),
                'colors': {'name': '#f1f5f9', 'price': '#ffed7c', 'date': '#ffffff', 'stripe': 'rgba(255,255,255,0.047)', 'brand': '#ffffff', 'title': '#ffffff'},
            },
        },
    }
    with open(os.path.join(OUT, 'manifest.json'), 'w', encoding='utf-8') as handle:
        json.dump(manifest, handle, indent=2)
    print('assets written to', OUT)


if __name__ == '__main__':
    main()
