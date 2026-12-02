"""Клієнт Modrinth: пошук, встановлення з залежностями, перевірка оновлень, збірки (.mrpack)."""
import json
import pathlib
import urllib.parse

from .common import (CACHE_DIR, download_file, http_json, human_size,
                     inside, safe_filename, sha1_file)

API = "https://api.modrinth.com/v2"

# куди класти файли кожного типу проєкту (відносно папки екземпляра)
TARGET_DIRS = {"mod": "mods", "resourcepack": "resourcepacks", "shader": "shaderpacks"}


def loader_ids(loader):
    """Які loaders у Modrinth підходять для нашого лоадера."""
    return {
        "fabric": ["fabric"],
        "quilt": ["quilt", "fabric"],
        "forge": ["forge"],
        "neoforge": ["neoforge"],
    }.get(loader, [])


def pick_version(versions):
    """API повертає від нових до старих; беремо перший реліз, інакше будь-який."""
    if not versions:
        return None
    releases = [v for v in versions if v.get("version_type") == "release"]
    return (releases or versions)[0]


def primary_file(version):
    files = version.get("files") or []
    return next((f for f in files if f.get("primary")), files[0] if files else None)


def _trim_hit(h):
    return {
        "project_id": h.get("project_id"),
        "slug": h.get("slug"),
        "title": h.get("title"),
        "description": h.get("description"),
        "icon_url": h.get("icon_url"),
        "author": h.get("author"),
        "downloads": h.get("downloads", 0),
        "follows": h.get("follows", 0),
        "categories": (h.get("display_categories") or h.get("categories") or [])[:4],
        "project_type": h.get("project_type"),
        "date_modified": h.get("date_modified"),
        "latest_version": h.get("latest_version"),
    }


class Modrinth:
    def __init__(self, log):
        self._log = log

    # ----- пошук / інформація -----
    def search(self, query="", project_type="mod", version="", loader="vanilla",
               category="", sort="relevance", offset=0, limit=20):
        if project_type == "mod" and loader == "vanilla":
            raise RuntimeError("Для модів оберіть екземпляр з мод-лоадером (Fabric, Forge…)")
        facets = [[f"project_type:{project_type}"]]
        if version:
            facets.append([f"versions:{version}"])
        if project_type in ("mod", "modpack") and loader != "vanilla":
            facets.append([f"categories:{x}" for x in loader_ids(loader)])
        if category:
            facets.append([f"categories:{category}"])
        params = {
            "query": query or "",
            "facets": json.dumps(facets),
            "index": sort if sort in ("relevance", "downloads", "follows", "newest", "updated") else "relevance",
            "offset": int(offset),
            "limit": max(1, min(int(limit), 50)),
        }
        data = http_json(f"{API}/search?" + urllib.parse.urlencode(params))
        return {
            "hits": [_trim_hit(h) for h in data.get("hits", [])],
            "total": data.get("total_hits", 0),
            "offset": data.get("offset", 0),
        }

    def project(self, project_id):
        p = http_json(f"{API}/project/{urllib.parse.quote(project_id)}")
        return {
            "id": p.get("id"),
            "slug": p.get("slug"),
            "title": p.get("title"),
            "description": p.get("description"),
            "icon_url": p.get("icon_url"),
            "project_type": p.get("project_type"),
            "downloads": p.get("downloads", 0),
            "followers": p.get("followers", 0),
            "categories": p.get("categories", []),
            "loaders": p.get("loaders", []),
            "game_versions": (p.get("game_versions") or [])[-12:],
            "client_side": p.get("client_side"),
            "server_side": p.get("server_side"),
            "license": (p.get("license") or {}).get("name") or (p.get("license") or {}).get("id"),
            "updated": p.get("updated"),
            "gallery": [{"url": g.get("url"), "title": g.get("title") or ""}
                        for g in (p.get("gallery") or [])[:8]],
            "links": {k: v for k, v in {
                "Modrinth": f"https://modrinth.com/{p.get('project_type')}/{p.get('slug')}",
                "Код": p.get("source_url"),
                "Баги": p.get("issues_url"),
                "Вікі": p.get("wiki_url"),
                "Discord": p.get("discord_url"),
            }.items() if v},
        }

    def versions(self, project_id, version="", loader="vanilla", project_type="mod"):
        params = {}
        if version:
            params["game_versions"] = json.dumps([version])
        if project_type == "mod" and loader != "vanilla":
            params["loaders"] = json.dumps(loader_ids(loader))
        url = f"{API}/project/{urllib.parse.quote(project_id)}/version"
        if params:
            url += "?" + urllib.parse.urlencode(params)
        out = []
        for v in http_json(url)[:30]:
            f = primary_file(v) or {}
            out.append({
                "id": v["id"], "name": v.get("name"), "number": v.get("version_number"),
                "type": v.get("version_type"), "game_versions": v.get("game_versions", [])[-6:],
                "loaders": v.get("loaders", []), "published": v.get("date_published"),
                "downloads": v.get("downloads", 0),
                "filename": f.get("filename"), "size": human_size(f.get("size", 0)),
            })
        return out

    # ----- встановлення -----
    def _fetch_versions(self, project_id, version, loader, project_type):
        params = {"game_versions": json.dumps([version])} if version else {}
        if project_type == "mod":
            params["loaders"] = json.dumps(loader_ids(loader))
        url = f"{API}/project/{urllib.parse.quote(project_id)}/version"
        if params:
            url += "?" + urllib.parse.urlencode(params)
        return http_json(url)

    def _download_version(self, v, dest_dir, progress=None):
        f = primary_file(v)
        if not f:
            raise RuntimeError("У версії немає файлів")
        name = safe_filename(f["filename"])
        dest = pathlib.Path(dest_dir) / name
        if dest.exists() and dest.stat().st_size > 0 and \
                sha1_file(dest).lower() == (f.get("hashes", {}).get("sha1") or "").lower():
            self._log(f"[MODRINTH] Вже є: {name}", "info")
            return name
        self._log(f"[MODRINTH] Завантаження: {name}...", "info")
        download_file(f["url"], dest, sha1=f.get("hashes", {}).get("sha1"), progress=progress)
        return name

    def install(self, project_id, project_type, version, loader, instance_dir, version_id=None):
        """Ставить проєкт (+ обов'язкові залежності для модів). Повертає список імен файлів."""
        if project_type not in TARGET_DIRS:
            raise RuntimeError("Цей тип проєктів встановлюється іншим способом")
        if project_type == "mod" and loader == "vanilla":
            raise RuntimeError("Для модів потрібен екземпляр з мод-лоадером")
        target = pathlib.Path(instance_dir) / TARGET_DIRS[project_type]
        target.mkdir(parents=True, exist_ok=True)
        installed, seen = [], set()
        self._install_rec(project_id, project_type, version, loader, target, installed, seen,
                          0, version_id)
        return installed

    def _install_rec(self, project_id, project_type, version, loader, target, installed, seen,
                     depth, version_id=None):
        if project_id in seen or depth > 4:
            return
        seen.add(project_id)
        if version_id:
            v = http_json(f"{API}/version/{version_id}")
        else:
            v = pick_version(self._fetch_versions(project_id, version, loader, project_type))
        if not v:
            if depth == 0:
                raise RuntimeError(f"Немає версії для {version or 'цієї версії гри'}"
                                   + (f" ({loader})" if project_type == 'mod' else ""))
            self._log(f"[MODRINTH] Залежність {project_id} не має версії під {version}", "warn")
            return
        installed.append(self._download_version(v, target))
        if project_type != "mod":
            return
        for dep in v.get("dependencies", []):
            if dep.get("dependency_type") != "required":
                continue
            pid = dep.get("project_id")
            vid = dep.get("version_id") if not pid else None
            if not pid and vid:
                try:
                    pid = http_json(f"{API}/version/{vid}").get("project_id")
                except Exception:  # noqa: BLE001
                    continue
            if pid:
                self._install_rec(pid, "mod", version, loader, target, installed, seen, depth + 1,
                                  dep.get("version_id") if dep.get("project_id") and dep.get("version_id") else None)

    # ----- впізнавання встановлених файлів і оновлення -----
    def _hash_map(self, folder, exts):
        folder = pathlib.Path(folder)
        out = {}
        if folder.exists():
            for p in sorted(folder.iterdir()):
                if p.is_file() and p.name.lower().endswith(exts):
                    try:
                        out[sha1_file(p)] = p.name
                    except OSError:
                        pass
        return out

    def identify(self, instance_dir, project_type="mod"):
        """{ імʼя_файлу: {project_id, version_number, version_id} } для відомих Modrinth файлів."""
        sub = TARGET_DIRS[project_type]
        exts = (".jar", ".jar.disabled") if project_type == "mod" else (".zip", ".zip.disabled")
        hashes = self._hash_map(pathlib.Path(instance_dir) / sub, exts)
        if not hashes:
            return {}
        res = http_json(f"{API}/version_files", {"hashes": list(hashes), "algorithm": "sha1"}) or {}
        return {hashes[h]: {"project_id": v.get("project_id"), "version_number": v.get("version_number"),
                            "version_id": v.get("id")}
                for h, v in res.items() if h in hashes}

    def check_updates(self, instance_dir, version, loader):
        hashes = self._hash_map(pathlib.Path(instance_dir) / "mods", (".jar",))
        if not hashes:
            return []
        body = {"hashes": list(hashes), "algorithm": "sha1",
                "loaders": loader_ids(loader), "game_versions": [version]}
        newest = http_json(f"{API}/version_files/update", body) or {}
        current = http_json(f"{API}/version_files", {"hashes": list(hashes), "algorithm": "sha1"}) or {}
        updates = []
        for h, nv in newest.items():
            f = primary_file(nv) or {}
            new_sha = (f.get("hashes") or {}).get("sha1")
            if h in hashes and new_sha and new_sha.lower() != h.lower():
                updates.append({
                    "file": hashes[h], "project_id": nv.get("project_id"),
                    "current": (current.get(h) or {}).get("version_number", "?"),
                    "new": nv.get("version_number"), "version_id": nv.get("id"),
                    "new_filename": f.get("filename"),
                })
        if updates:
            ids = list({u["project_id"] for u in updates})
            try:
                projs = http_json(f"{API}/projects?ids={urllib.parse.quote(json.dumps(ids))}") or []
                by_id = {p["id"]: p for p in projs}
                for u in updates:
                    p = by_id.get(u["project_id"], {})
                    u["title"] = p.get("title") or u["file"]
                    u["icon_url"] = p.get("icon_url")
            except Exception:  # noqa: BLE001
                for u in updates:
                    u["title"] = u["file"]
        return updates

    def update_file(self, instance_dir, old_file, version_id):
        mods = pathlib.Path(instance_dir) / "mods"
        old = mods / safe_filename(old_file)
        v = http_json(f"{API}/version/{version_id}")
        new_name = self._download_version(v, mods)
        if old.exists() and old.name != new_name and inside(mods, old):
            old.unlink()
        return new_name

    # ----- збірки -----
    def download_modpack(self, project_id, version_id=None):
        """Качає .mrpack у кеш. Повертає (шлях, назва версії)."""
        if version_id:
            v = http_json(f"{API}/version/{version_id}")
        else:
            v = pick_version(http_json(f"{API}/project/{urllib.parse.quote(project_id)}/version"))
        if not v:
            raise RuntimeError("У збірки немає версій")
        f = primary_file(v)
        if not f or not f["filename"].endswith(".mrpack"):
            f = next((x for x in v.get("files", []) if x["filename"].endswith(".mrpack")), None)
        if not f:
            raise RuntimeError("У версії немає .mrpack файлу")
        dest = CACHE_DIR / "modpacks" / safe_filename(f["filename"])
        self._log(f"[MODPACK] Завантаження {f['filename']} ({human_size(f.get('size', 0))})...", "info")
        download_file(f["url"], dest, sha1=(f.get("hashes") or {}).get("sha1"))
        return dest, v.get("version_number") or v.get("name")
