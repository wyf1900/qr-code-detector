#!/usr/bin/env python3
# -I 运行，无第三方依赖，用 zlib 手工生成 PNG 图标（QR 风格）
import zlib, struct, os

def finder(px, x0, y0, cell):
    # 在 (x0,y0) 画一个 7x7 定位方块（模块单位 cell 像素），黑边+黑心
    pat = [
        "#######",
        "#.....#",
        "#.###.#",
        "#.###.#",
        "#.###.#",
        "#.....#",
        "#######",
    ]
    for r in range(7):
        for c in range(7):
            if pat[r][c] == "#":
                fill(px, (x0+c)*cell, (y0+r)*cell, cell, cell, (0,0,0))

def fill(px, x, y, w, h, color):
    for yy in range(y, y+h):
        for xx in range(x, x+w):
            if 0 <= xx < SIZE and 0 <= yy < SIZE:
                px[yy][xx] = color

def make(size, modules):
    global SIZE
    SIZE = size
    cell = max(1, size // (modules + 2))  # 四周留 1 模块静区
    # 白底
    px = [[(255,255,255) for _ in range(size)] for _ in range(size)]
    off = (size - cell*modules) // 2
    # 蓝色圆角感背景框
    # 三个定位块
    base = [[(255,255,255) for _ in range(modules)] for _ in range(modules)]
    def pxfill(x, y, w, h, color):
        for yy in range(y, y+h):
            for xx in range(x, x+w):
                px[yy][xx] = color
    # 定位方块（左上、右上、左下）
    def fblock(mx, my):
        pat = ["#######","#.....#","#.###.#","#.###.#","#.###.#","#.....#","#######"]
        for r in range(7):
            for c in range(7):
                if pat[r][c] == "#":
                    pxfill(off+(mx+c)*cell, off+(my+r)*cell, cell, cell, (0,0,0))
    fblock(0, 0)
    fblock(modules-7, 0)
    fblock(0, modules-7)
    # 一些数据模块点缀
    import random
    random.seed(7)
    for my in range(modules):
        for mx in range(modules):
            in_finder = (mx < 8 and my < 8) or (mx > modules-9 and my < 8) or (mx < 8 and my > modules-9)
            if in_finder:
                continue
            if random.random() < 0.45:
                pxfill(off+mx*cell, off+my*cell, cell, cell, (0,0,0))
    return px

def write_png(path, px, size):
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # filter type 0
        for x in range(size):
            raw.extend(px[y][x])
    comp = zlib.compress(bytes(raw), 9)
    def chunk(typ, data):
        return struct.pack(">I", len(data)) + typ + data + struct.pack(">I", zlib.crc32(typ+data) & 0xffffffff)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", comp)
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)

here = os.path.dirname(os.path.abspath(__file__))
icons = os.path.join(here, "icons")
os.makedirs(icons, exist_ok=True)
for size, mods in [(16, 11), (48, 21), (128, 25)]:
    write_png(os.path.join(icons, f"icon{size}.png"), make(size, mods), size)
    print("wrote", f"icon{size}.png")
