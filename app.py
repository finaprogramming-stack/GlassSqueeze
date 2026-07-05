from __future__ import annotations

import asyncio
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import eel
import psutil
from PIL import Image, ImageOps, UnidentifiedImageError

try:
    import tkinter as tk
    from tkinter import filedialog
except Exception:  # pragma: no cover - only matters on broken Tk installs
    tk = None
    filedialog = None


APP_NAME = "GlassSqueeze"
WEB_DIR = "web"
SUPPORTED_INPUTS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".avif",
    ".bmp",
    ".tif",
    ".tiff",
}
FORMAT_EXT = {
    "AVIF": ".avif",
    "WEBP": ".webp",
    "JPEG": ".jpg",
    "PNG": ".png",
    "TIFF": ".tiff",
    "BMP": ".bmp",
}
MAX_WORKERS = max(2, min(12, (os.cpu_count() or 4)))
psutil.cpu_percent(interval=None)


@dataclass(frozen=True)
class ConvertOptions:
    fmt: str
    quality: int
    resize_enabled: bool
    max_width: int
    delete_originals: bool
    output_dir: str | None = None


def app_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent


def human_size(size: int) -> str:
    value = float(size)
    for unit in ("Б", "КБ", "МБ", "ГБ"):
        if value < 1024 or unit == "ГБ":
            if unit == "Б":
                return f"{int(value)} {unit}"
            return f"{value:.2f} {unit}".replace(".", ",")
        value /= 1024
    return f"{size} Б"


def normalize_paths(paths: list[str]) -> list[str]:
    clean: list[str] = []
    seen: set[str] = set()
    for raw in paths:
        if not raw:
            continue
        text = str(raw).strip().strip('"')
        if text.startswith("file:///"):
            text = text.replace("file:///", "", 1).replace("/", os.sep)
        path = Path(text).expanduser()
        try:
            resolved = str(path.resolve())
        except OSError:
            resolved = str(path)
        key = resolved.casefold()
        if key not in seen and Path(resolved).exists():
            seen.add(key)
            clean.append(resolved)
    return clean


def collect_images(paths: list[str]) -> list[Path]:
    files: list[Path] = []
    seen: set[str] = set()
    for item in normalize_paths(paths):
        path = Path(item)
        if path.is_file() and path.suffix.lower() in SUPPORTED_INPUTS:
            candidates = [path]
        elif path.is_dir():
            candidates = [p for p in path.rglob("*") if p.is_file() and p.suffix.lower() in SUPPORTED_INPUTS]
        else:
            candidates = []
        for candidate in candidates:
            key = str(candidate.resolve()).casefold()
            if key not in seen:
                seen.add(key)
                files.append(candidate)
    return files


def output_path_for(src: Path, fmt: str, output_dir: str | None = None) -> Path:
    out_dir = Path(output_dir) if output_dir else src.parent / "GlassSqueeze_out"
    out_dir.mkdir(parents=True, exist_ok=True)
    ext = FORMAT_EXT[fmt]
    base = out_dir / f"{src.stem}{ext}"
    if src.suffix.lower() == ext and src.parent == out_dir:
        base = out_dir / f"{src.stem}_optimized{ext}"
    if not base.exists():
        return base
    index = 2
    while True:
        candidate = out_dir / f"{src.stem}_{index}{ext}"
        if not candidate.exists():
            return candidate
        index += 1


def convert_one(src: Path, options: ConvertOptions) -> tuple[bool, str, int, int]:
    original_size = src.stat().st_size
    dst = output_path_for(src, options.fmt, options.output_dir)

    try:
        with Image.open(src) as image:
            image = ImageOps.exif_transpose(image)

            if options.resize_enabled and options.max_width > 0 and image.width > options.max_width:
                ratio = options.max_width / image.width
                height = max(1, int(image.height * ratio))
                image = image.resize((options.max_width, height), Image.Resampling.LANCZOS)

            save_kwargs: dict[str, Any] = {}
            fmt = options.fmt.upper()

            if fmt in {"JPEG", "WEBP", "AVIF"}:
                save_kwargs["quality"] = max(1, min(100, options.quality))
            if fmt == "JPEG":
                if image.mode in {"RGBA", "LA", "P"}:
                    background = Image.new("RGB", image.convert("RGBA").size, (255, 255, 255))
                    background.paste(image.convert("RGBA"), mask=image.convert("RGBA").split()[-1])
                    image = background
                else:
                    image = image.convert("RGB")
                save_kwargs.update(optimize=True, progressive=True)
            elif fmt == "PNG":
                save_kwargs.update(optimize=True, compress_level=9)
            elif fmt == "WEBP":
                save_kwargs.update(method=6)
            elif fmt == "AVIF":
                save_kwargs.update(speed=6)
            elif fmt == "BMP" and image.mode in {"RGBA", "LA", "P"}:
                image = image.convert("RGB")

            image.save(dst, fmt, **save_kwargs)

        final_size = dst.stat().st_size
        if options.delete_originals and dst.exists() and final_size > 0 and src.resolve() != dst.resolve():
            src.unlink()
        return True, f"[+] Сжато: {src.name} -> {dst.name} ({human_size(original_size)} -> {human_size(final_size)})", original_size, final_size
    except UnidentifiedImageError:
        return False, f"[!] Не картинка или битый файл: {src}", original_size, 0
    except Exception as exc:
        return False, f"[!] Ошибка: {src.name}: {exc}", original_size, 0


def run_coro(coro: Any) -> Any:
    loop = asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        return loop.run_until_complete(coro)
    finally:
        loop.close()


def emit_log(message: str) -> None:
    try:
        eel.pushLog(message)()
    except Exception:
        pass


def emit_progress(done: int, total: int, saved: int, processed_size: int = 0, compressed_size: int = 0) -> None:
    try:
        saved_percent = 0 if processed_size == 0 else round(saved / processed_size * 100)
        eel.updateProgress(
            {
                "done": done,
                "total": total,
                "saved": saved,
                "savedText": human_size(saved),
                "processedText": human_size(processed_size),
                "compressedText": human_size(compressed_size),
                "savedPercent": saved_percent,
            }
        )()
    except Exception:
        pass


@eel.expose
def get_system_stats() -> dict[str, Any]:
    disk_root = Path.home().anchor or "C:\\"
    disk = psutil.disk_usage(disk_root)
    mem = psutil.virtual_memory()
    return {
        "cpu": round(psutil.cpu_percent(interval=None)),
        "ram": round(mem.percent),
        "disk": round(disk.percent),
    }


@eel.expose
def choose_files() -> list[str]:
    if filedialog is None or tk is None:
        return []
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    files = filedialog.askopenfilenames(
        title="Выбери изображения",
        filetypes=[
            ("Images", "*.jpg *.jpeg *.png *.webp *.avif *.bmp *.tif *.tiff"),
            ("All files", "*.*"),
        ],
    )
    root.destroy()
    return normalize_paths(list(files))


@eel.expose
def choose_folders() -> list[str]:
    if filedialog is None or tk is None:
        return []
    selected: list[str] = []
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    while True:
        folder = filedialog.askdirectory(title="Выбери папку с изображениями")
        if not folder:
            break
        selected.append(folder)
        # Tk has no native multi-folder picker, so repeat while the user keeps choosing.
        root.update()
    root.destroy()
    return normalize_paths(selected)


@eel.expose
def choose_output_folder() -> str:
    if filedialog is None or tk is None:
        return ""
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    folder = filedialog.askdirectory(title="Куда сохранять готовые изображения")
    root.destroy()
    return normalize_paths([folder])[0] if folder else ""


@eel.expose
def inspect_selection(paths: list[str]) -> dict[str, Any]:
    files = collect_images(paths)
    total = sum(p.stat().st_size for p in files if p.exists())
    return {"count": len(files), "size": total, "sizeText": human_size(total)}


@eel.expose
def open_output_folder(paths: list[str]) -> bool:
    files = collect_images(paths)
    target = files[0].parent / "GlassSqueeze_out" if files else Path.cwd() / "GlassSqueeze_out"
    target.mkdir(exist_ok=True)
    try:
        os.startfile(str(target))  # type: ignore[attr-defined]
        return True
    except Exception:
        return False


@eel.expose
def open_folder(path: str) -> bool:
    target = Path(path) if path else Path.cwd() / "GlassSqueeze_out"
    try:
        target.mkdir(exist_ok=True)
        os.startfile(str(target))  # type: ignore[attr-defined]
        return True
    except Exception:
        return False


@eel.expose
def start_conversion(paths: list[str], raw_options: dict[str, Any]) -> None:
    options = ConvertOptions(
        fmt=str(raw_options.get("format", "AVIF")).upper(),
        quality=int(raw_options.get("quality", 65)),
        resize_enabled=bool(raw_options.get("resizeEnabled", True)),
        max_width=int(raw_options.get("maxWidth", 1200)),
        delete_originals=bool(raw_options.get("deleteOriginals", False)),
        output_dir=str(raw_options.get("outputDir") or "") or None,
    )
    eel.spawn(lambda: run_coro(process_batch(paths, options)))


async def process_batch(paths: list[str], options: ConvertOptions) -> None:
    started = time.perf_counter()
    files = collect_images(paths)
    total_before = sum(p.stat().st_size for p in files if p.exists())
    emit_log(f"Стартовый вес: {human_size(total_before)} | файлов: {len(files)}")

    if not files:
        emit_log("[!] Нечего сжимать. Добавь файлы или папки.")
        emit_progress(0, 0, 0)
        try:
            eel.finishRun({"ok": False})()
        except Exception:
            pass
        return

    done = 0
    total_after = 0
    total_original_processed = 0
    loop = asyncio.get_running_loop()
    emit_progress(0, len(files), 0)

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        tasks = [loop.run_in_executor(executor, convert_one, src, options) for src in files]
        for future in asyncio.as_completed(tasks):
            ok, message, before, after = await future
            done += 1
            if ok:
                total_original_processed += before
                total_after += after
            emit_log(message)
            emit_progress(
                done,
                len(files),
                max(0, total_original_processed - total_after),
                total_original_processed,
                total_after,
            )

    elapsed = time.perf_counter() - started
    saved = max(0, total_original_processed - total_after)
    percent = 0 if total_original_processed == 0 else round(saved / total_original_processed * 100)
    emit_log(f"Финишный вес: {human_size(total_after)}")
    emit_log(f"Готово: сжато {human_size(saved)} | экономия {percent}% | время {elapsed:.1f}с")
    try:
        eel.finishRun({"ok": True, "afterText": human_size(total_after), "savedText": human_size(saved), "percent": percent})()
    except Exception:
        pass


def main() -> None:
    eel.init(str(app_root() / WEB_DIR))
    eel.start(
        "index.html",
        mode="chrome",
        size=(1400, 900),
        block=True,
        cmdline_args=["--disable-http-cache", "--start-fullscreen"],
    )


if __name__ == "__main__":
    main()
