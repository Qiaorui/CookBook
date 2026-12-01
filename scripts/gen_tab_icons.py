#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成微信 tabBar 图标：81x81 PNG，线条风，两态（常态灰 / 选中主色）。
微信 tabBar.iconPath 只支持本地 PNG，不支持 SVG。

用法: python3 scripts/gen_tab_icons.py
输出: miniprogram/assets/tabbar/{name}.png 与 {name}-active.png
"""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "miniprogram", "assets", "tabbar")

SIZE = 81          # 微信规范
SS = 4             # 超采样倍数
CANVAS = SIZE * SS  # 324
NORMAL = (154, 139, 125, 255)   # #9A8B7D
ACTIVE = (162, 75, 42, 255)     # #A24B2A
W = 7 * SS                      # 线宽（在超采样画布上）


def P(v):
    """0..100 坐标 -> 像素"""
    return v / 100.0 * CANVAS


def line(d, pts, color, w=W):
    d.line([(P(x), P(y)) for x, y in pts], fill=color, width=w, joint="curve")
    r = w / 2.0
    for x, y in pts:  # 端点补圆，线更顺
        d.ellipse([P(x) - r, P(y) - r, P(x) + r, P(y) + r], fill=color)


def rect(d, box, color, w=W, radius=0):
    x0, y0, x1, y1 = [P(v) for v in box]
    if radius:
        d.rounded_rectangle([x0, y0, x1, y1], radius=P(radius), outline=color, width=w)
    else:
        d.rectangle([x0, y0, x1, y1], outline=color, width=w)


def circle_out(d, cx, cy, r, color, w=W):
    d.ellipse([P(cx - r), P(cy - r), P(cx + r), P(cy + r)], outline=color, width=w)


def arc(d, box, a0, a1, color, w=W):
    x0, y0, x1, y1 = [P(v) for v in box]
    d.arc([x0, y0, x1, y1], a0, a1, fill=color, width=w)


def dot(d, cx, cy, r, color):
    rr = P(r)
    d.ellipse([P(cx) - rr, P(cy) - rr, P(cx) + rr, P(cy) + rr], fill=color)


def check(d, cx, cy, s, color):
    line(d, [(cx - s, cy), (cx - s * 0.3, cy + s * 0.7), (cx + s, cy - s * 0.7)], color)


# ---------------- 各图标绘制（坐标 0..100）----------------

def icon_dish(d, c):
    """菜谱：碗 + 热气（碗口实线 + 碗底弧线，双线更有碗感）"""
    # 碗口（略宽的横线）
    line(d, [(20, 46), (80, 46)], c)
    # 碗身（下半圆）
    arc(d, (22, 46, 78, 92), 0, 180, c)
    # 热气：三条上升波浪
    line(d, [(38, 36), (42, 28), (38, 20)], c)
    line(d, [(50, 36), (54, 27), (50, 18)], c)
    line(d, [(62, 36), (66, 28), (62, 20)], c)


def icon_search(d, c):
    """找菜：放大镜 + 中间一片叶/点"""
    circle_out(d, 44, 44, 24, c)
    line(d, [(62, 62), (80, 80)], c)
    dot(d, 44, 44, 5, c)


def icon_ref(d, c):
    """速查：书签"""
    line(d, [(32, 20), (68, 20)], c)
    line(d, [(32, 20), (32, 82)], c)
    line(d, [(68, 20), (68, 82)], c)
    line(d, [(32, 82), (50, 66), (68, 82)], c)


def icon_order(d, c):
    """点菜：清单 + 勾"""
    rect(d, (24, 18, 76, 84), c, radius=8)
    # 两行文字线
    line(d, [(36, 36), (64, 36)], c, w=W - SS)
    line(d, [(36, 50), (56, 50)], c, w=W - SS)
    # 勾
    check(d, 52, 66, 9, c)


def icon_cart(d, c):
    """采购：购物车"""
    # 车篮
    line(d, [(22, 26), (32, 26), (40, 64), (74, 64), (82, 36), (36, 36)], c)
    # 轮子
    circle_out(d, 44, 78, 7, c)
    circle_out(d, 68, 78, 7, c)


def icon_wish(d, c):
    """心愿单：心形"""
    # 心形轮廓（顶部中间凹陷，两瓣，底部尖）
    pts = [
        (50, 32),   # 顶部凹陷
        (40, 20), (27, 21), (19, 33),
        (18, 45), (30, 58), (50, 79),
        (70, 58), (82, 45), (81, 33),
        (73, 21), (60, 20), (50, 32),
    ]
    line(d, pts, c)


ICONS = {
    "menu": icon_dish,       # 菜谱
    "finder": icon_search,   # 找菜
    "ref": icon_ref,         # 速查（不在 tabBar，保留备用）
    "order": icon_order,     # 点菜
    "wish": icon_wish,       # 心愿单
    "cart": icon_cart,       # 采购
}


def render(fn, color):
    img = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    fn(d, color)
    return img.resize((SIZE, SIZE), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, fn in ICONS.items():
        render(fn, NORMAL).save(os.path.join(OUT, name + ".png"))
        render(fn, ACTIVE).save(os.path.join(OUT, name + "-active.png"))
        print("  ", name, "+", name + "-active")
    print("生成 %d 个图标 -> %s" % (len(ICONS) * 2, os.path.relpath(OUT, ROOT)))


if __name__ == "__main__":
    main()
