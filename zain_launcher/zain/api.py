"""JS-API для pywebview. Усі публічні методи повертають {ok, data} або {ok: False, error}."""
import functools
import json
import os
import pathlib
import shutil
import subprocess
import sys
import traceback
import urllib.error
import webbrowser

import minecraft_launcher_lib as mll
import webview

try:
    import requests
    _NET_ERRORS = (urllib.error.URLError, TimeoutError, ConnectionError, requests.RequestException)
except ImportError:     # pragma: no cover
    _NET_ERRORS = (urllib.error.URLError, TimeoutError, ConnectionError)

from . import files
import base64
import datetime
import time
import uuid

from .common import APP_DIR, ICONS_DIR, VERSION, WALLPAPERS_DIR, inside, resolve_dir, safe_filename
from .game import GameManager, mrpack_dependencies
from .modrinth import Modrinth
from . import ely, ms
from .servers import ping_server
from .skins import Skins
from .store import Store

SETTING_KEYS = {"theme", "username", "afterLaunch", "defaultRam", "javaPath", "jvmArgs",
                "lastInstance", "selectedSkin", "skinAnimation", "skinMode",
                "wallpaperId", "wallpaperDim", "wallpaperBlur", "autoBackup", "backupKeep", "msClientId"}
FALLBACK_VERSIONS = ["1.21.4", "1.21.1", "1.20.4", "1.20.1", "1.19.4", "1.18.2", "1.16.5", "1.12.2"]


def _win():
    return webview.windows[0] if webview.windows else None


def _dialog(kind):
    fd = getattr(webview, "FileDialog", None)
    if fd:
        return {"open": fd.OPEN, "folder": fd.FOLDER}[kind]
    return {"open": webview.OPEN_DIALOG, "folder": webview.FOLDER_DIALOG, "save": webview.SAVE_DIALOG}[kind]


def _total_ram_gb():
    try:
        if sys.platform.startswith("win"):
            import ctypes

            class MEM(ctypes.Structure):
                _fields_ = [("l", ctypes.c_ulong), ("p", ctypes.c_ulong), ("total", ctypes.c_ulonglong),
                            ("a", ctypes.c_ulonglong), ("b", ctypes.c_ulonglong), ("c", ctypes.c_ulonglong),
                            ("d", ctypes.c_ulonglong), ("e", ctypes.c_ulonglong), ("f", ctypes.c_ulonglong)]
            m = MEM()
            m.l = ctypes.sizeof(MEM)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            return max(2, int(m.total / 1024 ** 3))
        if sys.platform == "darwin":
            out = subprocess.check_output(["sysctl", "-n", "hw.memsize"]).decode().strip()
            return max(2, int(int(out) / 1024 ** 3))
        return max(2, int(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1024 ** 3))
    except Exception:  # noqa: BLE001
        return 16


class Api:
    def __init__(self):
        self._store = Store()
        self._ver_cache = {}
        self._mr = Modrinth(self._log)
        self._skins = Skins(self._store, self._log)
        self._game = GameManager(self._store, self._emit, self._log, _win)

    # ----- службові (з підкресленням — у JS не потрапляють) -----
    def _emit(self, name, payload):
        w = _win()
        if w:
            try:
                w.evaluate_js(f"window.__emit && window.__emit({json.dumps(name)}, {json.dumps(payload)})")
            except Exception:  # noqa: BLE001
                pass

    def _log(self, text, level="info"):
        self._emit("log", {"text": str(text), "level": level})

    def _inst(self, iid):
        inst = self._store.instance(iid)
        if not inst:
            raise RuntimeError("Екземпляр не знайдено")
        return inst

    def _dir(self, iid):
        return resolve_dir(self._inst(iid)["gameDir"])

    def _shot_path(self, iid, name):
        inst = self._store.instance(iid)
        if not inst:
            return None
        base = resolve_dir(inst["gameDir"]) / "screenshots"
        p = base / safe_filename(name)
        return p if p.is_file() and inside(base, p) else None

    # ----- вікно -----
    def minimize_app(self):
        w = _win()
        if w:
            w.minimize()

    def close_app(self):
        w = _win()
        if w:
            w.destroy()

    # ----- стан і налаштування -----
    def get_state(self):
        return {
            "settings": self._store.settings(),
            "instances": self._store.instances(),
            "running": self._game.running_ids(),
            "app": {"version": VERSION, "ramTotal": _total_ram_gb(), "platform": sys.platform,
                    "dataDir": str(APP_DIR / "minecraft_data")},
        }

    def set_setting(self, key, value):
        if key not in SETTING_KEYS:
            raise ValueError("Невідоме налаштування")
        self._store.set(key, value)
        return True

    def detect_java(self):
        return shutil.which("java") or ""

    # ----- версії -----
    def get_versions(self, loader="vanilla", snapshots=False):
        key = (loader, bool(snapshots))
        if key in self._ver_cache:
            return self._ver_cache[key]
        try:
            if loader == "vanilla":
                vs = [v["id"] for v in mll.utils.get_version_list()
                      if v["type"] == "release" or (snapshots and v["type"] == "snapshot")]
            else:
                vs = mll.mod_loader.get_mod_loader(loader).get_minecraft_versions(not snapshots)
            self._ver_cache[key] = vs
            return vs
        except Exception as e:  # noqa: BLE001
            self._log(f"[VERSIONS] Немає інтернету, список за замовчуванням: {e}", "warn")
            local = [d.name for d in self._game.installed_dirs()
                     if (d / f"{d.name}.json").exists() and d.name[0].isdigit() and "-" not in d.name]
            return sorted(set(local) | set(FALLBACK_VERSIONS), reverse=True)

    def get_loader_builds(self, version, loader):
        if loader == "vanilla" or not version:
            return ["latest"]
        try:
            builds = mll.mod_loader.get_mod_loader(loader).get_loader_versions(version, True)
            return ["latest"] + builds[:40]
        except Exception as e:  # noqa: BLE001
            self._log(f"[LOADER] Не вдалося отримати версії лоадера: {e}", "warn")
            return ["latest"]

    def check_installed(self, version, loader="vanilla", build="latest"):
        return self._game.is_installed(version, loader, build)

    # ----- екземпляри -----
    def create_instance(self, fields):
        fields = dict(fields or {})
        if not fields.get("version"):
            versions = self.get_versions(fields.get("loader", "vanilla"))
            fields["version"] = versions[0] if versions else FALLBACK_VERSIONS[0]
        fields.setdefault("ram", int(self._store.get("defaultRam", 4)))
        inst = self._store.create_instance(**fields)
        self._store.set("lastInstance", inst["id"])
        return inst

    def update_instance(self, iid, fields):
        inst = self._store.update_instance(iid, **(fields or {}))
        if not inst:
            raise RuntimeError("Екземпляр не знайдено")
        return inst

    def delete_instance(self, iid, delete_files=False):
        if self._game.is_running(iid):
            raise RuntimeError("Спочатку закрийте гру")
        return self._store.delete_instance(iid, bool(delete_files))

    def duplicate_instance(self, iid):
        return self._store.duplicate_instance(iid)

    # ----- гра -----
    def launch_game(self, iid, username, server=""):
        username = (username or "Player").strip() or "Player"
        self._store.update(username=username, lastInstance=iid)
        return self._game.launch(iid, username, server)

    def prepare_game(self, iid):
        return self._game.prepare_only(iid)

    def stop_game(self, iid):
        return self._game.stop(iid)

    # ----- вміст екземпляра -----
    def list_mods(self, iid):
        return files.list_mods(self._dir(iid))

    def toggle_mod(self, iid, filename):
        return files.toggle_mod(self._dir(iid), filename)

    def delete_content(self, iid, kind, filename):
        return files.delete_content(self._dir(iid), kind, filename)

    def list_packs(self, iid, kind):
        if kind not in ("resourcepacks", "shaderpacks"):
            raise ValueError("Невідомий тип")
        return files.list_packs(self._dir(iid), kind)

    def list_worlds(self, iid):
        return files.list_worlds(self._dir(iid))

    def backup_world(self, iid, world):
        return files.backup_world(self._dir(iid), world)

    def list_screenshots(self, iid):
        return files.list_screenshots(self._dir(iid))

    def delete_screenshot(self, iid, name):
        p = self._shot_path(iid, name)
        if not p:
            raise FileNotFoundError(name)
        p.unlink()
        return True

    def read_log(self, iid):
        return files.read_log(self._dir(iid))

    # ----- папки / посилання -----
    def open_folder(self, path):
        target = resolve_dir(path)
        target.mkdir(parents=True, exist_ok=True)
        if sys.platform.startswith("win"):
            os.startfile(str(target))     # noqa: S606
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(target)])
        else:
            subprocess.Popen(["xdg-open", str(target)])
        return True

    def open_instance_folder(self, iid, sub=""):
        base = self._dir(iid)
        target = base / sub if sub else base
        if not inside(base, target):
            raise ValueError("Недопустимий шлях")
        return self.open_folder(str(target))

    def open_url(self, url):
        if not str(url).startswith(("https://", "http://")):
            raise ValueError("Недопустиме посилання")
        webbrowser.open(url)
        return True

    def browse_folder(self):
        w = _win()
        res = w.create_file_dialog(_dialog("folder")) if w else None
        return res[0] if res else ""

    def browse_java(self):
        w = _win()
        res = w.create_file_dialog(_dialog("open")) if w else None
        return res[0] if res else ""

    # ----- Modrinth -----
    def mr_search(self, params):
        return self._mr.search(**params)

    def mr_project(self, project_id):
        return self._mr.project(project_id)

    def mr_versions(self, project_id, version, loader, project_type):
        return self._mr.versions(project_id, version, loader, project_type)

    def mr_install(self, iid, project_id, project_type, version_id=None):
        inst = self._inst(iid)
        names = self._mr.install(project_id, project_type, inst["version"], inst["loader"],
                                 resolve_dir(inst["gameDir"]), version_id)
        self._log(f"[MODRINTH] Готово: {', '.join(names)}", "info")
        return names

    def mr_installed(self, iid, project_type):
        """Які Modrinth-проєкти вже стоять в екземплярі (project_id → імʼя файлу)."""
        try:
            found = self._mr.identify(self._dir(iid), project_type)
        except Exception:  # noqa: BLE001
            return {}
        return {v["project_id"]: fn for fn, v in found.items()}

    def mr_identify(self, iid, project_type="mod"):
        try:
            return self._mr.identify(self._dir(iid), project_type)
        except Exception:  # noqa: BLE001
            return {}

    def mr_check_updates(self, iid):
        inst = self._inst(iid)
        if inst["loader"] == "vanilla":
            return []
        return self._mr.check_updates(resolve_dir(inst["gameDir"]), inst["version"], inst["loader"])

    def mr_update(self, iid, old_file, version_id):
        return self._mr.update_file(self._dir(iid), old_file, version_id)

    def mr_install_modpack(self, project_id, version_id=None, name="", icon_url=""):
        path, _ver = self._mr.download_modpack(project_id, version_id)
        inst = self._game.install_modpack(path, name=name, icon_url=icon_url,
                                          source=f"modrinth:{project_id}")
        self._emit("instances_changed", {})
        return inst

    def import_mrpack(self):
        w = _win()
        res = w.create_file_dialog(_dialog("open"), allow_multiple=False,
                                   file_types=("Modrinth modpack (*.mrpack)",)) if w else None
        if not res:
            return None
        mrpack_dependencies(res[0])         # швидка перевірка формату
        inst = self._game.install_modpack(res[0], source="file")
        self._emit("instances_changed", {})
        return inst

    # ----- Ely.by -----
    def ely_status(self):
        acc, mac = self._store.get("ely"), self._store.get("ms")
        return {"type": self._store.get("accountType", "offline"),
                "ely": {"username": acc["username"], "uuid": acc["uuid"]} if acc else None,
                "ms": {"username": mac["username"], "uuid": mac["uuid"]} if mac else None,
                "msClientId": self._store.get("msClientId", "")}

    # ----- Microsoft (офіційний акаунт) -----
    def ms_login_start(self, client_id):
        client_id = (client_id or "").strip()
        try:
            self._ms_pending = ms.start_device_login(client_id)
        except ms.MsError as e:
            raise ValueError(str(e)) from None
        self._store.set("msClientId", client_id)
        p = self._ms_pending
        return {"user_code": p["user_code"], "url": p["url"], "interval": p["interval"], "expires": p["expires"]}

    def ms_login_poll(self):
        p = getattr(self, "_ms_pending", None)
        if not p:
            raise ValueError("Вхід не розпочато")
        try:
            acc = ms.poll_device_login(self._store.get("msClientId"), p)
        except ms.MsError as e:
            self._ms_pending = None
            raise ValueError(str(e)) from None
        if acc is None:
            return {"state": "pending"}
        self._ms_pending = None
        self._store.update(ms=acc, accountType="microsoft")
        return {"state": "done", "status": self.ely_status()}

    def ms_logout(self):
        self._store.update(ms=None, accountType="offline")
        return self.ely_status()

    def ely_login(self, username, password, totp=""):
        acc = ely.login(username, password, totp)
        self._store.update(ely=acc, accountType="ely")
        return self.ely_status()

    def ely_logout(self):
        acc = self._store.get("ely")
        if acc:
            ely.invalidate(acc)
        self._store.update(ely=None, accountType="offline")
        return self.ely_status()

    def account_set_type(self, kind):
        if kind not in ("offline", "ely", "microsoft"):
            raise ValueError("Невідомий тип акаунта")
        if kind == "ely" and not self._store.get("ely"):
            raise ValueError("Спочатку увійди в Ely.by")
        if kind == "microsoft" and not self._store.get("ms"):
            raise ValueError("Спочатку увійди в Microsoft")
        self._store.set("accountType", kind)
        return self.ely_status()

    # ----- сервери -----
    def servers_ping(self, address):
        return ping_server(address)

    # ----- іконка екземпляра -----
    def instance_set_icon(self, iid, data_uri):
        inst = self._inst(iid)
        if not data_uri:                                    # скинути на емодзі
            new_url = ""
        else:
            head, _, b64 = data_uri.partition(",")
            ext = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}.get(head.split(";")[0].replace("data:", ""))
            if not ext:
                raise ValueError("Потрібне зображення PNG, JPG або WEBP")
            raw = base64.b64decode(b64)
            if len(raw) > 2 * 1024 * 1024:
                raise ValueError("Зображення завелике (максимум 2 МБ)")
            ICONS_DIR.mkdir(parents=True, exist_ok=True)
            fname = f"{iid}_{uuid.uuid4().hex[:6]}.{ext}"
            (ICONS_DIR / fname).write_bytes(raw)
            new_url = f"/icon/{fname}"
        old = inst.get("iconUrl") or ""
        if old.startswith("/icon/"):
            try:
                (ICONS_DIR / safe_filename(old[6:])).unlink()
            except OSError:
                pass
        return self._store.update_instance(iid, iconUrl=new_url)

    # ----- перенесення статистики між установками -----
    def stats_export(self):
        w = _win()
        name = "zain_stats_" + time.strftime("%Y%m%d") + ".json"
        res = w.create_file_dialog(_dialog("save"), save_filename=name,
                                   file_types=("Zain stats (*.json)",)) if w else None
        if not res:
            return None
        path = res if isinstance(res, str) else res[0]
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self._store.export_stats(), f, ensure_ascii=False, indent=2)
        return path

    def stats_import(self):
        w = _win()
        res = w.create_file_dialog(_dialog("open"), allow_multiple=False,
                                   file_types=("Zain stats / settings (*.json)",)) if w else None
        if not res:
            return None
        try:
            with open(res[0], encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            raise ValueError("Не вдалося прочитати файл") from None
        return self._store.import_stats(data)

    # ----- статистика -----
    def stats(self):
        insts = self._store.instances()
        sess = self._store.sessions()
        now = time.time()
        fmt = lambda ts: time.strftime("%Y-%m-%d", time.localtime(ts))  # noqa: E731
        by_day, per = {}, {}
        for s in sess:
            by_day[fmt(s["start"])] = by_day.get(fmt(s["start"]), 0) + s["seconds"]
            p = per.setdefault(s["id"], [0, 0])
            p[0] += 1
            p[1] += s["seconds"]
        days = []
        for i in range(13, -1, -1):
            t = now - i * 86400
            days.append({"date": fmt(t), "label": time.strftime("%d.%m", time.localtime(t)), "seconds": by_day.get(fmt(t), 0)})
        today = datetime.date.today()
        week_start = (today - datetime.timedelta(days=today.weekday())).isoformat()
        rows = sorted(({"id": i["id"], "name": i["name"], "icon": i.get("icon"), "iconUrl": i.get("iconUrl"),
                        "playtime": i.get("playtime", 0), "sessions": per.get(i["id"], [0, 0])[0],
                        "last": i.get("lastPlayed", 0), "loader": i["loader"], "version": i["version"]} for i in insts),
                      key=lambda r: r["playtime"], reverse=True)
        secs = [s["seconds"] for s in sess]
        return {
            "total": sum(i.get("playtime", 0) for i in insts),
            "sessions": len(sess), "longest": max(secs, default=0),
            "average": int(sum(secs) / len(secs)) if secs else 0,
            "today": by_day.get(fmt(now), 0),
            "week": sum(v for d, v in by_day.items() if d >= week_start),
            "days": days, "instances": rows,
        }

    # ----- шпалери -----
    def wallpaper_list(self):
        return self._store.get("wallpapers", [])

    def wallpaper_add(self):
        w = _win()
        res = w.create_file_dialog(
            _dialog("open"), allow_multiple=False,
            file_types=("Зображення та відео (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm)",)) if w else None
        if not res:
            return None
        src = pathlib.Path(res[0])
        ext = src.suffix.lower()
        if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".webm"):
            raise ValueError("Підтримуються PNG, JPG, WEBP, GIF, MP4, WEBM")
        if src.stat().st_size > 500 * 1024 * 1024:
            raise ValueError("Файл завеликий (максимум 500 МБ)")
        WALLPAPERS_DIR.mkdir(parents=True, exist_ok=True)
        wid = "w" + uuid.uuid4().hex[:8]
        fname = f"{wid}{ext}"
        shutil.copyfile(src, WALLPAPERS_DIR / fname)
        entry = {"id": wid, "file": fname, "name": src.stem[:40],
                 "kind": "video" if ext in (".mp4", ".webm") else "image",
                 "animated": ext in (".mp4", ".webm", ".gif"), "color": "", "added": int(time.time())}
        lst = self._store.get("wallpapers", [])
        lst.append(entry)
        self._store.set("wallpapers", lst)
        return entry

    def wallpaper_from_screenshot(self, iid, name):
        p = self._shot_path(iid, name)
        if not p:
            raise FileNotFoundError(name)
        WALLPAPERS_DIR.mkdir(parents=True, exist_ok=True)
        wid = "w" + uuid.uuid4().hex[:8]
        fname = f"{wid}{p.suffix.lower()}"
        shutil.copyfile(p, WALLPAPERS_DIR / fname)
        entry = {"id": wid, "file": fname, "name": p.stem[:40], "kind": "image", "animated": False,
                 "color": "", "added": int(time.time())}
        lst = self._store.get("wallpapers", [])
        lst.append(entry)
        self._store.set("wallpapers", lst)
        return entry

    def wallpaper_set_color(self, wid, color):
        lst = self._store.get("wallpapers", [])
        for e in lst:
            if e["id"] == wid:
                e["color"] = color if isinstance(color, str) and len(color) == 7 and color[0] == "#" else ""
        self._store.set("wallpapers", lst)
        return True

    def wallpaper_delete(self, wid):
        lst = self._store.get("wallpapers", [])
        for e in lst:
            if e["id"] == wid:
                try:
                    (WALLPAPERS_DIR / safe_filename(e["file"])).unlink()
                except OSError:
                    pass
        self._store.set("wallpapers", [e for e in lst if e["id"] != wid])
        if self._store.get("wallpaperId") == wid:
            self._store.set("wallpaperId", None)
        return True

    # ----- скіни -----
    def skins_list(self):
        return self._skins.list()

    def skin_import_file(self):
        w = _win()
        res = w.create_file_dialog(_dialog("open"), allow_multiple=False,
                                   file_types=("PNG Images (*.png)",)) if w else None
        return self._skins.add_from_path(res[0]) if res else None

    def skin_import_data(self, name, data_uri):
        return self._skins.add_data_uri(name, data_uri)

    def skin_import_name(self, nickname, source="mojang"):
        return self._skins.import_nickname(nickname, source)

    def skin_lookup(self, nickname, source="mojang"):
        """Скін гравця для перегляду (без збереження в бібліотеку)."""
        from .common import data_uri_png
        r = self._skins.lookup(nickname, source)
        return {"name": r["name"], "model": r["model"], "data": data_uri_png(r["skin"]),
                "cape": data_uri_png(r["cape"]) if r["cape"] else None}

    def skin_rename(self, sid, name):
        return self._skins.rename(sid, name)

    def skin_delete(self, sid):
        return self._skins.delete(sid)

    def skin_set_model(self, sid, model):
        return self._skins.set_model(sid, model)


def _wrap(fn):
    @functools.wraps(fn)
    def inner(*args, **kwargs):
        try:
            return {"ok": True, "data": fn(*args, **kwargs)}
        except urllib.error.HTTPError as e:
            msg = {404: "Не знайдено на сервері (404)", 429: "Забагато запитів, спробуйте за хвилину"}.get(
                e.code, f"Помилка сервера: HTTP {e.code}")
            return {"ok": False, "error": msg}
        except _NET_ERRORS:
            return {"ok": False, "error": "Немає зв'язку з інтернетом або сервер недоступний"}
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            return {"ok": False, "error": str(e) or e.__class__.__name__}
    return inner


for _name in [n for n in dir(Api) if not n.startswith("_") and callable(getattr(Api, n))]:
    setattr(Api, _name, _wrap(getattr(Api, _name)))
