from pathlib import Path
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent

app = FastAPI()

# ВАЖНО: сначала специфичные маршруты
app.mount("/media", StaticFiles(directory=str(BASE_DIR / "media")), name="media")
app.mount("/questions", StaticFiles(directory=str(BASE_DIR / "questions")), name="questions")

# Потом корень
app.mount("/", StaticFiles(directory=str(BASE_DIR / "static"), html=True), name="static")