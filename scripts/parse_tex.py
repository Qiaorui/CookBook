#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 LaTeX 食谱（mainmatter/ + appendix/）解析成小程序可直接 require 的结构化数据。

用法:
    python3 scripts/parse_tex.py

输出:
    miniprogram/data/recipes.js   (module.exports = {...})
    miniprogram/data/recipes.json (同样的内容, 便于调试/其他端复用)

LaTeX 是唯一数据源; 本脚本只做「抽取」, 不改写 .tex。
"""

import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "miniprogram", "data")

# 文件 -> (categoryKey, categoryName, kind)
#   kind="recipe"     : 正常菜谱 (章节/小节 = 菜, 含材料表 / 步骤)
#   kind="reference"  : 酱汁/奶酪/小技巧 等非菜谱整理, 作为「速查」保留原文
SOURCES = [
    ("mainmatter/1_亚洲系.tex", "asia", "亚洲餐", "recipe", "mainmatter/1_亚洲系.tex"),
    ("mainmatter/2_欧系.tex", "western", "西餐", "recipe", "mainmatter/2_欧系.tex"),
    ("mainmatter/3_烘培.tex", "baking", "烘培 & 甜品", "recipe", "mainmatter/3_烘培.tex"),
    ("appendix/a1_饮品.tex", "drinks", "饮品", "recipe", "appendix/a1_饮品.tex"),
    ("appendix/a2_酱汁.tex", "sauce", "酱汁 / 腌料", "reference", "appendix/a2_酱汁.tex"),
    ("appendix/a3_奶酪.tex", "cheese", "奶酪", "reference", "appendix/a3_奶酪.tex"),
    ("appendix/a4_其他.tex", "tips", "小技巧", "reference", "appendix/a4_其他.tex"),
]

# 去掉命令外壳但保留花括号里的文字, 例如 \textbf{x} -> x
_RE_CMD_ARG = re.compile(r"\\[a-zA-Z]+\*?\{([^{}]*)\}")


def strip_comments(text):
    """去掉 LaTeX 注释: 未转义的 % 到行尾整段丢弃; 转义的 \\% 保留。

    在解析前对整份文件做, 这样注释掉的 \\section / \\item / 表格行也不会被读进数据。
    """
    out = []
    for line in text.split("\n"):
        i = 0
        cut = None
        while i < len(line):
            if line[i] == "\\":
                i += 2  # 跳过被转义的字符 (如 \% 或 \\)
                continue
            if line[i] == "%":
                cut = i
                break
            i += 1
        out.append(line[:cut] if cut is not None else line)
    return "\n".join(out)


def clean(s):
    """去 LaTeX 噪声, 保留可读文字。"""
    if not s:
        return ""
    s = s.replace("\\%", "%")           # 转义百分号 -> 字面 %
    s = s.replace("\\hline", " ")
    s = s.replace("\\\\", " ")          # 行末换行 -> 空格
    # 先去掉 \begin{env}/\end{env} 环境标记, 否则会被下面的命令规则误留成单词
    s = re.sub(r"\\(begin|end)\{[^{}]*\}", " ", s)
    # 命令带参数反复展开 (处理嵌套)
    for _ in range(4):
        new = _RE_CMD_ARG.sub(r"\1", s)
        if new == s:
            break
        s = new
    s = re.sub(r"\\[a-zA-Z]+\*?", " ", s)            # 无参命令
    s = s.replace("{", "").replace("}", "")
    s = s.replace("~", " ")                          # 不断行空格
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n\s*\n+", "\n", s)
    return s.strip()


def find_env(text, env, start=0):
    """返回 (body, end_index) —— 从 start 起第一个 \\begin{env}...\\end{env} 的内部。"""
    begin = "\\begin{%s}" % env
    end = "\\end{%s}" % env
    b = text.find(begin, start)
    if b == -1:
        return None, -1
    b += len(begin)
    depth = 1
    i = b
    while i < len(text):
        nb = text.find(begin, i)
        ne = text.find(end, i)
        if ne == -1:
            return text[b:], len(text)
        if nb != -1 and nb < ne:
            depth += 1
            i = nb + len(begin)
        else:
            depth -= 1
            i = ne + len(end)
            if depth == 0:
                return text[b:ne], ne
    return text[b:], len(text)


_ENV_TOKEN = re.compile(r"\\begin\{(enumerate|itemize)\}|\\end\{(enumerate|itemize)\}|\\item")


def parse_items(body):
    """把 enumerate/itemize 内部解析成 [{text, subs:[{text, subs}]}]。

    仅顶层 \\item 切段; 嵌套 itemize/enumerate 递归成 subs。
    """
    # 找出所有 token 的顶层 \item 起点
    depth = 0
    starts = []
    for m in _ENV_TOKEN.finditer(body):
        t = m.group(0)
        if t.startswith("\\begin"):
            depth += 1
        elif t.startswith("\\end"):
            depth = max(0, depth - 1)
        else:  # \item
            if depth == 0:
                starts.append(m.end())
    if not starts:
        return []

    result = []
    for k, b in enumerate(starts):
        e = starts[k + 1] if k + 1 < len(starts) else len(body)
        seg = body[b:e]
        m = re.search(r"\\begin\{(enumerate|itemize)\}", seg)
        if m:
            env = m.group(1)
            inner, _ = find_env(seg, env, m.start())
            text_part = seg[:m.start()] + seg[m.start() + len("\\begin{%s}" % env) + len(inner) + len("\\end{%s}" % env):]
            subs = parse_items(inner)
        else:
            text_part, subs = seg, []
        result.append({"text": clean(text_part), "subs": subs})
    return result


def parse_material_table(body):
    """解析 tabular 内部 -> [{name, amount}]。跳过表头行。"""
    # 去掉 {tabular} 后的列格式 (如 |l||c|), 以第一个 \hline 为界
    h = body.find("\\hline")
    if h != -1:
        body = body[h + len("\\hline"):]
    # 合并单元格 \multicolumn{n}{spec}{内容} -> 只留内容（否则 spec 如 |c| 会漏进食材名）
    body = re.sub(r"\\multicolumn\s*\{[^{}]*\}\s*\{[^{}]*\}\s*\{([^{}]*)\}", r"\1", body)
    rows = []
    # 先切行: 顶层 \\ (表格里没有嵌套)
    raw_rows = re.split(r"\\\\", body)
    for raw in raw_rows:
        raw = raw.strip()
        if not raw:
            continue
        raw = raw.replace("\\hline", "").strip()
        if not raw:
            continue
        # 保护转义的字面 &（如 In\&Out）：避免被当成列分隔符
        PROTECT = "\x00AMP\x00"
        raw = raw.replace("\\&", PROTECT)
        cells = [c.strip() for c in raw.split("&")]
        cells = [c.replace(PROTECT, "&") for c in cells]
        name = clean(cells[0]) if cells else ""
        amount = clean(cells[1]) if len(cells) > 1 else ""
        if not name:
            continue
        if name in ("材料", "温度", "作用"):  # 表头
            continue
        rows.append({"name": name, "amount": amount})
    return rows


def parse_materials_from_text(text):
    """a1 饮品那种「材料：A，B，C」——按中文标点切。"""
    m = re.search(r"材料[:：]\s*(.+)", text)
    if not m:
        return []
    line = m.group(1)
    line = re.split(r"[\n。]", line)[0]
    parts = re.split(r"[，,、;；]", line)
    return [{"name": clean(p), "amount": ""} for p in parts if clean(p)]


def split_sections(text):
    """
    切出 (chapter, [(section_title, subsection_title_or_None, chunk), ...])。
    以 \section 为界; \subsection 视为「同一道菜的变体」。
    """
    chapter = ""
    m = re.search(r"\\chapter\*?\{([^{}]*)\}", text)
    if m:
        chapter = clean(m.group(1))

    # 用 \section 切
    secs = []
    idxs = [(m.start(), m.end(), clean(m.group(1)))
             for m in re.finditer(r"\\section\*?\{([^{}]*)\}", text)]
    for k, (s, e, title) in enumerate(idxs):
        end = idxs[k + 1][0] if k + 1 < len(idxs) else len(text)
        chunk = text[e:end]
        # 该 section 内是否还有 \subsection (变体)
        subs = [(mm.start(), mm.end(), clean(mm.group(1)))
                for mm in re.finditer(r"\\subsection\*?\{([^{}]*)\}", chunk)]
        if subs:
            for j, (ss, se, stitle) in enumerate(subs):
                send = subs[j + 1][0] if j + 1 < len(subs) else len(chunk)
                secs.append((title, stitle, chunk[se:send]))
        else:
            secs.append((title, None, chunk))
    if not secs:
        # 整个文件没有 \section (例如 a3 可能只有 \section 奶酪, 但仍能切到)
        secs.append((chapter or "未分类", None, text))
    return chapter, secs


def parse_recipe_chunk(chunk, prefer_text_materials=False):
    """从一段(单道菜)内容里抽 materials / steps / note。"""
    materials = []
    steps = []
    note_parts = []

    work = chunk
    # 材料表
    tb = work.find("\\begin{table}")
    while tb != -1:
        body, endi = find_env(work, "table", tb)
        if body is None:
            break
        tab, _ = find_env(body, "tabular", 0)
        if tab is not None and ("材料" in body):
            materials.extend(parse_material_table(tab))
        work = work[:tb] + work[endi:]
        tb = work.find("\\begin{table}")

    # 步骤
    en, endi = find_env(work, "enumerate", 0)
    if en is not None:
        steps = parse_items(en)
        work = work[:work.find("\\begin{enumerate}")] + work[endi:]

    # 若有「材料：」纯文本 (饮品)
    if prefer_text_materials or not materials:
        if re.search(r"材料[:：]", work):
            materials = parse_materials_from_text(work) or materials
            work = re.sub(r"材料[:：][^\n]*", "", work, count=1)

    # 剩余文字当 note
    leftover = clean(work)
    if leftover:
        note_parts.append(leftover)

    note = "\n".join(p for p in note_parts if p).strip()
    return materials, steps, note


def normalize_ingredient(name):
    """把一个食材名拆成归一化的候选关键词集合（用于食材反查索引）。

    "五花肉/排骨"      -> ["五花肉", "排骨"]
    "糖(最好是冰糖)"    -> ["糖"]            (括号内备注丢弃, 主名保留)
    "小葱（装饰）"      -> ["小葱"]
    "鸡蛋 + 水"        -> ["鸡蛋", "水"]
    "米醋或柠檬汁"      -> ["米醋", "柠檬汁"]
    "红薯粉条 / 粉丝"   -> ["红薯粉条", "粉丝"]
    变体之间用 / ＋ + 、 或 分隔。
    """
    if not name:
        return []
    s = name.strip()
    # 去掉括号及其中内容（中英文括号）
    s = re.sub(r"[（(][^）)]*[）)]", "", s)
    # 按分隔符拆成变体
    parts = re.split(r"[/＋+、或]", s)
    out = []
    for p in parts:
        p = p.strip()
        p = p.strip("　 ")
        # 去掉多余空白
        p = re.sub(r"\s+", "", p)
        if not p:
            continue
        if p not in out:
            out.append(p)
    return out


def build_ingredient_index(recipes):
    """构建 食材 -> 菜谱id列表 的倒排索引。

    每条记录带显示名（首次出现时保留原始全名，便于展示）。
    返回: { "keyword": {"display": "五花肉", "recipes": ["asia-001", ...]}, ... }
    """
    index = {}
    for r in recipes:
        seen_in_recipe = set()  # 一道菜里多个食材拆出同名关键词，只记一次
        for m in r["materials"]:
            for kw in normalize_ingredient(m["name"]):
                if not kw or kw in seen_in_recipe:
                    continue
                seen_in_recipe.add(kw)
                e = index.setdefault(kw, {"display": kw, "recipes": []})
                if r["id"] not in e["recipes"]:
                    e["recipes"].append(r["id"])
    return index


def main():
    recipes = []
    references = []
    counters = {}

    for relpath, key, name, kind, _ in SOURCES:
        path = os.path.join(ROOT, relpath)
        if not os.path.exists(path):
            print("!! 缺失:", relpath)
            continue
        with open(path, encoding="utf-8") as f:
            text = f.read()
        text = strip_comments(text)   # 先剥离 % 注释, 注释掉的菜谱/步骤不进入数据
        chapter, secs = split_sections(text)

        if kind == "reference":
            references.append({
                "key": key,
                "name": name,
                "source": relpath,
                "sections": [
                    {"title": s, "subtitle": sub, "text": clean(chunk)}
                    for (s, sub, chunk) in secs
                ],
            })
            continue

        prefer_text = (key == "drinks")
        for (title, sub, chunk) in secs:
            mats, steps, note = parse_recipe_chunk(chunk, prefer_text_materials=prefer_text)
            # 过滤: 无材料且无步骤的「空壳」多半是章节标题误切, 跳过
            if not mats and not steps and not note:
                continue
            # 饮品文件的 \section 是「饮品」, 真正的名字在 \subsection
            name_t, variant_t = title, sub
            if prefer_text and sub and title == name:
                name_t, variant_t = sub, None
            counters[key] = counters.get(key, 0) + 1
            rid = "%s-%03d" % (key, counters[key])
            recipes.append({
                "id": rid,
                "category": key,
                "categoryName": name,
                "name": name_t,
                "variant": variant_t,
                "materials": mats,
                "steps": steps,
                "note": note,
                "source": relpath,
            })

    data = {
        "version": 1,
        "categories": [
            {"key": "asia", "name": "亚洲餐"},
            {"key": "western", "name": "西餐"},
            {"key": "baking", "name": "烘培 & 甜品"},
            {"key": "drinks", "name": "饮品"},
            {"key": "sauce", "name": "酱汁 / 腌料"},
            {"key": "cheese", "name": "奶酪"},
            {"key": "tips", "name": "小技巧"},
        ],
        "recipes": recipes,
        "references": references,
        "ingredients": build_ingredient_index(recipes),
    }

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "recipes.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    with open(os.path.join(OUT_DIR, "recipes.js"), "w", encoding="utf-8") as f:
        f.write("// 自动生成, 请勿手改。源: LaTeX (mainmatter/, appendix/)\n")
        f.write("// 重新生成: python3 scripts/parse_tex.py\n")
        f.write("module.exports = ")
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write(";\n")

    print("食谱: %d 道" % len(recipes))
    from collections import Counter
    for k, v in Counter(r["category"] for r in recipes).items():
        print("  %-8s %d" % (k, v))
    print("速查: %d 组" % len(references))
    print("食材索引: %d 个关键词" % len(data["ingredients"]))
    # 数据质量提示
    no_amt = sum(1 for r in recipes for m in r["materials"] if not m["amount"])
    total_m = sum(len(r["materials"]) for r in recipes)
    print("材料条目: %d, 其中用量为空: %d (%.0f%%)" % (
        total_m, no_amt, 100.0 * no_amt / total_m if total_m else 0))
    no_step = [r["name"] for r in recipes if not r["steps"]]
    if no_step:
        print("无步骤的菜(%d): %s" % (len(no_step), ", ".join(no_step[:10])))


if __name__ == "__main__":
    main()
