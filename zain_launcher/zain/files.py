"""Вміст екземпляра: моди, пакети ресурсів/шейдерів, світи, скріншоти, логи."""
import json
import os
import pathlib
import re
import shutil
import time
import zipfile

from .common import data_uri_png, dir_size, human_size, inside, safe_filename

try:
    import tomllib
except ImportError:         # Python < 3.11
    tomllib = None

_meta_cache = {}            # (шлях, mtime, size) -> метадані
ICON_LIMIT = 80 * 1024
PACK_DIRS = ("mods", "resourcepacks", "shaderpacks")


def _icon(z, name):
    try:
        if name and name in z.namelist() and z.getinfo(name).file_size <= ICON_LIMIT:
            return data_uri_png(z.read(name))
    except Exception:  # noqa: BLE001
        pass
    return None


def _first_str(v):
    if isinstance(v, str):
        return v
    if isinstance(v, dict) and v:
        return v[sorted(v, key=lambda k: int(k) if str(k).isdigit() else 0)[-1]]
    return None


def read_mod_meta(path):
    """Назва/версія/опис/іконка мода з fabric.mod.json, quilt.mod.json, mods.toml, mcmod.info."""
    st = os.stat(path)
    key = (str(path), st.st_mtime_ns, st.st_size)
    if key in _meta_cache:
        return _meta_cache[key]
    meta = {"title": None, "version": None, "description": None, "icon": None, "loader": None}
    try:
        with zipfile.ZipFile(path) as z:
            names = set(z.namelist())
            if "fabric.mod.json" in names:
                j = json.loads(z.read("fabric.mod.json").decode("utf-8-sig"), strict=False)
                meta.update(loader="fabric", title=j.get("name") or j.get("id"),
                            version=j.get("version"), description=j.get("description"),
                            icon=_icon(z, _first_str(j.get("icon"))))
            elif "quilt.mod.json" in names:
                j = json.loads(z.read("quilt.mod.json").decode("utf-8-sig"), strict=False)
                ql = j.get("quilt_loader", {})
                md = ql.get("metadata", {})
                meta.update(loader="quilt", title=md.get("name") or ql.get("id"),
                            version=ql.get("version"), description=md.get("description"),
                            icon=_icon(z, _first_str(md.get("icon"))))
            else:
                toml_name = next((n for n in ("META-INF/neoforge.mods.toml", "META-INF/mods.toml")
                                  if n in names), None)
                if toml_name:
                    text = z.read(toml_name).decode("utf-8-sig", errors="replace")
                    entry = {}
                    if tomllib:
                        try:
                            entry = (tomllib.loads(text).get("mods") or [{}])[0]
                        except Exception:  # noqa: BLE001
                            entry = {}
                    if not entry:
                        for k in ("displayName", "version", "description"):
                            m = re.search(rf'^\s*{k}\s*=\s*"([^"]*)"', text, re.M)
                            if m:
                                entry[k] = m.group(1)
                    meta.update(loader="neoforge" if "neoforge" in toml_name else "forge",
                                title=entry.get("displayName") or entry.get("modId"),
                                version=entry.get("version"),
                                description=(entry.get("description") or "").strip() or None,
                                icon=_icon(z, entry.get("logoFile")))
                    if (meta["version"] or "").startswith("${") and "META-INF/MANIFEST.MF" in names:
                        m = re.search(r"Implementation-Version:\s*(\S+)",
                                      z.read("META-INF/MANIFEST.MF").decode("utf-8", "replace"))
                        meta["version"] = m.group(1) if m else None
                elif "mcmod.info" in names:
                    j = json.loads(z.read("mcmod.info").decode("utf-8-sig"), strict=False)
                    j = j.get("modList", [{}])[0] if isinstance(j, dict) else (j or [{}])[0]
                    meta.update(loader="forge", title=j.get("name"), version=j.get("version"),
                                description=j.get("description"), icon=_icon(z, j.get("logoFile")))
    except Exception:  # noqa: BLE001
        pass
    if meta["description"]:
        meta["description"] = str(meta["description"]).strip()[:200]
    _meta_cache[key] = meta
    return meta


def list_mods(instance_dir):
    mods = pathlib.Path(instance_dir) / "mods"
    out = []
    if mods.exists():
        for p in sorted(mods.iterdir(), key=lambda x: x.name.lower()):
            n = p.name.lower()
            if p.is_file() and (n.endswith(".jar") or n.endswith(".jar.disabled")):
                m = read_mod_meta(p)
                out.append({"file": p.name, "enabled": n.endswith(".jar"), "size": human_size(p.stat().st_size),
                            "title": m["title"] or re.sub(r"\.jar(\.disabled)?$", "", p.name, flags=re.I),
                            "version": m["version"], "description": m["description"],
                            "icon": m["icon"], "loader": m["loader"]})
    return out


def toggle_mod(instance_dir, filename):
    mods = pathlib.Path(instance_dir) / "mods"
    p = mods / safe_filename(filename)
    if not p.is_file() or not inside(mods, p):
        raise FileNotFoundError(filename)
    if p.name.lower().endswith(".disabled"):
        new = p.with_name(p.name[:-len(".disabled")])
    else:
        new = p.with_name(p.name + ".disabled")
    p.rename(new)
    return new.name


def delete_content(instance_dir, kind, filename):
    if kind not in PACK_DIRS:
        raise ValueError("Невідомий тип")
    base = pathlib.Path(instance_dir) / kind
    p = base / safe_filename(filename)
    if not p.exists() or not inside(base, p):
        raise FileNotFoundError(filename)
    shutil.rmtree(p) if p.is_dir() else p.unlink()
    return True


def list_packs(instance_dir, kind):
    base = pathlib.Path(instance_dir) / kind
    out = []
    if base.exists():
        for p in sorted(base.iterdir(), key=lambda x: x.name.lower()):
            icon = None
            if p.is_file() and p.suffix.lower() == ".zip":
                try:
                    with zipfile.ZipFile(p) as z:
                        icon = _icon(z, "pack.png")
                except Exception:  # noqa: BLE001
                    pass
            elif p.is_dir():
                pp = p / "pack.png"
                if pp.exists() and pp.stat().st_size <= ICON_LIMIT:
                    icon = data_uri_png(pp.read_bytes())
            elif p.is_file() and not p.name.lower().endswith((".zip", ".txt")):
                continue
            size = dir_size(p) if p.is_dir() else p.stat().st_size
            out.append({"file": p.name, "size": human_size(size), "icon": icon,
                        "title": re.sub(r"\.zip$", "", p.name, flags=re.I)})
    return out


def list_worlds(instance_dir):
    saves = pathlib.Path(instance_dir) / "saves"
    out = []
    if saves.exists():
        for p in saves.iterdir():
            if p.is_dir() and (p / "level.dat").exists():
                icon = None
                ip = p / "icon.png"
                if ip.exists() and ip.stat().st_size <= ICON_LIMIT:
                    icon = data_uri_png(ip.read_bytes())
                out.append({"name": p.name, "size": human_size(dir_size(p)), "icon": icon,
                            "modified": int((p / "level.dat").stat().st_mtime)})
    out.sort(key=lambda w: w["modified"], reverse=True)
    return out


def backup_world(instance_dir, world):
    saves = pathlib.Path(instance_dir) / "saves"
    src = saves / safe_filename(world)
    if not src.is_dir() or not inside(saves, src):
        raise FileNotFoundError(world)
    dest_dir = pathlib.Path(instance_dir) / "backups"
    dest_dir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    dest = dest_dir / f"{src.name}_{stamp}.zip"
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for root, _d, files in os.walk(src):
            for f in files:
                full = pathlib.Path(root) / f
                if f == "session.lock":
                    continue
                z.write(full, pathlib.Path(src.name) / full.relative_to(src))
    return dest.name


def prune_backups(instance_dir, world, keep):
    """Лишає тільки `keep` найновіших копій цього світу."""
    d = pathlib.Path(instance_dir) / "backups"
    if not d.exists():
        return 0
    rx = re.compile(rf"^{re.escape(world)}_\d{{8}}_\d{{6}}\.zip$")
    mine = sorted((p for p in d.iterdir() if rx.match(p.name)), key=lambda p: p.stat().st_mtime, reverse=True)
    for p in mine[max(1, keep):]:
        try:
            p.unlink()
        except OSError:
            pass
    return max(0, len(mine) - max(1, keep))


def list_screenshots(instance_dir, limit=150):
    base = pathlib.Path(instance_dir) / "screenshots"
    out = []
    if base.exists():
        files = [p for p in base.iterdir() if p.is_file() and p.suffix.lower() in (".png", ".jpg", ".jpeg")]
        files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        for p in files[:limit]:
            out.append({"name": p.name, "modified": int(p.stat().st_mtime), "size": human_size(p.stat().st_size)})
    return out


def read_log(instance_dir, lines=500):
    base = pathlib.Path(instance_dir)
    for rel in ("zain_game.log", "logs/latest.log"):
        p = base / rel
        if p.exists():
            with open(p, encoding="utf-8", errors="replace") as f:
                return "".join(f.readlines()[-lines:])
    return ""
