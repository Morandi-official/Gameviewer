"""Exercise the actual overlay in an isolated, newly booted Android 14 test AVD."""
import re
from pathlib import Path
import struct
import subprocess
import sys
import time
from typing import NamedTuple
from xml.etree import ElementTree

PACKAGE = 'com.morandi.gameviewer'


def adb(*args):
    return subprocess.check_output(['adb', *args], timeout=30)


def shell(*args):
    return adb('shell', *args).decode().strip()


def screenshot(name):
    Path(name + '.png').write_bytes(adb('exec-out', 'screencap', '-p'))


class Panel(NamedTuple):
    x: int
    y: int
    width: int
    height: int


def overlay_frame(windows):
    # System UI has other APPLICATION_OVERLAY windows. Use this package's
    # actual frame, which already includes status-bar and cutout adjustments.
    for entry in re.split(r'^\s*Window #\d+ Window\{', windows, flags=re.M):
        if ('package=' + PACKAGE + ' ' not in entry or 'ty=APPLICATION_OVERLAY' not in entry
                or 'isVisible=true' not in entry):
            continue
        match = re.search(r'\bframe=\[(\d+),(\d+)\]\[(\d+),(\d+)\]', entry)
        if match:
            x, y, right, bottom = map(int, match.groups())
            return Panel(x, y, right - x, bottom - y)
    return None


def green_coverage(frame, panel, density):
    # Native title and HTML content paint separately. Sampling only the title
    # would allow a blank WebView to pass. Exclude its rounded corners and grip.
    width, height, fmt = struct.unpack_from('<III', frame)
    assert fmt in (1, 2) and len(frame) >= 4 * width * height
    pixels = memoryview(frame)[-4 * width * height:]
    x, y, w, h = panel
    assert 0 <= x < x + w <= width and 0 <= y < y + h <= height, panel

    def fraction(top, bottom):
        green = total = 0
        step = max(1, round(3 * density))
        margin = round(8 * density)
        for j in range(y + top, y + bottom, step):
            for i in range(x + margin, x + w - margin, step):
                offset = (j * width + i) * 4
                r, g, b = pixels[offset:offset + 3]
                green += g > r + 32 and g > b + 6 and 50 < g < 168
                total += 1
        return green / max(1, total)

    return (fraction(round(5 * density), round(29 * density)),
            fraction(round(43 * density), h - round(8 * density)))


def wait_for_panel(stage, density, geometry, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        time.sleep(1)
        panel = overlay_frame(shell('dumpsys', 'window', 'windows'))
        if not panel or not geometry(panel):
            continue
        title, web = green_coverage(adb('exec-out', 'screencap'), panel, density)
        print(f'{stage}: {panel}, green title={title:.1%}, WebView={web:.1%}')
        if title > .45 and web > .065:
            screenshot(stage)
            return panel
    raise AssertionError(f'{stage}: no rendered overlay with expected bounds, last frame {panel}')


def swipe(x, y, dx, dy):
    shell('input', 'swipe', str(x), str(y), str(x + dx), str(y + dy), '650')


def tap(x, y):
    shell('input', 'tap', str(x), str(y))


def press_button(consent=False):
    # The Android 14 image uses English system dialogs. Select only the OS
    # projection prompt naming this app, on the isolated synthetic AVD.
    for _ in range(8):
        time.sleep(1)
        if 'dumped' not in shell('uiautomator', 'dump', '/sdcard/ui.xml'):
            continue
        xml = adb('exec-out', 'cat', '/sdcard/ui.xml')
        tree = ElementTree.fromstring(xml)
        if consent:
            Path('consent.xml').write_bytes(xml)
            if b'Gameviewer' not in xml:
                continue
        for element in tree.iter('node'):
            label = element.get('text', '').strip()
            if consent:
                if (element.get('package') != 'com.android.systemui' or
                        label.lower() not in {'start now', 'share screen', 'share', 'start'} or
                        element.get('enabled') != 'true'):
                    continue
                screenshot('consent')
            elif label != '开启悬浮窗':
                continue
            x1, y1, x2, y2 = map(int, re.findall(r'\d+', element.get('bounds')))
            tap((x1 + x2) // 2, (y1 + y2) // 2)
            return
    raise RuntimeError('System screen-sharing prompt not found' if consent else 'Launch button not found')


def recommendation(stage, panel, density, previous=None):
    # Non-focusable overlays need not appear in UIAutomator's active window.
    # Only a successful live reading paints the gold 建议 badge in quickResult.
    # The centered label moves right as the suggested six cards become three.
    for _ in range(25):
        time.sleep(1)
        frame = adb('exec-out', 'screencap')
        width, height, fmt = struct.unpack_from('<III', frame)
        assert fmt in (1, 2)
        pixels = memoryview(frame)[-4 * width * height:]
        badge = []
        step = max(1, round(density))
        for y in range(panel.y + round(41 * density), panel.y + panel.height - round(78 * density), step):
            for x in range(panel.x + step, panel.x + panel.width // 2, step):
                offset = (y * width + x) * 4
                r, g, b = pixels[offset:offset + 3]
                if r > 242 and 204 < g < 231 and 139 < b < 174:  # #ffda9c
                    badge.append(x)
        if len(badge) < 100:
            continue
        center = (sum(badge) / len(badge) - panel.x) / density
        if previous is not None and center - previous < 12:
            continue
        assert PACKAGE in shell('dumpsys', 'media_projection'), 'Projection session not active'
        print(f'{stage}: active screen sharing, recommendation badge at {center:.1f}dp')
        screenshot(stage)
        return center
    raise AssertionError(f'{stage}: no updated recommendation on synthetic cards')


def exercise_live(panel, density):
    if not any(shell('getprop', prop) == '1' for prop in ('ro.boot.qemu', 'ro.kernel.qemu')):
        raise RuntimeError('Only run sharing tests on an emulator')
    adb('install', '-r', sys.argv[2])
    print(shell('am', 'start', '-W', '-n', 'com.example.hand/.Hand'))
    time.sleep(2)
    screenshot('fixture')
    toggle = (panel.x + round(50 * density), panel.y + panel.height - round(22 * density))
    tap(*toggle)
    press_button(consent=True)
    first = recommendation('live-six', panel, density)
    width, height = struct.unpack_from('<II', adb('exec-out', 'screencap'))
    tap(width // 2, height * 3 // 4)  # Only the fixture changes. No second consent.
    recommendation('live-three', panel, density, first)
    tap(*toggle)
    for _ in range(10):
        time.sleep(1)
        if PACKAGE not in shell('dumpsys', 'media_projection'):
            screenshot('stopped')
            print('Live screen sharing stopped and released')
            return
    raise AssertionError('Screen sharing still active after stopping')


def main():
    shell('input', 'keyevent', 'KEYCODE_WAKEUP')
    shell('wm', 'dismiss-keyguard')
    adb('install', '-r', sys.argv[1])
    shell('cmd', 'appops', 'set', PACKAGE, 'SYSTEM_ALERT_WINDOW', 'allow')
    shell('pm', 'grant', PACKAGE, 'android.permission.POST_NOTIFICATIONS')
    print(shell('am', 'start', '-W', '-n', PACKAGE + '/.MainActivity'))
    time.sleep(3)
    screenshot('start')
    press_button()
    # wm reports the physical density first and any current override last.
    density = int(re.findall(r'density:\s*(\d+)', shell('wm', 'density'))[-1]) / 160
    print(f'Display density: {density} px/dp')

    def dp(value):
        return round(value * density)

    panel = wait_for_panel('overlay', density, lambda p:
                           dp(210) <= p.width <= dp(260) and dp(150) <= p.height <= dp(210), 60)
    services = shell('dumpsys', 'activity', 'services', PACKAGE)
    print(services[:1400])
    assert 'OverlayService' in services and 'isForeground=true' in services

    if len(sys.argv) > 2:
        exercise_live(panel, density)

    swipe(panel.x + dp(55), panel.y + dp(17), dp(40), dp(96))
    moved = wait_for_panel('moved', density, lambda p:
                           p.x > panel.x + dp(15) and p.y > panel.y + dp(50)
                           and p.width == panel.width and p.height == panel.height)
    swipe(moved.x + moved.width - dp(10), moved.y + moved.height - dp(10), dp(42), dp(56))
    resized = wait_for_panel('resized', density, lambda p:
                             p.width > moved.width + dp(18) and p.height > moved.height + dp(25))
    print('Android foreground service, WebView, drag and resize verified')
    if len(sys.argv) > 2:
        # The blue test background becomes visible through the green header.
        # Sample its plain left margin, away from the draggable dots.
        def blue():
            frame = adb('exec-out', 'screencap')
            width, height = struct.unpack_from('<II', frame)
            pixel = (resized.y + dp(17)) * width + resized.x + dp(4)
            return frame[4 * (pixel - width * height) + 2]

        control = (resized.x + resized.width - dp(112), resized.y + dp(17))
        before = blue()
        tap(*control)
        time.sleep(1)
        screenshot('adjust')
        tap(resized.x + resized.width // 2, resized.y + (resized.height + dp(34)) // 2)
        time.sleep(1)
        after = blue()
        screenshot('opacity')
        print(f'Opacity changed header blue channel from {before} to {after}')
        assert after > before + 10, 'No visible transparency change'
        tap(*control)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        screenshot('failure')
        raise
    finally:
        Path('window.txt').write_text(shell('dumpsys', 'window', 'windows'))
