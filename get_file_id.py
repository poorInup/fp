#!/usr/bin/env python3
"""
Получение file_id присланного боту файла.

Как пользоваться:
  1. Останови основной бэкенд (npm start) — Telegram разрешает long-polling
     только одному потребителю, иначе будет конфликт getUpdates.
  2. Запусти:  python scripts/get_file_id.py
  3. Отправь боту в личку видео / документ / фото / гиф / аудио.
  4. Скрипт напечатает file_id (и file_unique_id) — скопируй нужный.
  5. Заверши скрипт: Ctrl+C.

Зависимостей нет — только стандартная библиотека Python 3.
BOT_TOKEN читается из .env (ключ BOT_TOKEN=...).
"""

import json
import os
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT, ".env")


def read_bot_token():
    token = os.environ.get("BOT_TOKEN")
    if token:
        return token.strip()
    if not os.path.exists(ENV_PATH):
        sys.exit(f"Не найден .env: {ENV_PATH} (и нет переменной окружения BOT_TOKEN)")
    with open(ENV_PATH, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            if key.strip() == "BOT_TOKEN":
                return value.strip().strip('"').strip("'")
    sys.exit("BOT_TOKEN не найден в .env")


def api_call(token, method, params=None):
    url = f"https://api.telegram.org/bot{token}/{method}"
    data = None
    if params:
        data = urllib.parse.urlencode(params).encode("utf-8")
    req = urllib.request.Request(url, data=data)
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode("utf-8"))


def describe_file(message):
    """Возвращает список (тип, file_id, file_unique_id, доп.инфо) из сообщения."""
    found = []

    def add(kind, obj, extra=""):
        if isinstance(obj, dict) and obj.get("file_id"):
            found.append((kind, obj["file_id"], obj.get("file_unique_id", ""), extra))

    add("video", message.get("video"))
    add("animation (gif)", message.get("animation"))
    add("document", message.get("document"),
        (message.get("document") or {}).get("mime_type", ""))
    add("audio", message.get("audio"))
    add("voice", message.get("voice"))
    add("video_note", message.get("video_note"))
    add("sticker", message.get("sticker"))

    # У фото несколько размеров — берём самый крупный (последний в массиве).
    photos = message.get("photo")
    if isinstance(photos, list) and photos:
        biggest = photos[-1]
        add("photo (макс. размер)", biggest,
            f"{biggest.get('width')}x{biggest.get('height')}")

    return found


def main():
    token = read_bot_token()

    # Проверим бота и очистим накопившиеся апдейты, чтобы ловить только новые.
    me = api_call(token, "getMe")
    if not me.get("ok"):
        sys.exit(f"Ошибка getMe: {me}")
    username = me["result"].get("username", "?")
    print(f"Бот: @{username}")
    print("Отправь файл боту в личку. Ctrl+C для выхода.\n")

    # Пропускаем старые апдейты (offset = -1 читает только последний).
    offset = None
    try:
        pre = api_call(token, "getUpdates", {"offset": -1, "timeout": 0})
        if pre.get("ok") and pre["result"]:
            offset = pre["result"][-1]["update_id"] + 1
    except Exception:
        pass

    while True:
        try:
            params = {"timeout": 50}
            if offset is not None:
                params["offset"] = offset
            resp = api_call(token, "getUpdates", params)
        except KeyboardInterrupt:
            raise
        except Exception as e:
            print(f"[сеть] {e} — повтор через 3с")
            time.sleep(3)
            continue

        if not resp.get("ok"):
            # Частый случай: основной бот тоже polling'ит → конфликт.
            print(f"[ошибка] {resp}")
            if resp.get("error_code") == 409:
                print(">>> Похоже, основной бот (npm start) запущен. "
                      "Останови его и запусти скрипт снова.")
                sys.exit(1)
            time.sleep(3)
            continue

        for upd in resp["result"]:
            offset = upd["update_id"] + 1
            message = upd.get("message") or upd.get("channel_post") or {}
            files = describe_file(message)
            if not files:
                if message:
                    print("(получено сообщение без файла — пришли видео/документ)")
                continue
            print("=" * 60)
            for kind, file_id, unique_id, extra in files:
                extra_str = f"  [{extra}]" if extra else ""
                print(f"Тип: {kind}{extra_str}")
                print(f"file_id:        {file_id}")
                print(f"file_unique_id: {unique_id}")
                print("-" * 60)
            print()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nВыход.")
