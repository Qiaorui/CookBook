#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
扫描 miniprogram/assets/covers/ 下的封面图片，生成 index.js 清单。
文件名（去扩展名）= 菜谱 id，例如 asia-001.png -> { "asia-001": "asia-001.png" }

用法: python3 scripts/build_covers.py
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COVERS_DIR = os.path.join(ROOT, "miniprogram", "assets", "covers")
OUT = os.path.join(COVERS_DIR, "index.js")
EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def main():
    manifest = {}
    if os.path.isdir(COVERS_DIR):
        for fn in sorted(os.listdir(COVERS_DIR)):
            name, ext = os.path.splitext(fn)
            if ext.lower() in EXTS:
                manifest[name] = fn
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// 自动生成：扫描当前目录下的封面图片。重跑: python3 scripts/build_covers.py\n")
        f.write("// 手动改无效（会被覆盖）。支持的扩展名: .png .jpg .jpeg .webp\n")
        f.write("module.exports = " + json.dumps(manifest, ensure_ascii=False, indent=2) + ";\n")
    print("封面清单: %d 张 -> %s" % (len(manifest), os.path.relpath(OUT, ROOT)))
    if manifest:
        for k in list(manifest)[:10]:
            print("  ", k, "->", manifest[k])
        if len(manifest) > 10:
            print("   ... (共 %d)" % len(manifest))


if __name__ == "__main__":
    main()
