"""Zain Launcher 3.0 — точка входу.

Запуск:  python launcher.py
Залежності:  pip install -U pywebview bottle minecraft-launcher-lib
"""
import mimetypes
import socket
import threading

import bottle
import webview

from zain.api import Api
from zain.common import ICONS_DIR, WALLPAPERS_DIR, find_gui_dir, gui_candidates, safe_filename

mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/html", ".html")
mimetypes.add_type("image/svg+xml", ".svg")

GUI_DIR = find_gui_dir()
app = bottle.Bottle()
api = Api()


@app.route("/")
def index():
    return serve_static("index.html")


@app.route("/shot/<iid>/<name>")
def screenshot(iid, name):
    """Віддає скріншот гри; шлях перевіряється, вийти за межі папки екземпляра неможливо."""
    p = api._shot_path(iid, name)
    if not p:
        bottle.abort(404)
    return bottle.static_file(p.name, root=str(p.parent))


@app.route("/wallpaper/<name>")
def wallpaper(name):
    """Шпалери (зображення/відео); bottle підтримує Range, тож відео можна перемотувати."""
    name = safe_filename(name)
    if not (WALLPAPERS_DIR / name).is_file():
        bottle.abort(404)
    return bottle.static_file(name, root=str(WALLPAPERS_DIR))


@app.route("/icon/<name>")
def icon(name):
    name = safe_filename(name)
    if not (ICONS_DIR / name).is_file():
        bottle.abort(404)
    return bottle.static_file(name, root=str(ICONS_DIR))


@app.route("/<filepath:path>")
def serve_static(filepath):
    target = GUI_DIR / filepath
    if not target.is_file():
        bottle.response.status = 404
        bottle.response.content_type = "text/plain; charset=utf-8"
        tried = "\n".join(str(c / filepath) for c in gui_candidates())
        return f"Файл не знайдено: {filepath}\nGUI_DIR = {GUI_DIR}\nШукали тут:\n{tried}"
    return bottle.static_file(filepath, root=str(GUI_DIR))


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


if __name__ == "__main__":
    port = free_port()
    threading.Thread(
        target=lambda: bottle.run(app, host="127.0.0.1", port=port, quiet=True),
        daemon=True).start()

    webview.create_window(
        title="Zain Launcher",
        url=f"http://127.0.0.1:{port}/index.html",
        js_api=api,
        width=1180,
        height=760,
        min_size=(980, 640),
        resizable=True,
        frameless=True,
        easy_drag=bool(api._store.get('easyDrag', False)),
    )
    webview.start(debug=False)
