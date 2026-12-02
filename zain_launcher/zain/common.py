"""Спільні шляхи та допоміжні функції Zain Launcher."""
import hashlib
import json
import os
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

VERSION = "3.0"

# ---------------- ШЛЯХИ ----------------
if getattr(sys, "frozen", False):
    APP_DIR = pathlib.Path(sys.executable).parent.resolve()      # де лежить exe
    RES_DIR = pathlib.Path(getattr(sys, "_MEIPASS", APP_DIR))    # ресурси збірки
else:
    APP_DIR = RES_DIR = pathlib.Path(__file__).resolve().parent.parent

BASE_DIR = APP_DIR
DATA_DIR = BASE_DIR / "minecraft_data"
SHARED_DIR = DATA_DIR / "shared"            # versions, libraries, assets, runtime
INSTANCES_DIR = DATA_DIR / "instances"
SKINS_DIR = DATA_DIR / "skins"
WALLPAPERS_DIR = DATA_DIR / "wallpapers"
ICONS_DIR = DATA_DIR / "icons"
CACHE_DIR = DATA_DIR / "cache"
SETTINGS_FILE = DATA_DIR / "settings.json"

UA = {"User-Agent": f"ZainLauncher/{VERSION} (custom offline launcher)"}


def gui_candidates():
    return [
        RES_DIR / "gui",
        APP_DIR / "gui",
        APP_DIR / "_internal" / "gui",
        pathlib.Path(__file__).resolve().parent.parent / "gui",
    ]


def find_gui_dir():
    for c in gui_candidates():
        if (c / "index.html").exists():
            return c
    return gui_candidates()[0]


# ---------------- ШЛЯХИ/ФАЙЛИ ----------------
def resolve_dir(path_str):
    """Відносні шляхи рахуємо від папки лаунчера."""
    p = pathlib.Path(path_str or "")
    return p if p.is_absolute() else BASE_DIR / p


def inside(base, target):
    """True, якщо target лежить всередині base (захист від ../)."""
    try:
        pathlib.Path(target).resolve().relative_to(pathlib.Path(base).resolve())
        return True
    except (ValueError, OSError):
        return False


def slugify(name, fallback="item"):
    s = re.sub(r"[^\w\-]+", "_", (name or "").strip(), flags=re.UNICODE).strip("_")
    return s or fallback


def safe_filename(name):
    """Прибирає з імені файлу все, що може вийти за межі папки."""
    name = os.path.basename(str(name).replace("\\", "/"))
    name = re.sub(r'[<>:"|?*\x00-\x1f]', "_", name).strip(" .")
    return name or "file"


def human_size(n):
    n = float(n or 0)
    for unit in ("Б", "КБ", "МБ", "ГБ"):
        if n < 1024 or unit == "ГБ":
            return f"{n:.0f} {unit}" if unit == "Б" else f"{n:.1f} {unit}"
        n /= 1024


def dir_size(path):
    total = 0
    for root, _dirs, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


def offline_uuid(username):
    h = bytearray(hashlib.md5(("OfflinePlayer:" + username).encode("utf-8")).digest())
    h[6] = (h[6] & 0x0F) | 0x30
    h[8] = (h[8] & 0x3F) | 0x80
    return str(uuid.UUID(bytes=bytes(h)))


def sha1_file(path):
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def purge_empty_files(root):
    """Видаляє файли нульового розміру від обірваних завантажень."""
    root = pathlib.Path(root)
    if not root.exists():
        return
    for p in root.rglob("*"):
        try:
            if p.is_file() and p.stat().st_size == 0:
                p.unlink()
        except OSError:
            pass


# ---------------- МЕРЕЖА ----------------
def http_json(url, data=None, timeout=20, headers=None):
    """GET (або POST, якщо data != None) з JSON-відповіддю."""
    hdrs = dict(UA)
    body = None
    if data is not None:
        body = json.dumps(data).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=body, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
    return json.loads(raw) if raw.strip() else None


def http_bytes(url, timeout=30, max_bytes=8 * 1024 * 1024):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = resp.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError("Файл завеликий")
    return data


def download_file(url, dest, sha1=None, progress=None, tries=3):
    """Качає файл у dest через .part; перевіряє sha1, якщо вказано."""
    dest = pathlib.Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60) as resp, open(part, "wb") as f:
                total = int(resp.headers.get("Content-Length") or 0)
                done = 0
                while True:
                    chunk = resp.read(1 << 16)
                    if not chunk:
                        break
                    f.write(chunk)
                    done += len(chunk)
                    if progress:
                        progress(done, total)
            if sha1 and sha1_file(part).lower() != sha1.lower():
                raise IOError("Контрольна сума не збігається")
            os.replace(part, dest)
            return dest
        except Exception as e:  # noqa: BLE001
            last = e
            try:
                part.unlink()
            except OSError:
                pass
            time.sleep(1 + attempt)
    raise last


def png_size(data):
    """(ширина, висота) PNG-файлу з байтів, або None."""
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")


def data_uri_png(data):
    import base64
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")


def now():
    return int(time.time())
