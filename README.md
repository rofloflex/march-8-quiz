# 🎯 Своя игра — Квиз к 8 марта

Небольшое веб-приложение для проведения квиза в формате «Своя игра».

## Возможности

- 2–6 команд
- Таблица категорий и баллов
- Таймер вопроса
- Таймер на ответ
- Начисление + / − баллов
- Подсветка правильных и неправильных ответов
- Автосохранение состояния игры

---

# 🚀 Запуск

откройте cmd, перейдите в папку проекта
cd "путь"
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
uvicorn server:app --reload

откройте в браузере
http://localhost:8000

# Как редактировать вопросы
Все вопросы находятся в файле:
questions/questions.json

Поля вопроса
value — стоимость вопроса (обязательно)
text — текст вопроса (обязательно)
image — картинка (необязательно)
audio — музыка (необязательно)
video — видео (необязательно)
answer — правильный ответ (обязательно)
timer — таймер конкретного вопроса (необязательно)
answer_timer — таймер на ответ (необязательно)

Добавление медиа
Пример путей:
/media/actors/pitt.jpg
/media/films/barbie.jpg
/media/music/song.mp3

После изменения вопросов
Сохраните questions.json
Обновите страницу (Ctrl + Shift + R)

Пример структуры
{
  "categories": [
    {
      "name": "Название раунда",
      "timer": 15,
      "answer_timer": 10,
      "questions": [
        {
          "value": 100,
          "text": "Текст вопроса",
          "image": "/media/films/example.jpg",
          "audio": "/media/music/example.mp3",
          "video": "/media/video/example.mp4",
          "answer": "Правильный ответ"
        }
      ]
    }
  ]
}

# Структура проекта
project/
│
├── server.py
├── requirements.txt
│
├── static/
│   ├── index.html
│   ├── style.css
│   └── app.js
│
├── questions/
│   └── questions.json
│
└── media/
    ├── films/
    ├── actors/
    ├── music/
    └── bg.jpg

    Приятной игры 🎉 РЖОМБА