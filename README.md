# Zain Launcher

A modern, lightweight, ad-free custom launcher for Minecraft: Java Edition. Python backend, HTML/CSS/JS interface in a native window ([pywebview](https://pywebview.flowrl.com/)). No telemetry — everything stays on your computer.

> 🇺🇦 [Українська версія](README.uk.md)

> **Disclaimer:** Zain Launcher is an unofficial project. It is not affiliated with, endorsed by, or associated with Mojang Studios, Microsoft, or Ely.by. "Minecraft" is a trademark of Mojang Studios.

## Features

- **Instances** — isolated game folders with their own version, loader, RAM, JVM args, resolution and notes; duplicate, rename, set a custom icon (emoji or your own image).
- **Loaders** — Vanilla, Fabric, Quilt, Forge, NeoForge (any game version; the loader build is picked automatically).
- **Modrinth built in** — search and install mods, modpacks, resource packs and shaders with automatic dependency resolution; import `.mrpack` files.
- **Content management** — enable/disable/delete mods with metadata and icons, resource/shader packs, worlds, screenshots, logs.
- **3D skins** — skin library with a live 3D preview (skinview3d): the model follows your cursor, can be rotated, limbs can be pulled off and snap back. Import skins by nickname from Mojang or Ely.by.
- **Accounts** — offline, official **Microsoft** account, and **Ely.by** (via authlib-injector).
- **Servers** — per-instance server list with ping (MOTD, players, latency) and a one-click *Play* that joins the server automatically.
- **Automatic world backups** after you quit the game (keeps the last N copies per world).
- **Statistics** — playtime totals, sessions, per-instance breakdown, last 14 days. Local only; import/export between installs.
- **Customization** — color themes, custom wallpapers (images, GIFs, video) with a matching UI accent color, make a wallpaper from any screenshot.
- UI language: Ukrainian.

## Requirements

- Python 3.10+
- Windows 10/11 (also runs on Linux/macOS with a working pywebview backend). On Windows the *WebView2 Runtime* is required (preinstalled on current Windows).
- Java: the launcher uses the runtime that Minecraft ships for each game version (installed automatically via minecraft-launcher-lib), or a Java path you set in the settings.

## Run from source

```bash
git clone https://github.com/<your-username>/zain-launcher.git
cd zain-launcher
pip install -r requirements.txt
python launcher.py
```

All data (instances, settings, skins, wallpapers, backups) is stored in a `minecraft_data/` folder next to the launcher. To move to a new version, keep that folder.

## Build a standalone `.exe` (Windows)

```bash
pip install pyinstaller
pyinstaller --noconfirm --onefile --noconsole --name "Zain Launcher" --add-data "gui;gui" launcher.py
```

The result is `dist/Zain Launcher.exe`. On Linux/macOS use `--add-data "gui:gui"`. If your antivirus complains about `--onefile`, build with `--onedir` instead.

## Microsoft account (official Minecraft login)

Microsoft requires every app that signs in with a Microsoft account to have its own registration.

1. Create a free app registration in the [Azure portal](https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) (**Personal Microsoft accounts only**), and enable **Authentication → Allow public client flows**.
2. Copy its *Application (client) ID*.
3. Ask Mojang to approve the app for the Minecraft API: <https://aka.ms/AppRegInfo>. Until it is approved, the Minecraft part of the sign-in may be rejected.
4. In the launcher: click the account card → **Microsoft** → paste the client ID → **Sign in**. You enter a code at microsoft.com/link; the launcher never sees your password and stores only tokens.

You must own Minecraft: Java Edition on that account.

## Ely.by

Account card → **Ely.by** → sign in. The launcher downloads [authlib-injector](https://github.com/yushijinhun/authlib-injector) automatically and starts the game with it, so Ely.by skins and servers work.

## Security notes

- Tokens (Microsoft / Ely.by) are stored in `minecraft_data/settings.json` in plain text. Never share that file.
- `minecraft_data/` is git-ignored — do not commit it.

## Troubleshooting

- **Window can't be dragged** — add `"easyDrag": true` to `minecraft_data/settings.json`.
- **Black screen when toggling fullscreen** — a Minecraft/driver behavior; set the fullscreen resolution to your desktop resolution or use a borderless-fullscreen mod.
- **"Incompatible mods found"** — the game log lists which mod version to replace; update it in the instance's *Mods* tab.

## Credits

- [minecraft-launcher-lib](https://github.com/JakobDev/minecraft-launcher-lib)
- [pywebview](https://github.com/r0x0r/pywebview), [bottle](https://bottlepy.org/)
- [skinview3d](https://github.com/bs-community/skinview3d) (MIT, bundled in `gui/vendor`)
- [Modrinth API](https://docs.modrinth.com/)
