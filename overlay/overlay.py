#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ventana de overlay click-through para Jaque Local.

Dibuja sobre la pantalla del juego (siempre encima, sin robar clics ni foco) la
jugada recomendada: casillas origen/destino, flecha, coordenadas y una etiqueta
con la evaluación. Se alimenta del estado que envía el navegador a través del
servidor local (GET /api/overlay/state) y se cierra solo si el navegador deja de
enviar latidos. En Windows se excluye de la captura de pantalla para que el
propio reconocedor no vea la flecha.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import math
import sys
import threading
import time
import tkinter as tk
import tkinter.font as tkfont
import urllib.request

# Colores (sin alfa: Tkinter clásico no compone transparencias; se usa stipple).
TRANSPARENT = "#010203"  # color clave que se vuelve transparente
CHIP_BG = "#0b100e"
TEXT = "#f3f1e8"
DIM = "#9aa69f"
USER = "#c8f56a"
RIVAL = "#ffb65c"
INK = "#10160a"
RED = "#ff9487"
DOT_RED = "#ff7264"
GOLD = "#f4d06f"
SHADOW = "#000000"

POLL_INTERVAL = 0.045
STALE_MS = 6500
FETCH_FAIL_EXIT_S = 5.0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Overlay de Jaque Local")
    parser.add_argument("--url", required=True, help="URL de /api/overlay/state")
    parser.add_argument("--fps", type=float, default=25.0)
    parser.add_argument("--show-in-capture", action="store_true", help="No excluir de la captura (solo pruebas)")
    parser.add_argument("--no-hide-jaque", action="store_true", help="No ocultar la ventana de Jaque de la captura de pantalla")
    return parser.parse_args()


def enable_dpi_awareness() -> None:
    if sys.platform != "win32":
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # PROCESS_PER_MONITOR_DPI_AWARE
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def screen_size() -> tuple[int, int]:
    if sys.platform == "win32":
        try:
            return int(ctypes.windll.user32.GetSystemMetrics(0)), int(ctypes.windll.user32.GetSystemMetrics(1))
        except Exception:
            pass
    root = tk.Tk()
    w, h = root.winfo_screenwidth(), root.winfo_screenheight()
    root.destroy()
    return int(w), int(h)


def make_click_through(root: tk.Tk, width: int, height: int, exclude_from_capture: bool) -> None:
    root.update_idletasks()
    if sys.platform != "win32":
        return
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetParent(root.winfo_id()) or root.winfo_id()
        GWL_EXSTYLE = -20
        WS_EX_LAYERED = 0x00080000
        WS_EX_TRANSPARENT = 0x00000020
        WS_EX_TOOLWINDOW = 0x00000080
        WS_EX_NOACTIVATE = 0x08000000
        style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        user32.SetWindowLongW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)
        # Siempre encima, sin activar ni robar foco.
        HWND_TOPMOST = -1
        SWP_NOSIZE = 0x0001
        SWP_NOMOVE = 0x0002
        SWP_NOACTIVATE = 0x0010
        SWP_SHOWWINDOW = 0x0040
        user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_SHOWWINDOW)
        if exclude_from_capture:
            WDA_EXCLUDEFROMCAPTURE = 0x00000011
            user32.SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
    except Exception as exc:  # nunca impedir que se dibuje el overlay
        print(f"[overlay] aviso: no se pudo configurar la ventana Win32: {exc}", file=sys.stderr)


class StatePoller(threading.Thread):
    def __init__(self, url: str):
        super().__init__(daemon=True)
        self.url = url
        self.lock = threading.Lock()
        self.payload: dict | None = None
        self.last_ok = 0.0
        self.fail_since: float | None = None
        self.stop_requested = False
        self.fetch_error = ""

    def run(self) -> None:
        while not self.stop_requested:
            try:
                req = urllib.request.Request(self.url, headers={"Cache-Control": "no-store"})
                with urllib.request.urlopen(req, timeout=0.45) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                with self.lock:
                    self.payload = data
                    self.last_ok = time.time()
                    self.fail_since = None
                time.sleep(POLL_INTERVAL)
            except Exception as exc:
                self.fetch_error = str(exc)
                now = time.time()
                if self.fail_since is None:
                    self.fail_since = now
                # Si el servidor local desaparece, cerrar el overlay tras unos segundos.
                if now - self.fail_since > FETCH_FAIL_EXIT_S:
                    self.stop_requested = True
                    break
                time.sleep(0.12)

    def snapshot(self) -> tuple[dict | None, float, float | None]:
        with self.lock:
            return self.payload, self.last_ok, self.fail_since


class Overlay:
    def __init__(self, width: int, height: int, fps: float, poller: StatePoller, hide_jaque: bool = True):
        self.W = width
        self.H = height
        self.poller = poller
        self.hide_jaque = hide_jaque
        self.excluded_hwnds: list[int] = []
        self.interval = max(16, int(1000 / max(5.0, fps)))

        self.root = tk.Tk()
        self.root.title("Jaque Local Overlay")
        self.root.overrideredirect(True)
        self.root.geometry(f"{width}x{height}+0+0")
        self.root.configure(bg=TRANSPARENT)
        self.root.attributes("-topmost", True)
        try:
            self.root.attributes("-transparentcolor", TRANSPARENT)
        except tk.TclError:
            # Plataformas sin -transparentcolor: fondo negro (el overlay solo se usa en Windows).
            pass
        self.canvas = tk.Canvas(self.root, width=width, height=height, bg=TRANSPARENT, highlightthickness=0, bd=0)
        self.canvas.pack(fill="both", expand=True)
        self.font_title = tkfont.Font(family="Segoe UI", size=13, weight="bold")
        self.font_eval = tkfont.Font(family="Segoe UI", size=13, weight="bold")
        self.font_tag = tkfont.Font(family="Segoe UI", size=9, weight="bold")
        self.font_small = tkfont.Font(family="Segoe UI", size=10, weight="bold")
        self.empty_since: float | None = None
        self.started = time.time()
        self.exclude_jaque_app_windows()

    def exclude_jaque_app_windows(self) -> None:
        """Excluye de la captura la ventana dedicada de Jaque para que el
        reconocedor nunca vea el propio tablero de la app al compartir pantalla.
        Solo afecta a ventanas con el título de la app (no a Chrome/Edge normales)."""
        if sys.platform != "win32" or not self.hide_jaque:
            return
        try:
            user32 = ctypes.windll.user32
            WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
            browsers = ("chrome", "edge", "firefox", "brave", "opera", "mozilla")
            found: list[int] = []

            def callback(hwnd, _lparam):
                try:
                    if not user32.IsWindowVisible(hwnd):
                        return True
                    length = user32.GetWindowTextLengthW(hwnd)
                    if length <= 0:
                        return True
                    buf = ctypes.create_unicode_buffer(length + 1)
                    user32.GetWindowTextW(hwnd, buf, length + 1)
                    title = buf.value
                    low = title.lower()
                    if "jaque local" in low and "overlay" not in low and not any(b in low for b in browsers):
                        if user32.SetWindowDisplayAffinity(hwnd, 0x00000011):  # WDA_EXCLUDEFROMCAPTURE
                            found.append(int(hwnd))
                except Exception:
                    pass
                return True

            user32.EnumWindows(WNDENUMPROC(callback), 0)
            self.excluded_hwnds = found
        except Exception as exc:
            print(f"[overlay] aviso: no se pudo excluir la ventana de Jaque de la captura: {exc}", file=sys.stderr)

    def restore_jaque_windows(self) -> None:
        if sys.platform != "win32" or not self.excluded_hwnds:
            return
        try:
            user32 = ctypes.windll.user32
            for hwnd in set(self.excluded_hwnds):
                user32.SetWindowDisplayAffinity(hwnd, 0)  # WDA_NONE
        except Exception:
            pass
        self.excluded_hwnds = []

    # ---------- utilidades de dibujo ----------

    def rounded_rect(self, x1: float, y1: float, x2: float, y2: float, r: float, **kwargs):
        r = max(0.0, min(r, (x2 - x1) / 2, (y2 - y1) / 2))
        points = [
            x1 + r, y1, x2 - r, y1, x2, y1, x2, y1 + r,
            x2, y2 - r, x2, y2, x2 - r, y2, x1 + r, y2,
            x1, y2, x1, y2 - r, x1, y1 + r, x1, y1,
        ]
        return self.canvas.create_polygon(points, smooth=True, splinesteps=12, **kwargs)

    def draw_chip(self, x: float, y: float, title: str, dot_color: str, outline: str,
                  eval_text: str = "", eval_color: str = TEXT, font=None, height: int = 36, alpha: bool = True):
        font = font or self.font_title
        pad_x = 12
        dot_w = 11
        gap = 8
        title_w = font.measure(title)
        eval_w = (self.font_eval.measure(eval_text) + 16) if eval_text else 0
        chip_w = min(self.W - 12, pad_x * 2 + dot_w + gap + title_w + eval_w)
        chip_h = height
        x = max(6.0, min(x, self.W - chip_w - 6))
        y = max(6.0, min(y, self.H - chip_h - 6))

        # Sombra y fondo (con stipple para dejar ver ligeramente el juego si se desea).
        self.rounded_rect(x + 3, y + 4, x + chip_w + 3, y + chip_h + 4, 11, fill=SHADOW, outline="", stipple="gray50")
        self.rounded_rect(x, y, x + chip_w, y + chip_h, 11, fill=CHIP_BG, outline=outline, width=2)

        cy = y + chip_h / 2
        cx = x + pad_x + dot_w / 2
        self.canvas.create_oval(cx - 5, cy - 5, cx + 5, cy + 5, fill=dot_color, outline="")
        tx = x + pad_x + dot_w + gap
        self.canvas.create_text(tx, cy + 0.5, text=title, fill=TEXT, font=font, anchor="w")
        if eval_text:
            ex = x + chip_w - pad_x
            self.canvas.create_text(ex, cy + 0.5, text=eval_text, fill=eval_color, font=self.font_eval, anchor="e")
        return chip_w, chip_h

    def square_center(self, square: str, board: dict, orientation: str) -> tuple[float, float]:
        x0 = board["x0"] * self.W
        y0 = board["y0"] * self.H
        x1 = board["x1"] * self.W
        y1 = board["y1"] * self.H
        cw = (x1 - x0) / 8.0
        ch = (y1 - y0) / 8.0
        file_idx = ord(square[0]) - ord("a")
        rank = int(square[1]) - 1
        if orientation == "black":
            col = 7 - file_idx
            row = rank
        else:
            col = file_idx
            row = 7 - rank
        col = max(0, min(7, col))
        row = max(0, min(7, row))
        return x0 + (col + 0.5) * cw, y0 + (row + 0.5) * ch

    def draw_arrow(self, sx: float, sy: float, tx: float, ty: float, cell: float, color: str):
        dx, dy = tx - sx, ty - sy
        length = math.hypot(dx, dy)
        if length < 4:
            return
        ux, uy = dx / length, dy / length
        px, py = -uy, ux
        body_w = max(9.0, cell * 0.15)
        head_len = max(22.0, cell * 0.36)
        head_half = max(13.0, cell * 0.21)
        tip = (tx - ux * cell * 0.10, ty - uy * cell * 0.10)
        base = (tip[0] - ux * head_len, tip[1] - uy * head_len)
        start = (sx, sy)
        # Cuerpo con contorno oscuro para que se lea sobre cualquier casilla/pieza.
        self.canvas.create_line(start[0], start[1], base[0] + ux * 4, base[1] + uy * 4,
                                fill=SHADOW, width=body_w + 6, capstyle=tk.ROUND)
        self.canvas.create_line(start[0], start[1], base[0] + ux * 4, base[1] + uy * 4,
                                fill=color, width=body_w, capstyle=tk.ROUND)
        head = [
            tip[0], tip[1],
            base[0] + px * head_half, base[1] + py * head_half,
            base[0] - px * head_half, base[1] - py * head_half,
        ]
        self.canvas.create_polygon(head, fill=color, outline=SHADOW, width=4, joinstyle=tk.ROUND)

    def draw_square_highlight(self, square: str, board: dict, orientation: str, color: str,
                              is_target: bool, pulse: float):
        x0 = board["x0"] * self.W
        y0 = board["y0"] * self.H
        x1 = board["x1"] * self.W
        y1 = board["y1"] * self.H
        cw = (x1 - x0) / 8.0
        ch = (y1 - y0) / 8.0
        file_idx = ord(square[0]) - ord("a")
        rank = int(square[1]) - 1
        if orientation == "black":
            col, row = 7 - file_idx, rank
        else:
            col, row = file_idx, 7 - rank
        col = max(0, min(7, col))
        row = max(0, min(7, row))
        sx0 = x0 + col * cw
        sy0 = y0 + row * ch
        sx1 = sx0 + cw
        sy1 = sy0 + ch

        inset = max(2.0, min(cw, ch) * 0.045)
        # Relleno semitransparente mediante stipple (deja ver la pieza y el tablero).
        self.canvas.create_rectangle(sx0 + inset, sy0 + inset, sx1 - inset, sy1 - inset,
                                     fill=color, outline="", stipple="gray50")
        if is_target:
            glow = 1.5 + pulse * 2.2
            self.canvas.create_rectangle(sx0 + 0.5, sy0 + 0.5, sx1 - 0.5, sy1 - 0.5,
                                         outline=color, width=2.0 + pulse * 1.2)
            self.canvas.create_rectangle(sx0 + inset, sy0 + inset, sx1 - inset, sy1 - inset,
                                         outline=color, width=3.0 + glow)
        else:
            self.canvas.create_rectangle(sx0 + inset, sy0 + inset, sx1 - inset, sy1 - inset,
                                         outline=color, width=2.6)

        # Etiqueta con la coordenada de la casilla.
        tag = square
        font = self.font_tag if not is_target else self.font_small
        tw = font.measure(tag) + 10
        th = 18 if not is_target else 21
        tx0 = sx0 + inset + 3
        ty0 = sy0 + inset + 3
        if is_target:
            self.rounded_rect(tx0, ty0, tx0 + tw, ty0 + th, 6, fill=color, outline=SHADOW, width=1)
            self.canvas.create_text(tx0 + tw / 2, ty0 + th / 2 + 0.5, text=tag, fill=INK, font=font)
        else:
            self.rounded_rect(tx0, ty0, tx0 + tw, ty0 + th, 5, fill=CHIP_BG, outline=color, width=1)
            self.canvas.create_text(tx0 + tw / 2, ty0 + th / 2 + 0.5, text=tag, fill=color, font=font)

    # ---------- render de un estado ----------

    def render(self, state: dict | None, now: float):
        self.canvas.delete("all")
        if not state or not state.get("active", True):
            self.draw_startup_hint(now)
            return
        board = state.get("board")
        orientation = state.get("orientation", "white")
        move = state.get("move")
        status = state.get("status", "searching")
        title = state.get("title") or ""
        pulse = 0.5 + 0.5 * math.sin(now * 4.4)

        if not board:
            # Aún sin tablero detectado: pastilla discreta en la esquina superior derecha.
            text = title or "Jaque · buscando tablero…"
            w = self.font_small.measure(text) + 46
            self.draw_chip(self.W - w - 14, 14, text, USER, "#2b3a22", font=self.font_small, height=32)

        if board and move and move.get("from") and move.get("to"):
            tone = move.get("tone", "user")
            accent = RIVAL if tone == "rival" else USER
            cell = min((board["x1"] - board["x0"]) * self.W, (board["y1"] - board["y0"]) * self.H) / 8.0
            sx, sy = self.square_center(move["from"], board, orientation)
            tx, ty = self.square_center(move["to"], board, orientation)

            self.draw_square_highlight(move["from"], board, orientation, accent, False, pulse)
            self.draw_square_highlight(move["to"], board, orientation, accent, True, pulse)
            self.draw_arrow(sx, sy, tx, ty, cell, accent)

            eval_text = move.get("evalText") or ""
            eval_tone = move.get("evalTone", "neutral")
            eval_color = USER if eval_tone == "good" else RED if eval_tone == "bad" else TEXT
            move_title = move.get("title") or f"{'TU JUGADA' if tone == 'user' else 'RIVAL'} · {move['to']}"
            chip_font = self.font_title
            chip_h = 38
            chip_w = 24 + 11 + 8 + chip_font.measure(move_title) + (self.font_eval.measure(eval_text) + 16 if eval_text else 0)
            bx = board["x0"] * self.W
            by = board["y0"] * self.H
            chip_x = bx
            chip_y = by - chip_h - 12
            if chip_y < 6:
                chip_x = bx + 8
                chip_y = by + 8
            # No tapar la casilla origen si el chip cae dentro del tablero.
            self.draw_chip(chip_x, chip_y, move_title, accent, accent, eval_text, eval_color, font=chip_font, height=chip_h)
            return

        if board and not move:
            bx = board["x0"] * self.W
            by = board["y0"] * self.H
            if status == "engine_offline":
                title_text, dot = "Motor sin conexión", DOT_RED
            elif status == "reading":
                title_text, dot = title or "Leyendo jugada…", RIVAL
            elif status == "no_move":
                title_text, dot = title or "Partida terminada", GOLD
            else:
                title_text, dot = title or "Analizando…", USER
            chip_w = 24 + 11 + 8 + self.font_title.measure(title_text)
            x = bx
            y = by - 50
            if y < 6:
                x = bx + 8
                y = by + 8
            self.draw_chip(x, y, title_text, dot, "#2a342e", height=36)
            return

    def draw_startup_hint(self, now: float):
        # Mientras el navegador envía el primer estado, una pastilla mínima indica que está activo.
        age = now - self.started
        if age < 4.0:
            self.draw_chip(self.W - 246, 14, "Jaque overlay activo", USER, "#2b3a22", font=self.font_small, height=32)

    # ---------- bucle principal ----------

    def tick(self):
        payload, last_ok, fail_since = self.poller.snapshot()
        now = time.time()
        if self.poller.stop_requested:
            self.close()
            return
        if payload is not None:
            if payload.get("shutdown") is True:
                self.close()
                return
            age_ms = payload.get("ageMs")
            if isinstance(age_ms, (int, float)) and age_ms > STALE_MS:
                self.close()
                return
            self.render(payload, now)
        else:
            self.render(None, now)
            if fail_since is not None and now - fail_since > FETCH_FAIL_EXIT_S:
                self.close()
                return
        self.root.after(self.interval, self.tick)

    def close(self):
        self.poller.stop_requested = True
        self.restore_jaque_windows()
        try:
            self.root.quit()
            self.root.destroy()
        except Exception:
            pass

    def run(self):
        self.root.after(self.interval, self.tick)
        try:
            self.root.mainloop()
        except KeyboardInterrupt:
            self.close()


def main() -> None:
    args = parse_args()
    enable_dpi_awareness()
    width, height = screen_size()
    poller = StatePoller(args.url)
    poller.start()
    overlay = Overlay(width, height, args.fps, poller, hide_jaque=not args.no_hide_jaque)
    make_click_through(overlay.root, width, height, exclude_from_capture=not args.show_in_capture)
    overlay.run()


if __name__ == "__main__":
    main()
