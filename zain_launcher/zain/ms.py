"""Офіційний акаунт Minecraft: Microsoft → Xbox Live → XSTS → Minecraft Services (device code flow)."""
import json
import time
import urllib.error
import urllib.parse
import urllib.request

from .common import UA

TENANT = "https://login.microsoftonline.com/consumers/oauth2/v2.0"
DEVICE_URL = f"{TENANT}/devicecode"
TOKEN_URL = f"{TENANT}/token"
XBL_URL = "https://user.auth.xboxlive.com/user/authenticate"
XSTS_URL = "https://xsts.auth.xboxlive.com/xsts/authorize"
MC_LOGIN_URL = "https://api.minecraftservices.com/authentication/login_with_xbox"
MC_PROFILE_URL = "https://api.minecraftservices.com/minecraft/profile"
SCOPE = "XboxLive.signin offline_access"
REGISTER_URL = "https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"
APPROVAL_URL = "https://aka.ms/AppRegInfo"

XERR = {
    2148916233: "До цього Microsoft-акаунта не прив'язано Xbox-профіль. Зайди на minecraft.net або xbox.com і створи його.",
    2148916235: "Xbox Live недоступний у твоїй країні.",
    2148916236: "Акаунту потрібне підтвердження віку (Xbox).",
    2148916237: "Акаунту потрібне підтвердження віку (Xbox).",
    2148916238: "Це дитячий акаунт — його треба додати до сімейної групи Microsoft.",
}


class MsError(Exception):
    pass


def _request(url, data=None, headers=None, form=False, method=None):
    hdrs = {**UA, "Accept": "application/json", **(headers or {})}
    body = None
    if data is not None:
        if form:
            body = urllib.parse.urlencode(data).encode()
            hdrs["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            body = json.dumps(data).encode()
            hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            raw = r.read().decode("utf-8")
        return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read().decode("utf-8"))
        except Exception:  # noqa: BLE001
            err = {}
        err["_status"] = e.code
        raise _Http(err) from None
    except OSError:
        raise MsError("Не вдалося з'єднатися з серверами Microsoft") from None


class _Http(Exception):
    def __init__(self, body):
        super().__init__(str(body))
        self.body = body


# ----- крок 1: device code -----
def start_device_login(client_id):
    client_id = (client_id or "").strip()
    if not client_id:
        raise MsError("Спершу вкажи Application (client) ID свого Azure-застосунку")
    try:
        d = _request(DEVICE_URL, {"client_id": client_id, "scope": SCOPE}, form=True)
    except _Http as e:
        raise MsError(e.body.get("error_description", "Microsoft відхилив client ID").split("\r")[0]) from None
    return {"device_code": d["device_code"], "user_code": d["user_code"],
            "url": d.get("verification_uri", "https://www.microsoft.com/link"),
            "interval": int(d.get("interval", 5)), "expires": int(time.time()) + int(d.get("expires_in", 900))}


def poll_device_login(client_id, pending):
    """None — ще чекаємо; інакше повертає готовий акаунт."""
    if time.time() > pending["expires"]:
        raise MsError("Час дії коду минув — почни вхід знову")
    try:
        t = _request(TOKEN_URL, {"grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                                 "client_id": client_id, "device_code": pending["device_code"]}, form=True)
    except _Http as e:
        err = e.body.get("error")
        if err in ("authorization_pending", "slow_down"):
            return None
        if err == "authorization_declined":
            raise MsError("Вхід скасовано в браузері") from None
        if err == "expired_token":
            raise MsError("Час дії коду минув — почни вхід знову") from None
        raise MsError(e.body.get("error_description", "Помилка входу Microsoft").split("\r")[0]) from None
    return _finish(t)


# ----- крок 2: ланцюжок Xbox → Minecraft -----
def _finish(tokens):
    ms_access, refresh = tokens["access_token"], tokens.get("refresh_token", "")
    try:
        xbl = _request(XBL_URL, {"Properties": {"AuthMethod": "RPS", "SiteName": "user.auth.xboxlive.com",
                                                "RpsTicket": f"d={ms_access}"},
                                 "RelyingParty": "http://auth.xboxlive.com", "TokenType": "JWT"})
        uhs = xbl["DisplayClaims"]["xui"][0]["uhs"]
        try:
            xsts = _request(XSTS_URL, {"Properties": {"SandboxId": "RETAIL", "UserTokens": [xbl["Token"]]},
                                       "RelyingParty": "rp://api.minecraft.net/auth", "TokenType": "JWT"})
        except _Http as e:
            code = e.body.get("XErr")
            raise MsError(XERR.get(code, f"Xbox Live відхилив вхід (код {code})")) from None
        mc = _request(MC_LOGIN_URL, {"identityToken": f"XBL3.0 x={uhs};{xsts['Token']}"})
        try:
            prof = _request(MC_PROFILE_URL, headers={"Authorization": f"Bearer {mc['access_token']}"})
        except _Http as e:
            if e.body.get("_status") == 404:
                raise MsError("На цьому акаунті немає Minecraft: Java Edition. Придбай гру або вибери інший акаунт.") from None
            raise
    except _Http as e:
        raise MsError(f"Помилка авторизації Minecraft (HTTP {e.body.get('_status')})") from None
    return {"username": prof["name"], "uuid": prof["id"], "mcToken": mc["access_token"],
            "mcExpires": int(time.time()) + int(mc.get("expires_in", 86400)), "refreshToken": refresh}


# ----- оновлення сесії перед запуском -----
def ensure_session(acc, client_id):
    """(акаунт, змінився_чи_ні)."""
    if acc.get("mcExpires", 0) - time.time() > 300:
        return acc, False
    if not acc.get("refreshToken"):
        raise MsError("Сесію завершено — увійди в Microsoft знову")
    try:
        t = _request(TOKEN_URL, {"grant_type": "refresh_token", "client_id": client_id,
                                 "refresh_token": acc["refreshToken"], "scope": SCOPE}, form=True)
    except _Http:
        raise MsError("Сесію завершено — увійди в Microsoft знову") from None
    new = _finish(t)
    if not new["refreshToken"]:
        new["refreshToken"] = acc["refreshToken"]
    return new, True
