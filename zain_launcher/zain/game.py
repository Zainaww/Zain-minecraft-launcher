"""Встановлення версій/лоадерів, запуск гри, збірки Modrinth (.mrpack)."""
import json
import os
import pathlib
import shlex
import subprocess
import sys
import threading
import time
import traceback
import zipfile

import minecraft_launcher_lib as mll

from . import ely, files, ms
from .common import (SHARED_DIR, VERSION, offline_uuid, purge_empty_files, resolve_dir)

LOADERS = ("vanilla", "fabric", "quilt", "forge", "neoforge")


def with_retry(func, *args, tries=6, **kwargs):
    """Повторює при битих контрольних сумах (обірване завантаження)."""
    last = None
    for _ in range(tries):
        try:
            return func(*args, **kwargs)
        except mll.exceptions.InvalidChecksum as e:
            last = e
            for sub in ("assets", "libraries", "versions"):
                purge_empty_files(SHARED_DIR / sub)
            time.sleep(2)
    raise last


def split_args(s):
    s = (s or "").strip()
    if not s:
        return []
    try:
        return shlex.split(s, posix=(os.name != "nt"))
    except ValueError:
        return s.split()


def mrpack_dependencies(path):
    """(minecraft, loader, loader_version, name) з modrinth.index.json."""
    with zipfile.ZipFile(path) as z:
        idx = json.loads(z.read("modrinth.index.json").decode("utf-8"))
    deps = idx.get("dependencies", {})
    loader, build = "vanilla", "latest"
    for key, name in (("fabric-loader", "fabric"), ("quilt-loader", "quilt"),
                      ("neoforge", "neoforge"), ("forge", "forge")):
        if key in deps:
            loader, build = name, deps[key]
            break
    if "minecraft" not in deps:
        raise RuntimeError("У збірці не вказана версія Minecraft")
    return deps["minecraft"], loader, build, idx.get("name") or "Збірка"


class GameManager:
    def __init__(self, store, emit, log, get_window):
        self._store = store
        self._emit = emit
        self._log = log
        self._window = get_window
        self._procs = {}
        self._busy = set()
        self._lock = threading.Lock()

    # ----- прогрес -----
    def _callback(self):
        st = {"status": "", "val": 0, "max": 0, "t": 0.0}

        def push(force=False):
            t = time.time()
            if force or t - st["t"] > 0.12:
                st["t"] = t
                self._emit("progress", {"status": st["status"], "value": st["val"], "max": st["max"]})

        def set_status(text):
            st["status"] = str(text)[:90]
            push(True)

        def set_progress(v):
            st["val"] = v
            push()

        def set_max(v):
            st["max"] = v
            st["val"] = 0
            push(True)

        return {"setStatus": set_status, "setProgress": set_progress, "setMax": set_max}

    # ----- версії -----
    def installed_dirs(self):
        vdir = SHARED_DIR / "versions"
        return [d for d in vdir.iterdir() if d.is_dir()] if vdir.exists() else []

    def find_installed(self, loader, version, build="latest"):
        """Шукає вже встановлений профіль лоадера (працює без інтернету)."""
        keyword = {"fabric": "fabric", "quilt": "quilt", "forge": "forge", "neoforge": "neoforge"}[loader]
        found = []
        for d in self.installed_dirs():
            j = d / f"{d.name}.json"
            if keyword in d.name.lower() and j.exists():
                try:
                    data = json.loads(j.read_text(encoding="utf-8"))
                except Exception:  # noqa: BLE001
                    continue
                if data.get("inheritsFrom") == version or d.name.endswith(f"-{version}") \
                        or d.name.startswith(f"{version}-"):
                    found.append((j.stat().st_mtime, d.name))
        if build not in ("latest", "", None):
            exact = [n for _t, n in found if build in n]
            if exact:
                return exact[0]
        return sorted(found, reverse=True)[0][1] if found else None

    def is_installed(self, version, loader="vanilla", build="latest"):
        if not version:
            return False
        if not (SHARED_DIR / "versions" / version / f"{version}.json").exists():
            return False
        return loader == "vanilla" or bool(self.find_installed(loader, version, build))

    def _bundled_java(self, version):
        try:
            with open(SHARED_DIR / "versions" / version / f"{version}.json", encoding="utf-8") as f:
                comp = json.load(f).get("javaVersion", {}).get("component")
            if comp:
                return mll.runtime.get_executable_path(comp, str(SHARED_DIR))
        except Exception as e:  # noqa: BLE001
            self._log(f"[JAVA] Не знайшов вбудовану Java: {e}", "warn")
        return None

    def ensure_installed(self, version, loader, build, cb, java_override=""):
        """Ставить ванільну версію та лоадер. Повертає id версії для запуску."""
        shared = str(SHARED_DIR)
        vjson = SHARED_DIR / "versions" / version / f"{version}.json"
        try:
            with_retry(mll.install.install_minecraft_version, version, shared, callback=cb)
        except Exception as e:  # noqa: BLE001
            if vjson.exists() and not isinstance(e, mll.exceptions.InvalidChecksum):
                self._log(f"[NET] Немає зв'язку з сервером, використовую вже завантажене ({e})", "warn")
            else:
                raise
        if loader == "vanilla":
            return version

        ml = mll.mod_loader.get_mod_loader(loader)
        try:
            if not build or build == "latest":
                build = ml.get_latest_loader_version(version)
            installed = ml.get_installed_version(version, build)
        except Exception as e:  # noqa: BLE001
            local = self.find_installed(loader, version, build)
            if local:
                self._log(f"[NET] Не вдалося запитати версії {loader}, беру встановлену: {local}", "warn")
                return local
            raise RuntimeError(f"Не вдалося отримати версії {loader} для {version}: {e}") from e

        if (SHARED_DIR / "versions" / installed / f"{installed}.json").exists():
            return installed
        if not ml.is_minecraft_version_supported(version):
            raise RuntimeError(f"{loader.capitalize()} не підтримує Minecraft {version}")
        java = java_override or self._bundled_java(version)
        self._log(f"[{loader.upper()}] Встановлення {build} (Java: {java or 'з системи (PATH)'})...", "info")
        with_retry(ml.install, version, shared, loader_version=build, callback=cb, java=java)
        return installed

    # ----- запуск -----
    def is_running(self, iid):
        p = self._procs.get(iid)
        return bool(p and p.poll() is None)

    def running_ids(self):
        return [i for i in list(self._procs) if self.is_running(i)]

    def launch(self, iid, username, server=""):
        inst = self._store.instance(iid)
        if not inst:
            raise RuntimeError("Екземпляр не знайдено")
        if not inst["version"]:
            raise RuntimeError("Не вибрано версію Minecraft")
        if isinstance(server, str) and server:
            inst["server"] = str(server).strip()           # разове перевизначення (кнопка «Грати» біля сервера)
        with self._lock:
            if iid in self._busy or self.is_running(iid):
                raise RuntimeError("Цей екземпляр уже запускається або працює")
            self._busy.add(iid)
        threading.Thread(target=self._run, args=(inst, username), daemon=True).start()
        return True

    def _state(self, iid, state, **extra):
        self._emit("game_state", {"id": iid, "state": state, **extra})

    def _run(self, inst, username):
        iid = inst["id"]
        username = (username or "Player").strip() or "Player"
        settings = self._store.settings()
        try:
            game_dir = resolve_dir(inst["gameDir"])
            game_dir.mkdir(parents=True, exist_ok=True)
            SHARED_DIR.mkdir(parents=True, exist_ok=True)
            self._state(iid, "installing")
            self._log(f"[LAUNCH] Minecraft {inst['version']} ({inst['loader']}) — {inst['name']}", "info")
            self._log(f"[PATH] Екземпляр: {game_dir}", "info")

            cb = self._callback()
            java_override = inst.get("javaPath") or settings.get("javaPath") or ""
            target = self.ensure_installed(inst["version"], inst["loader"],
                                           inst.get("loaderBuild"), cb, java_override)

            acc = None
            if settings.get("accountType") == "ely":
                acc = self._store.get("ely")
                if not acc:
                    raise RuntimeError("Акаунт Ely.by не знайдено — увійди знову або обери офлайн")
                self._log("[ELY] Перевіряю сесію Ely.by…", "info")
                acc, changed = ely.ensure_session(acc)
                if changed:
                    self._store.set("ely", acc)
                username = acc["username"]
                injector = ely.ensure_injector(self._log)

            msacc = None
            if settings.get("accountType") == "microsoft":
                msacc = self._store.get("ms")
                if not msacc:
                    raise RuntimeError("Microsoft-акаунт не знайдено — увійди знову або обери офлайн")
                self._log("[MICROSOFT] Оновлюю сесію Minecraft…", "info")
                try:
                    msacc, changed = ms.ensure_session(msacc, settings.get("msClientId", ""))
                except ms.MsError as e:
                    raise RuntimeError(str(e)) from None
                if changed:
                    self._store.set("ms", msacc)
                username = msacc["username"]

            ram = int(inst.get("ram") or settings.get("defaultRam") or 4)
            extra_jvm = split_args(settings.get("jvmArgs")) + split_args(inst.get("jvmArgs"))
            jvm = list(extra_jvm)
            if not any(a.startswith("-Xmx") for a in extra_jvm):
                jvm.append(f"-Xmx{ram}G")
            if not any(a.startswith("-Xms") for a in extra_jvm):
                jvm.append(f"-Xms{min(ram, 2)}G")

            if acc:
                jvm.insert(0, f"-javaagent:{injector}={ely.INJECTOR_API}")
            options = {
                "username": username,
                "uuid": (ely.dashed(acc["uuid"]) if acc else ely.dashed(msacc["uuid"]) if msacc
                         else offline_uuid(username)),
                "token": acc["accessToken"] if acc else msacc["mcToken"] if msacc else "0",
                "gameDirectory": str(game_dir),
                "jvmArguments": jvm,
                "launcherName": "ZainLauncher",
                "launcherVersion": VERSION,
            }
            if java_override:
                options["executablePath"] = java_override
            if inst.get("width") and inst.get("height") and not inst.get("fullscreen"):
                options["customResolution"] = True
                options["resolutionWidth"] = str(int(inst["width"]))
                options["resolutionHeight"] = str(int(inst["height"]))
            srv = (inst.get("server") or "").strip()
            if srv:
                host, _, port = srv.partition(":")
                options["server"] = host
                if port.isdigit():
                    options["port"] = port

            self._log(f"[LAUNCH] Профіль: {target}", "info")
            command = mll.command.get_minecraft_command(target, str(SHARED_DIR), options)
            if inst.get("fullscreen"):
                command.append("--fullscreen")

            kwargs = {}
            if sys.platform.startswith("win"):
                kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
            else:
                kwargs["start_new_session"] = True
            env = os.environ.copy()
            for k in list(env):
                if k.startswith("_MEI") or k.startswith("_PYI"):
                    env.pop(k)
            if "LD_LIBRARY_PATH_ORIG" in env:
                env["LD_LIBRARY_PATH"] = env["LD_LIBRARY_PATH_ORIG"]

            log_path = game_dir / "zain_game.log"
            with open(log_path, "w", encoding="utf-8", errors="replace") as logf:
                proc = subprocess.Popen(command, cwd=str(game_dir), stdin=subprocess.DEVNULL,
                                        stdout=logf, stderr=subprocess.STDOUT, env=env, **kwargs)
            self._procs[iid] = proc
            started = time.time()
            self._store.update_instance(iid, lastPlayed=int(started))
            self._state(iid, "running", pid=proc.pid)
            self._emit("instances_changed", {})

            after = settings.get("afterLaunch", "minimize")
            if after in ("close", "minimize"):
                # чекаємо, що гра не впала одразу після старту
                for _ in range(24):
                    if proc.poll() is not None:
                        break
                    time.sleep(0.5)
                if proc.poll() is None:
                    win = self._window()
                    if after == "close" and win:
                        self._log("[PROCESS] Гра запущена. Закриваю лаунчер...", "info")
                        time.sleep(1)
                        win.destroy()
                        return
                    if after == "minimize" and win:
                        win.minimize()
                else:
                    self._log("[PROCESS] Гра закрилась одразу після старту, лог нижче:", "error")

            self._tail(proc, log_path)
            code = proc.returncode
            played = int(time.time() - started)
            self._store.add_playtime(iid, played)
            if played >= 10:
                self._store.add_session(iid, started, played)
            self._auto_backup(game_dir, started)
            self._log(f"[PROCESS] Гра закрита (код {code}), сесія: {played // 60} хв.", "info" if code == 0 else "error")
            crash = self._find_crash(game_dir, started) if code not in (0, None) else None
            self._state(iid, "stopped", code=code, crash=crash)
            self._emit("instances_changed", {})
            if code not in (0, None):
                win = self._window()
                if win:
                    try:
                        win.restore()
                    except Exception:  # noqa: BLE001
                        pass
        except Exception as e:  # noqa: BLE001
            self._log(f"[ERROR] Помилка запуску: {e}", "error")
            self._log(traceback.format_exc(), "error")
            self._state(iid, "error", message=str(e))
        finally:
            with self._lock:
                self._busy.discard(iid)

    def _auto_backup(self, game_dir, started):
        """Після закриття гри копіюємо світи, які були змінені за сесію."""
        s = self._store.settings()
        if not s.get("autoBackup", True):
            return
        keep = int(s.get("backupKeep") or 5)
        try:
            for w in files.list_worlds(game_dir):
                if w["modified"] >= int(started) - 5:
                    name = files.backup_world(game_dir, w["name"])
                    files.prune_backups(game_dir, w["name"], keep)
                    self._log(f"[BACKUP] Світ «{w['name']}» збережено: backups/{name}", "info")
        except Exception as e:  # noqa: BLE001
            self._log(f"[BACKUP] Не вдалося: {e}", "warn")

    def _tail(self, proc, log_path):
        """Передає рядки гри в консоль лаунчера пачками."""
        batch, last = [], time.time()
        with open(log_path, encoding="utf-8", errors="replace") as f:
            while True:
                line = f.readline()
                if line:
                    if line.strip():
                        batch.append(line.rstrip())
                elif proc.poll() is not None:
                    break
                else:
                    time.sleep(0.2)
                if batch and (len(batch) >= 40 or time.time() - last > 0.4):
                    self._emit("game_log", {"lines": batch})
                    batch, last = [], time.time()
            batch += [l.rstrip() for l in f if l.strip()]
        if batch:
            self._emit("game_log", {"lines": batch})

    @staticmethod
    def _find_crash(game_dir, since):
        d = pathlib.Path(game_dir) / "crash-reports"
        if d.exists():
            reports = [p for p in d.glob("crash-*.txt") if p.stat().st_mtime >= since - 5]
            if reports:
                return max(reports, key=lambda p: p.stat().st_mtime).name
        return None

    def stop(self, iid):
        p = self._procs.get(iid)
        if not p or p.poll() is not None:
            return False
        p.terminate()

        def killer():
            time.sleep(6)
            if p.poll() is None:
                p.kill()
        threading.Thread(target=killer, daemon=True).start()
        return True

    # ----- збірки -----
    def install_modpack(self, mrpack_path, name="", icon_url="", source=""):
        """Створює екземпляр зі збірки .mrpack і ставить усе потрібне."""
        mc, loader, build, pack_name = mrpack_dependencies(mrpack_path)
        settings = self._store.settings()
        inst = self._store.create_instance(
            name=name or pack_name, version=mc, loader=loader, loaderBuild=build,
            iconUrl=icon_url, icon="📦", source=source,
            ram=max(4, int(settings.get("defaultRam") or 4)))
        iid = inst["id"]
        with self._lock:
            self._busy.add(iid)
        try:
            self._state(iid, "installing")
            cb = self._callback()
            self.ensure_installed(mc, loader, build, cb, settings.get("javaPath") or "")
            game_dir = resolve_dir(inst["gameDir"])
            game_dir.mkdir(parents=True, exist_ok=True)
            self._log("[MODPACK] Завантаження файлів збірки...", "info")
            with_retry(mll.mrpack.install_mrpack, str(mrpack_path), str(SHARED_DIR),
                       modpack_directory=str(game_dir), callback=cb,
                       mrpack_install_options={"skipDependenciesInstall": True})
            self._log(f"[MODPACK] Готово: {inst['name']}", "info")
            self._state(iid, "stopped", code=0)
            return self._store.instance(iid)
        except Exception:
            self._store.delete_instance(iid, delete_files=True)
            self._emit("instances_changed", {})
            raise
        finally:
            with self._lock:
                self._busy.discard(iid)

    def prepare_only(self, iid):
        """Лише завантажити файли гри без запуску."""
        inst = self._store.instance(iid)
        if not inst or not inst["version"]:
            raise RuntimeError("Не вибрано версію")
        with self._lock:
            if iid in self._busy:
                raise RuntimeError("Екземпляр зайнятий")
            self._busy.add(iid)

        def work():
            try:
                self._state(iid, "installing")
                s = self._store.settings()
                self.ensure_installed(inst["version"], inst["loader"], inst.get("loaderBuild"),
                                      self._callback(), inst.get("javaPath") or s.get("javaPath") or "")
                self._log(f"[INSTALL] {inst['name']} готовий до запуску", "info")
                self._state(iid, "stopped", code=0)
            except Exception as e:  # noqa: BLE001
                self._log(f"[ERROR] {e}", "error")
                self._state(iid, "error", message=str(e))
            finally:
                with self._lock:
                    self._busy.discard(iid)
        threading.Thread(target=work, daemon=True).start()
        return True
