#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
打印所有菜谱的 id + 菜名，方便给封面图命名。
用法:
    python3 scripts/list_recipes.py            # 全部
    python3 scripts/list_recipes.py 亚洲        # 只看某菜系
    python3 scripts/list_recipes.py --tsv      # 制表符分隔, 方便粘贴到表格
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "miniprogram", "data", "recipes.json")


def main():
    if not os.path.exists(DATA):
        print("!! 缺少 %s，先跑 ./sync.sh" % DATA)
        return
    with open(DATA, encoding="utf-8") as f:
        d = json.load(f)

    kw = None
    tsv = False
    for a in sys.argv[1:]:
        if a == "--tsv":
            tsv = True
        else:
            kw = a

    recipes = d["recipes"]
    if kw:
        recipes = [r for r in recipes if kw in r["categoryName"] or kw in r["name"]]

    for r in recipes:
        nm = r["name"] + ("（%s）" % r["variant"] if r.get("variant") else "")
        if tsv:
            print("%s\t%s\t%s" % (r["id"], r["categoryName"], nm))
        else:
            print("%-12s %s  %s" % (r["id"], "[" + r["categoryName"] + "]", nm))
    print("\n共 %d 道" % len(recipes))


if __name__ == "__main__":
    main()
