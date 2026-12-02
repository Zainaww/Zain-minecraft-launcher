"""Бібліотека скінів + пошук скіна за ніком через офіційне API Mojang."""
import base64
import json
import re
import time
import urllib.error
import uuid

from .common import SKINS_DIR, data_uri_png, http_bytes, http_json, png_size

NAME_RE = re.compile(r"^[A-Za-z0-9_]{1,16}$")
_cache = {}     # нік -> (час, результат)


def _valid_skin_png(data):
    size = png_size(data)
    if not size:
        return False
    w, h = size
    # 64x64 / 64x32 та HD-версії (кратні 64, до 1024)
    return w % 64 == 0 and w <= 1024 and h in (w, w // 2)


class Skins:
    def __init__(self, store, log):
        self._store = store
        self._log = log
        SKINS_DIR.mkdir(parents=True, exist_ok=True)

    # ----- бібліотека -----
    def _read(self, fname):
        if not fname:
            return None
        try:
            return data_uri_png((SKINS_DIR / fname).read_bytes())
        except OSError:
            return None

    def _public(self, e):
        return {"id": e["id"], "name": e["name"], "model": e.get("model", "auto"),
                "source": e.get("source", ""), "data": self._read(e.get("file")),
                "cape": self._read(e.get("capeFile"))}

    def list(self):
        return [self._public(e) for e in self._store.skins()]

    def add_png(self, name, data, model="auto", source="file", cape=None):
        if not _valid_skin_png(data):
            raise ValueError("Це не схоже на скін Minecraft (потрібен PNG 64×64 або 64×32)")
        if len(data) > 1_000_000:
            raise ValueError("Файл завеликий")
        sid = "s" + uuid.uuid4().hex[:8]
        entry = {"id": sid, "name": (name or "Скін")[:32], "file": f"{sid}.png",
                 "model": model if model in ("auto", "default", "slim") else "auto",
                 "source": source, "added": int(time.time())}
        (SKINS_DIR / entry["file"]).write_bytes(data)
        if cape and png_size(cape):
            entry["capeFile"] = f"{sid}_cape.png"
            (SKINS_DIR / entry["capeFile"]).write_bytes(cape)
        skins = self._store.skins()
        skins.append(entry)
        self._store.save_skins(skins)
        return self._public(entry)

    def add_from_path(self, path):
        with open(path, "rb") as f:
            data = f.read(1_000_001)
        import os
        name = os.path.splitext(os.path.basename(path))[0]
        return self.add_png(name, data, source="file")

    def add_data_uri(self, name, data_uri):
        """PNG, прочитаний у браузері (перетягування файлу / вибір файлу)."""
        head, _, b64 = (data_uri or "").partition(",")
        if "image/png" not in head:
            raise ValueError("Потрібен файл PNG")
        base = re.sub(r"\.png$", "", name or "Скін", flags=re.I)
        return self.add_png(base, base64.b64decode(b64), source="file")

    def rename(self, sid, name):
        skins = self._store.skins()
        for e in skins:
            if e["id"] == sid:
                e["name"] = (name or e["name"])[:32]
        self._store.save_skins(skins)
        return True

    def set_model(self, sid, model):
        skins = self._store.skins()
        for e in skins:
            if e["id"] == sid and model in ("auto", "default", "slim"):
                e["model"] = model
        self._store.save_skins(skins)
        return True

    def delete(self, sid):
        skins = self._store.skins()
        keep = []
        for e in skins:
            if e["id"] == sid:
                for k in ("file", "capeFile"):
                    if e.get(k):
                        try:
                            (SKINS_DIR / e[k]).unlink()
                        except OSError:
                            pass
            else:
                keep.append(e)
        self._store.save_skins(keep)
        if self._store.get("selectedSkin") == sid:
            self._store.set("selectedSkin", None)
        return True

    # ----- Mojang -----
    def _lookup_ely(self, name):
        from . import ely
        if not re.match(r"^[A-Za-z0-9_.\- ]{1,32}$", name):
            raise ValueError("Некоректний нік")
        url, model, cape = ely.textures(name)
        skin = http_bytes(url)
        cape_bytes = None
        if cape:
            try:
                cape_bytes = http_bytes(cape)
            except Exception:  # noqa: BLE001
                pass
        return {"name": name, "model": model, "skin": skin, "cape": cape_bytes}

    def lookup(self, nickname, source="mojang"):
        """Скін і плащ гравця за ніком (без збереження)."""
        name = (nickname or "").strip()
        if source == "ely":
            return self._lookup_ely(name)
        if not NAME_RE.match(name):
            raise ValueError("Нік має містити 1–16 символів: латиниця, цифри, _")
        hit = _cache.get(name.lower())
        if hit and time.time() - hit[0] < 600:
            return hit[1]
        try:
            prof = http_json(f"https://api.mojang.com/users/profiles/minecraft/{name}")
        except urllib.error.HTTPError as e:
            if e.code in (204, 404):
                raise ValueError(f"Гравця «{name}» не знайдено") from None
            raise
        if not prof or "id" not in prof:
            raise ValueError(f"Гравця «{name}» не знайдено")
        full = http_json(f"https://sessionserver.mojang.com/session/minecraft/profile/{prof['id']}")
        prop = next((p for p in full.get("properties", []) if p.get("name") == "textures"), None)
        if not prop:
            raise ValueError("У гравця немає власного скіна")
        tex = json.loads(base64.b64decode(prop["value"]).decode("utf-8")).get("textures", {})
        skin = tex.get("SKIN")
        if not skin:
            raise ValueError("У гравця стандартний скін (немає власного)")
        skin_bytes = http_bytes(skin["url"].replace("http://", "https://"))
        model = "slim" if (skin.get("metadata") or {}).get("model") == "slim" else "default"
        cape_bytes = None
        if tex.get("CAPE"):
            try:
                cape_bytes = http_bytes(tex["CAPE"]["url"].replace("http://", "https://"))
            except Exception:  # noqa: BLE001
                cape_bytes = None
        res = {"name": prof.get("name", name), "model": model,
               "skin": skin_bytes, "cape": cape_bytes}
        _cache[name.lower()] = (time.time(), res)
        return res

    def import_nickname(self, nickname, source="mojang"):
        r = self.lookup(nickname, source)
        return self.add_png(r["name"], r["skin"], model=r["model"], source=source, cape=r["cape"])
