"""Збереження налаштувань і екземплярів (settings.json) + міграція зі старого формату."""
import json
import os
import shutil
import threading
import time
import uuid

from .common import DATA_DIR, INSTANCES_DIR, SETTINGS_FILE, now, resolve_dir, slugify

DEFAULT_SETTINGS = {
    "theme": "emerald",
    "username": "Player",
    "afterLaunch": "minimize",      # keep | minimize | close
    "defaultRam": 4,
    "javaPath": "",
    "jvmArgs": "",
    "lastInstance": None,
    "selectedSkin": None,
    "skinAnimation": "walk",
    "skinMode": "look",             # look (за курсором) | idle | walk | run | fly | crouch
    "wallpapers": [],
    "sessions": [],                 # журнал сесій: {id, start, seconds}
    "accountType": "offline",       # offline | ely | microsoft
    "msClientId": "",               # Application (client) ID власного Azure-застосунку
    "ms": None,                     # {username, uuid, mcToken, mcExpires, refreshToken}
    "ely": None,                    # {username, uuid, accessToken, clientToken}
    "autoBackup": True,
    "backupKeep": 5,
    "wallpaperId": None,
    "wallpaperDim": 55,
    "wallpaperBlur": 0,
    "skins": [],
    "instances": [],
}

DEFAULT_INSTANCE = {
    "name": "Новий екземпляр",
    "version": "",
    "loader": "vanilla",            # vanilla | fabric | quilt | forge | neoforge
    "loaderBuild": "latest",
    "gameDir": "",
    "manualDir": False,
    "ram": 4,
    "jvmArgs": "",
    "javaPath": "",
    "width": 0,
    "height": 0,
    "fullscreen": False,
    "server": "",                   # host[:port] — автоматичний вхід на сервер
    "icon": "🧊",
    "servers": [],                  # [{name, address}]
    "iconUrl": "",                  # іконка зі збірки Modrinth
    "notes": "",
    "source": "",                   # наприклад "modrinth:<project_id>" для збірок
    "created": 0,
    "lastPlayed": 0,
    "playtime": 0,                  # секунд
}

INSTANCE_FIELDS = set(DEFAULT_INSTANCE)


class Store:
    def __init__(self):
        self._lock = threading.RLock()
        self._data = self._load()
        self._migrate()

    # ----- файл -----
    def _load(self):
        try:
            with open(SETTINGS_FILE, encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                return data
        except Exception:  # noqa: BLE001
            pass
        return {}

    def _write(self):
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        tmp = SETTINGS_FILE.with_suffix(".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self._data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, SETTINGS_FILE)

    # ----- міграція зі старого формату (profiles/last/closeOnLaunch) -----
    def _migrate(self):
        with self._lock:
            d = self._data
            if "instances" not in d:
                old = d.get("profiles") or []
                d["instances"] = []
                for p in old:
                    inst = dict(DEFAULT_INSTANCE)
                    inst.update({
                        "id": p.get("id") or self._new_id(),
                        "name": p.get("name") or "Основний",
                        "version": p.get("version") or "",
                        "loader": p.get("loader") or "vanilla",
                        "loaderBuild": p.get("build") or "latest",
                        "gameDir": p.get("gameDir") or "",
                        "manualDir": bool(p.get("manualDir")),
                        "ram": int(p.get("ram") or 4),
                        "created": now(),
                    })
                    d["instances"].append(inst)
                if d.get("last"):
                    d["lastInstance"] = d["last"]
            if "afterLaunch" not in d:
                if "closeOnLaunch" in d:
                    d["afterLaunch"] = "close" if d["closeOnLaunch"] else "keep"
                else:
                    d["afterLaunch"] = "minimize"
            for k, v in DEFAULT_SETTINGS.items():
                d.setdefault(k, v if not isinstance(v, (list, dict)) else type(v)())
            self._write()

    @staticmethod
    def _new_id():
        return "i" + uuid.uuid4().hex[:8]

    # ----- налаштування -----
    def get(self, key, default=None):
        with self._lock:
            return self._data.get(key, default)

    def set(self, key, value):
        with self._lock:
            self._data[key] = value
            self._write()

    def update(self, **kv):
        with self._lock:
            self._data.update(kv)
            self._write()

    def settings(self):
        with self._lock:
            return {k: v for k, v in self._data.items() if k not in ("instances", "skins", "profiles", "sessions", "ely", "ms")}

    # ----- екземпляри -----
    def instances(self):
        with self._lock:
            return [dict(i) for i in self._data["instances"]]

    def instance(self, iid):
        with self._lock:
            for i in self._data["instances"]:
                if i["id"] == iid:
                    return dict(i)
        return None

    def _unique_dir(self, name):
        base = slugify(name, "instance")
        taken = {i.get("gameDir") for i in self._data["instances"]}
        n, cand = 1, f"minecraft_data/instances/{base}"
        while cand in taken or resolve_dir(cand).exists():
            n += 1
            cand = f"minecraft_data/instances/{base}_{n}"
        return cand

    def create_instance(self, **fields):
        with self._lock:
            inst = dict(DEFAULT_INSTANCE)
            inst.update({k: v for k, v in fields.items() if k in INSTANCE_FIELDS})
            inst["id"] = self._new_id()
            inst["created"] = now()
            if not inst["gameDir"]:
                inst["gameDir"] = self._unique_dir(inst["name"])
                inst["manualDir"] = False
            else:
                inst["manualDir"] = True
            self._data["instances"].append(inst)
            if not self._data.get("lastInstance"):
                self._data["lastInstance"] = inst["id"]
            self._write()
            return dict(inst)

    def update_instance(self, iid, **fields):
        with self._lock:
            for i in self._data["instances"]:
                if i["id"] == iid:
                    for k, v in fields.items():
                        if k in INSTANCE_FIELDS:
                            i[k] = v
                    self._write()
                    return dict(i)
        return None

    def add_playtime(self, iid, seconds):
        with self._lock:
            for i in self._data["instances"]:
                if i["id"] == iid:
                    i["playtime"] = int(i.get("playtime", 0)) + max(0, int(seconds))
                    self._write()
                    return

    def delete_instance(self, iid, delete_files=False):
        with self._lock:
            inst = self.instance(iid)
            if not inst:
                return False
            self._data["instances"] = [i for i in self._data["instances"] if i["id"] != iid]
            if self._data.get("lastInstance") == iid:
                self._data["lastInstance"] = (self._data["instances"][0]["id"]
                                              if self._data["instances"] else None)
            self._write()
        if delete_files:
            target = resolve_dir(inst["gameDir"])
            # видаляємо лише папки, що лежать у minecraft_data/instances
            try:
                target.resolve().relative_to(INSTANCES_DIR.resolve())
                shutil.rmtree(target, ignore_errors=True)
            except ValueError:
                pass
        return True

    def duplicate_instance(self, iid, copy_files=True):
        src = self.instance(iid)
        if not src:
            return None
        fields = {k: v for k, v in src.items() if k in INSTANCE_FIELDS}
        fields.update(name=f"{src['name']} (копія)", gameDir="", lastPlayed=0, playtime=0)
        new = self.create_instance(**fields)
        if copy_files:
            s, d = resolve_dir(src["gameDir"]), resolve_dir(new["gameDir"])
            if s.exists():
                shutil.copytree(s, d, dirs_exist_ok=True)
        return new

    # ----- сесії (власна статистика) -----
    def add_session(self, iid, start, seconds):
        with self._lock:
            sess = self._data.setdefault("sessions", [])
            sess.append({"id": iid, "start": int(start), "seconds": int(seconds)})
            self._data["sessions"] = sess[-3000:]
            self._write()
            self._session_log(iid, start, seconds)

    def _session_log(self, iid, start, seconds):
        """Окремий текстовий журнал — переживе навіть пошкоджений settings.json."""
        inst = self.instance(iid) or {}
        try:
            line = {"time": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(start)), "start": int(start),
                    "seconds": int(seconds), "id": iid, "name": inst.get("name", ""),
                    "version": inst.get("version", ""), "loader": inst.get("loader", "")}
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            with open(DATA_DIR / "sessions.log", "a", encoding="utf-8") as f:
                f.write(json.dumps(line, ensure_ascii=False) + "\n")
        except OSError:
            pass

    def export_stats(self):
        with self._lock:
            return {"format": "zain-stats", "version": 1, "exported": now(),
                    "instances": [{k: i.get(k) for k in ("id", "name", "version", "loader", "playtime", "lastPlayed")}
                                  for i in self._data["instances"]],
                    "sessions": [dict(s) for s in self._data.get("sessions", [])]}

    def import_stats(self, data):
        """Зливає статистику з експорту або з settings.json іншого Zain Launcher.
        Екземпляри шукаються за id, а якщо id інший — за назвою + версією + завантажувачем."""
        if not isinstance(data, dict) or not isinstance(data.get("instances"), list):
            raise ValueError("Це не файл статистики Zain Launcher")
        with self._lock:
            cur = self._data["instances"]
            by_id = {i["id"]: i for i in cur}
            by_key = {((i.get("name") or "").strip().lower(), i.get("version"), i.get("loader")): i for i in cur}
            idmap = {}
            for o in data["instances"]:
                if not isinstance(o, dict):
                    continue
                t = by_id.get(o.get("id")) or by_key.get(((o.get("name") or "").strip().lower(), o.get("version"), o.get("loader")))
                if not t:
                    continue
                idmap[o.get("id")] = t["id"]
                t["playtime"] = max(int(t.get("playtime") or 0), int(o.get("playtime") or 0))
                t["lastPlayed"] = max(int(t.get("lastPlayed") or 0), int(o.get("lastPlayed") or 0))
            sess = self._data.setdefault("sessions", [])
            have = {(s["id"], s["start"]) for s in sess}
            added = skipped = 0
            for s in data.get("sessions") or []:
                try:
                    iid = idmap.get(s["id"]) or (s["id"] if s["id"] in by_id else None)
                    start, secs = int(s["start"]), int(s["seconds"])
                except (KeyError, TypeError, ValueError):
                    continue
                if not iid:
                    skipped += 1
                    continue
                if (iid, start) in have:
                    continue
                sess.append({"id": iid, "start": start, "seconds": secs})
                have.add((iid, start))
                added += 1
            sess.sort(key=lambda s: s["start"])
            self._data["sessions"] = sess[-3000:]
            self._write()
            return {"instances": len(idmap), "sessions": added, "skipped": skipped}

    def sessions(self):
        with self._lock:
            return [dict(s) for s in self._data.get("sessions", [])]

    # ----- скіни -----
    def skins(self):
        with self._lock:
            return [dict(s) for s in self._data["skins"]]

    def save_skins(self, skins):
        with self._lock:
            self._data["skins"] = skins
            self._write()
