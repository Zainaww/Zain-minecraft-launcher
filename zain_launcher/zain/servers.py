"""Пінг серверів Minecraft (Server List Ping): MOTD, гравці, версія, затримка."""
import json
import re
import socket
import time

_COLOR = re.compile("§.")


def _varint(n):
    out = b""
    while True:
        b = n & 0x7F
        n >>= 7
        out += bytes([b | 0x80 if n else b])
        if not n:
            return out


def _recv_exact(s, n):
    buf = b""
    while len(buf) < n:
        chunk = s.recv(n - len(buf))
        if not chunk:
            raise IOError("З'єднання закрито")
        buf += chunk
    return buf


def _read_varint(s):
    result = 0
    for i in range(5):
        v = _recv_exact(s, 1)[0]
        result |= (v & 0x7F) << (7 * i)
        if not v & 0x80:
            return result
    raise IOError("Некоректна відповідь")


def _packet(payload):
    return _varint(len(payload)) + payload


def parse_address(addr):
    addr = (addr or "").strip()
    if not addr or " " in addr or "/" in addr:
        raise ValueError("Некоректна адреса сервера")
    host, _, port = addr.rpartition(":") if addr.count(":") == 1 else (addr, "", "")
    if not host:
        host, port = addr, ""
    if port and (not port.isdigit() or not 0 < int(port) < 65536):
        raise ValueError("Некоректний порт")
    return host, int(port) if port else 25565


def _motd(desc):
    if isinstance(desc, str):
        return desc
    if isinstance(desc, dict):
        text = desc.get("text", "") + "".join(_motd(e) for e in desc.get("extra", []))
        return text
    if isinstance(desc, list):
        return "".join(_motd(e) for e in desc)
    return ""


def ping_server(address, timeout=4):
    host, port = parse_address(address)
    try:
        with socket.create_connection((host, port), timeout) as s:
            s.settimeout(timeout)
            hs = b"\x00" + _varint(767) + _varint(len(host)) + host.encode("utf-8") + port.to_bytes(2, "big") + _varint(1)
            s.sendall(_packet(hs) + _packet(b"\x00"))
            _read_varint(s)                                  # довжина пакета
            if _read_varint(s) != 0:
                raise IOError("Несподівана відповідь")
            n = _read_varint(s)
            data = json.loads(_recv_exact(s, n).decode("utf-8", "replace"))
            t0 = time.time()
            s.sendall(_packet(b"\x01" + b"\x00" * 8))
            try:
                _read_varint(s); _recv_exact(s, 9)
                latency = int((time.time() - t0) * 1000)
            except Exception:  # noqa: BLE001
                latency = None
    except (OSError, ValueError) as e:
        if isinstance(e, ValueError) and "Некоректн" in str(e):
            raise
        return {"online": False, "error": "Недоступний"}
    pl = data.get("players") or {}
    icon = data.get("favicon") if isinstance(data.get("favicon"), str) and len(data.get("favicon", "")) < 40000 else None
    return {"online": True, "motd": _COLOR.sub("", _motd(data.get("description"))).strip()[:160],
            "players": pl.get("online", 0), "max": pl.get("max", 0),
            "version": _COLOR.sub("", (data.get("version") or {}).get("name", "")), "latency": latency, "icon": icon}
