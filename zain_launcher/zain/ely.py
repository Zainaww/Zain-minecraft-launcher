"""Ely.by: вхід в акаунт (Yggdrasil API) і authlib-injector для гри."""
import json
import urllib.error
import urllib.request
import uuid

from .common import SHARED_DIR, UA, download_file, http_json

AUTH = "https://authserver.ely.by/auth"
INJECTOR_API = "https://authserver.ely.by/api/authlib-injector"
SKIN_TEXTURES = "https://skinsystem.ely.by/textures/"
INJECTOR_JAR = SHARED_DIR / "authlib-injector.jar"


class ElyError(Exception):
    pass


def dashed(raw):
    try:
        return str(uuid.UUID(raw))
    except ValueError:
        return raw


def _post(endpoint, payload):
    req = urllib.request.Request(f"{AUTH}/{endpoint}", data=json.dumps(payload).encode("utf-8"),
                                 headers={**UA, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            raw = r.read().decode("utf-8")
        return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read().decode("utf-8"))
        except Exception:  # noqa: BLE001
            body = {}
        msg = body.get("errorMessage") or f"HTTP {e.code}"
        if "two factor" in msg.lower():
            raise ElyError("2FA: акаунт захищено двофакторною автентифікацією — введи код із застосунку") from None
        if "invalid credentials" in msg.lower() or e.code in (400, 401):
            raise ElyError("Невірний логін або пароль") from None
        raise ElyError(f"Ely.by: {msg}") from None
    except OSError:
        raise ElyError("Не вдалося з'єднатися з Ely.by") from None


def login(username, password, totp=""):
    username, password, totp = (username or "").strip(), password or "", (totp or "").strip()
    if not username or not password:
        raise ElyError("Введи логін і пароль")
    r = _post("authenticate", {"username": username,
                               "password": f"{password}:{totp}" if totp else password,
                               "clientToken": uuid.uuid4().hex, "requestUser": True})
    prof = r.get("selectedProfile") or {}
    if not prof.get("id"):
        raise ElyError("В акаунті немає профілю гравця")
    return {"username": prof["name"], "uuid": prof["id"], "accessToken": r["accessToken"],
            "clientToken": r["clientToken"]}


def ensure_session(acc):
    """Перевіряє токен, за потреби оновлює. Повертає (акаунт, змінився_чи_ні)."""
    try:
        _post("validate", {"accessToken": acc["accessToken"]})
        return acc, False
    except ElyError:
        pass
    r = _post("refresh", {"accessToken": acc["accessToken"], "clientToken": acc["clientToken"]})
    prof = r.get("selectedProfile") or {}
    new = dict(acc, accessToken=r["accessToken"], clientToken=r.get("clientToken", acc["clientToken"]))
    if prof.get("id"):
        new.update(username=prof["name"], uuid=prof["id"])
    return new, True


def invalidate(acc):
    try:
        _post("invalidate", {"accessToken": acc["accessToken"], "clientToken": acc["clientToken"]})
    except ElyError:
        pass


def ensure_injector(log=lambda *a: None):
    if INJECTOR_JAR.exists() and INJECTOR_JAR.stat().st_size > 10_000:
        return INJECTOR_JAR
    log("[ELY] Завантажую authlib-injector…", "info")
    url = None
    try:
        url = (http_json("https://authlib-injector.yushi.moe/artifact/latest.json") or {}).get("download_url")
    except Exception:  # noqa: BLE001
        pass
    if not url:
        rel = http_json("https://api.github.com/repos/yushijinhun/authlib-injector/releases/latest")
        url = next((a["browser_download_url"] for a in rel.get("assets", []) if a["name"].endswith(".jar")), None)
    if not url:
        raise ElyError("Не вдалося знайти authlib-injector")
    download_file(url, INJECTOR_JAR)
    return INJECTOR_JAR


def textures(nick):
    """(skin_url, model, cape_url) зі skinsystem.ely.by."""
    import urllib.parse
    try:
        d = http_json(SKIN_TEXTURES + urllib.parse.quote(nick))
    except urllib.error.HTTPError as e:
        if e.code in (404, 204):
            raise ValueError(f"На Ely.by немає скіна для «{nick}»") from None
        raise
    if not d or not d.get("SKIN"):
        raise ValueError(f"На Ely.by немає скіна для «{nick}»")
    sk = d["SKIN"]
    model = "slim" if (sk.get("metadata") or {}).get("model") == "slim" else "default"
    return sk["url"], model, (d.get("CAPE") or {}).get("url")
