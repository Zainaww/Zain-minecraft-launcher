# Zain Launcher

Кастомний лаунчер Minecraft: Java Edition: Python + pywebview, інтерфейс на HTML/CSS/JS. Без реклами й телеметрії. Повний опис — англійською в [README.md](README.md).

Запуск:  pip install -r requirements.txt  →  python launcher.py
Старі налаштування (minecraft_data/settings.json) підхоплюються автоматично: конфігурації стають екземплярами.
Збірка exe:  pyinstaller --noconsole --add-data "gui;gui" launcher.py   (на Linux/macOS замість ";" — ":")
Якщо вікно не перетягується: у minecraft_data/settings.json додай  "easyDrag": true

## Офіційний акаунт Microsoft
Акаунт → вкладка Microsoft. Потрібен безкоштовний Azure-застосунок (інструкція в самому вікні) та схвалення Mojang для Minecraft API (https://aka.ms/AppRegInfo). Вхід — через код на microsoft.com/link; пароль лаунчер не бачить, зберігає лише токени в minecraft_data/settings.json.

## Перенесення статистики
Найпростіше: поклади нову версію в ту саму папку (або скопіюй `minecraft_data`) — усе збережеться. Інакше: Статистика → «Експорт» у старому лаунчері й «Імпорт» у новому (підходить і сам `settings.json`). Сесії також дописуються в `minecraft_data/sessions.log`.
