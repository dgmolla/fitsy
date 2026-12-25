"""Render real posts with menu-posts.py and check the placement rules they must keep.

Fixture numbers are Fitsy's own estimates and menu prices for Burrito King and Tacos 1986 in Los Angeles;
photos and the app screen are the repository's own dish photos and app screenshot.
"""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest

from PIL import Image

HERE = Path(__file__).parent
ROOT = HERE.parent.parent
spec = importlib.util.spec_from_file_location('menu_posts', HERE / 'menu-posts.py')
posts = importlib.util.module_from_spec(spec)
spec.loader.exec_module(posts)

SCREEN = ROOT / 'apps/mobile/assets/app-screenshot.png'


def card_post(hook):
    return {
        'id': 'k01-burritoking', 'kind': 'card', 'photo': {'src': 'dish.jpg'}, 'tag': '-553 CAL', 'hook': hook,
        'rows': ['ASADA BOWL: 580 CAL · 42G PROTEIN · $17.99', 'SUPREME WET BURRITO: 1,133 CAL · 42G PROTEIN · $18.99'],
        'note': 'Burrito King · Fitsy estimates · not sponsored',
    }


def carousel_post():
    step = lambda title, sub, n: {'title': title, 'sub': sub, 'photo': {'src': f'step{n}.jpg'}}
    return {
        'id': 'c01-tacos1986', 'kind': 'carousel', 'photo': {'src': 'dish.jpg'}, 'tag': '$6.61',
        'hook': "TACOS 1986'S POLLO PERRÓN HAS 42G PROTEIN FOR $6.61",
        'steps': [step('ORDER THE POLLO PERRÓN', 'GRILLED CHICKEN, CHEESE + GUAC ON A FLOUR TORTILLA', 1),
                  step('GO POLLO, NOT ADOBADA', '42G VS 35G PROTEIN, SAME $6.61', 2),
                  step('SKIP THE POLLO BURRITO', '846 CAL FOR 13G MORE PROTEIN', 3),
                  step('ONE PERRÓN, DONE', '~42G PROTEIN, 517 CAL', 4)],
        'pills': {'protein': '42G', 'cal': '517', 'price': '$6.61'},
        'note': "Fitsy estimates. Prices as listed in Fitsy. Not sponsored; Tacos 1986 isn't affiliated with Fitsy.",
        'app': {'screen': 'screen.png', 'steps_line': 'search “tacos”  →  swipe to Tacos 1986  →  tap in + save'},
        'reel': {'hook': '42g protein for $6.61 at Tacos 1986', 'beats': ['order the pollo perrón', '42g protein · 517 cal', '$6.61'],
                 'tour_head': 'Search “tacos”'},
    }


class MenuPostsTests(unittest.TestCase):
    def setUp(self):
        self.base = tempfile.mkdtemp(prefix='menu-posts-')
        self.addCleanup(shutil.rmtree, self.base)
        for name, src in [('dish.jpg', '02'), ('step1.jpg', '03'), ('step2.jpg', '04'), ('step3.jpg', '05'), ('step4.jpg', '06')]:
            shutil.copy(ROOT / f'apps/mobile/assets/dishes/{src}.jpg', os.path.join(self.base, name))
        shutil.copy(SCREEN, os.path.join(self.base, 'screen.png'))

    def render(self, *items, reel_frames=False):
        path = os.path.join(self.base, 'spec.json')
        Path(path).write_text(json.dumps({'posts': list(items)}, ensure_ascii=False))
        out = os.path.join(self.base, 'out')
        with contextlib.redirect_stdout(io.StringIO()):
            posts.main([path, out] + (['--reel-frames'] if reel_frames else []))
        return out

    def test_posts_come_out_at_4_5_and_reel_frames_at_9_16(self):
        # The ask: 4:5 how-to-order carousels and single-image cards, with 9:16 reel variants.
        out = self.render(carousel_post(), card_post('SAME 42G PROTEIN. 553 FEWER CALORIES.'), reel_frames=True)
        sizes = {f: Image.open(os.path.join(out, f)).size for f in sorted(os.listdir(out))}
        self.assertEqual(sizes, {
            'c01-tacos1986-1.png': (1080, 1350), 'c01-tacos1986-2.png': (1080, 1350), 'c01-tacos1986-3.png': (1080, 1350),
            'c01-tacos1986-reel-1.png': (1080, 1920), 'c01-tacos1986-reel-2.png': (1080, 1920), 'c01-tacos1986-reel-3.png': (1080, 1920),
            'k01-burritoking.png': (1080, 1350),
        })

    def test_card_keeps_its_text_out_of_the_grid_crop_and_refuses_a_hook_that_cannot(self):
        # Fitsy's placement rule: key text stays inside each placement's safe area. The 3:4 profile grid
        # crops 34 px off each side of a 1080 x 1350 post, so text keeps 60 px clear of both edges.
        out = self.render(card_post('SAME 42G PROTEIN. 553 FEWER CALORIES.'))
        band = Image.open(os.path.join(out, 'k01-burritoking.png')).convert('L').crop((0, 770, 1080, 1350))
        lit = band.point(lambda v: 255 if v > 90 else 0).getbbox()
        self.assertIsNotNone(lit)
        self.assertGreaterEqual(lit[0], 60)
        self.assertLessEqual(lit[2], 1020)
        self.assertLessEqual(770 + lit[3], 1320)
        too_long = 'THE SUPREME WET BURRITO HAS THE SAME 42G PROTEIN AS THE ASADA BOWL BUT 553 MORE CALORIES, ' \
                   'SO ORDER THE BOWL EVERY SINGLE TIME YOU GO'
        with self.assertRaises(posts.SafeAreaError):
            self.render(card_post(too_long))

    def test_refuses_a_post_the_layout_cannot_hold_or_that_drops_the_estimate_label(self):
        # Four step slots and two row slots; a fifth step would overlap the pills and a third row the note.
        # The repository's nutrition rule: estimated macros are never shown at false precision, so each post labels them.
        three_rows = card_post('SAME 42G PROTEIN. 553 FEWER CALORIES.')
        three_rows['rows'].append('ASADA FRIES: 889 CAL · 26G PROTEIN · $17.50')
        five_steps = carousel_post()
        five_steps['steps'].append(dict(five_steps['steps'][0]))
        unlabelled = card_post('SAME 42G PROTEIN. 553 FEWER CALORIES.')
        unlabelled['note'] = 'Burrito King · not sponsored'
        for post in (three_rows, five_steps, unlabelled):
            with self.subTest(post=post['id']), self.assertRaises(posts.SpecError):
                self.render(post)

    def test_fitsy_slide_shows_the_whole_screen_in_a_centred_phone(self):
        # Fitsy's app-view rule: the unedited app in a large phone, dead-centre horizontally, never stretched.
        out = self.render(carousel_post())
        slide = Image.open(os.path.join(out, 'c01-tacos1986-3.png')).convert('RGB')
        row = [slide.getpixel((x, 600)) for x in range(slide.width)]
        frame = [(22, 26, 23), (70, 76, 72)]  # the bezel and its outline
        bezel = [x for x, px in enumerate(row) if any(max(abs(a - b) for a, b in zip(px, c)) <= 6 for c in frame)]
        left, right = bezel[0], bezel[-1]
        self.assertLessEqual(abs((left + right + 1) / 2 - 540), 1)
        screen = Image.open(SCREEN)
        # A 900 px tall screen keeps the screenshot's own width-to-height ratio inside an 11 px bezel.
        self.assertLessEqual(abs((right - left + 1) - (round(900 * screen.width / screen.height) + 22)), 1)


if __name__ == '__main__':
    unittest.main()
