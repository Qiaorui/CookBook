#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
根据菜谱数据生成「手绘风封面」的出图提示词清单 (PROMPTS.md)。
拿去即梦 / Midjourney / DALL·E / Stable Diffusion 批量生成，按 id 命名丢进
miniprogram/assets/covers/ 即可自动生效。

用法: python3 scripts/gen_prompts.py
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "miniprogram", "data", "recipes.json")
OUT = os.path.join(ROOT, "miniprogram", "assets", "covers", "PROMPTS.md")

STYLE = ("hand-drawn food illustration, warm flat colors, soft watercolor texture, "
         "clean white background, centered top-down or 3/4 view, no text, no watermark, "
         "square 1:1, cozy home-cooking vibe")
NEG = "realistic photo, text, letters, watermark, signature, logo, frame, messy background"


def main():
    with open(DATA, encoding="utf-8") as f:
        d = json.load(f)

    lines = []
    lines.append("# 手绘封面 · 出图提示词\n")
    lines.append("> 由 `scripts/gen_prompts.py` 生成。样式统一为：手绘食物插画、暖色、白底、方形。\n")
    lines.append("> 出图后按 **id 命名**（如 `asia-001.png`）放进本目录，跑 `./sync.sh` 生效。\n")
    lines.append("> 建议单张压到 <30KB（WebP 300×300）。\n\n")
    lines.append("## 通用负向提示词\n\n```\n%s\n```\n\n" % NEG)
    lines.append("## 逐菜提示词\n\n")
    lines.append("| id | 菜名 | 提示词 |\n|---|---|---|\n")

    for r in d["recipes"]:
        nm = r["name"] + ("（%s）" % r["variant"] if r.get("variant") else "")
        prompt = "%s, %s" % (r["name"].split("/")[0].strip(), STYLE)
        lines.append("| `%s` | %s | %s |\n" % (r["id"], nm, prompt))

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.writelines(lines)
    print("已生成 %s（%d 条提示词）" % (os.path.relpath(OUT, ROOT), len(d["recipes"])))


if __name__ == "__main__":
    main()
