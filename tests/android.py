"""Exercise the actual overlay in an isolated, newly booted Android 14 test AVD."""
import re
from pathlib import Path
import struct
import subprocess
import sys
import time
from xml.etree import ElementTree

PACKAGE = 'com.morandi.gameviewer'


def adb(*args):
    return subprocess.check_output(['adb', *args], timeout=30)


def shell(*args):
    return adb('shell', *args).decode().strip()


def screenshot(name):
    Path(name + '.png').write_bytes(adb('exec-out', 'screencap', '-p'))


def wait_for_table():
    # A foreground service can be alive before WebView has painted anything.
    # Check the middle of the Pixel 4 AVD, below the native header. Sample the
    # green felt in raw RGBA screenshots, avoiding an extra image dependency.
    for _ in range(20):
        time.sleep(3)
        frame = adb('exec-out', 'screencap')
        width, height, fmt = struct.unpack_from('<III', frame)
        assert fmt in (1, 2) and len(frame) >= 4 * width * height
        pixels = memoryview(frame)[-4 * width * height:]
        green = 0
        for j in range(10, 20):
            for i in range(10, 30):
                offset = ((height * j // 40) * width + width * i // 40) * 4
                r, g, b = pixels[offset:offset + 3]
                green += (g > r + 35 and g > b + 7 and 55 < g < 160)
        if green > 30:
            return True
    return False


def launch_button():
    for _ in range(6):
        time.sleep(1)
        shell('uiautomator', 'dump', '/sdcard/start.xml')
        tree = ElementTree.fromstring(adb('exec-out', 'cat', '/sdcard/start.xml'))
        for element in tree.iter('node'):
            if element.get('text') == '开启悬浮窗':
                return list(map(int, re.findall(r'\d+', element.get('bounds'))))
    raise RuntimeError('Overlay launch button not found')


if __name__ == '__main__':
    shell('input', 'keyevent', 'KEYCODE_WAKEUP')
    shell('wm', 'dismiss-keyguard')
    adb('install', '-r', sys.argv[1])
    shell('cmd', 'appops', 'set', PACKAGE, 'SYSTEM_ALERT_WINDOW', 'allow')
    shell('pm', 'grant', PACKAGE, 'android.permission.POST_NOTIFICATIONS')
    print(shell('am', 'start', '-W', '-n', PACKAGE + '/.MainActivity'))
    time.sleep(3)
    screenshot('start')
    x1, y1, x2, y2 = launch_button()
    shell('input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))
    rendered = wait_for_table()
    screenshot('overlay')
    windows = shell('dumpsys', 'window', 'windows')
    Path('window.txt').write_text(windows)
    services = shell('dumpsys', 'activity', 'services', PACKAGE)
    print(services[:1400])
    assert 'OverlayService' in services and 'isForeground=true' in services
    assert 'ty=APPLICATION_OVERLAY' in windows and PACKAGE in windows
    assert rendered, 'WebView has not rendered the playing table'
    print('Android foreground service, floating window and rendered table present')
