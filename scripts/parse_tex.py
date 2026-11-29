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


def _split_cells(raw):
    """按未转义的 & 切单元格（保护 In\\&Out 这类字面 &）。"""
    PROTECT = "\x00AMP\x00"
    raw = raw.replace("\\&", PROTECT)
    cells = [c.strip() for c in raw.split("&")]
    return [c.replace(PROTECT, "&") for c in cells]


def _col_count(spec):
    """从列格式 |l||c|c| 统计列数。"""
    inner = spec.replace("|", "").strip()
    return len(inner)


def _parse_multicolumn(cell):
    """若 cell 是 \\multicolumn{n}{spec}{内容}，返回 (n, 内容)；否则 (None, None)。"""
    m = re.match(r"\\multicolumn\s*\{\s*(\d+)\s*\}\s*\{[^{}]*\}\s*\{([^{}]*)\}", cell.strip())
    if m:
        return int(m.group(1)), m.group(2)
    return None, None


def parse_material_table(body):
    """解析 tabular 内部。

    返回 (columns, materials)：
      columns  : 表头列名列表（不含"材料"首列），如 ['万用酥皮','甜品酥皮','传统酥皮']
      materials: [{group, name, amounts:[...]}]，amounts 与 columns 一一对应（单列时长度1）
    """
    # 1) 取列格式，算列数（body 可能以 "{|l||c|c|}" 开头，也可能含完整 \begin{tabular}{...}）
    m = re.search(r"\\begin\{tabular\}\s*\{([^}]*)\}", body)
    if not m:
        m = re.match(r"\s*\{([^}]*)\}", body)  # find_env 已剥掉 \begin{tabular}
    ncols = _col_count(m.group(1)) if m else 2
    n_amount_cols = max(1, ncols - 1)

    # 2) 去掉开头的列格式 {..}、\begin{tabular} 和首个 \hline
    body = re.sub(r"^\s*\{[^}]*\}", "", body, count=1)
    body = re.sub(r"\\begin\{tabular\}\s*\{[^}]*\}", "", body, count=1)
    h = body.find("\\hline")
    if h != -1:
        body = body[h + len("\\hline"):]

    columns = []
    materials = []
    cur_group = ""

    raw_rows = re.split(r"\\\\", body)
    header_seen = False
    for raw in raw_rows:
        raw = raw.strip()
        if not raw:
            continue
        raw = raw.replace("\\hline", "").strip()
        if not raw:
            continue
        cells = _split_cells(raw)

        # 分组标题行：单个 \multicolumn 横跨整行（如 \multicolumn{4}{|c|}{面皮}）
        if len(cells) == 1:
            span, content = _parse_multicolumn(cells[0])
            if span is not None:
                txt = clean(content)
                if txt and txt != "材料":  # 排除可能的表头
                    cur_group = txt
                continue

        # 表头行：首格是"材料"
        first = clean(cells[0]) if cells else ""
        if first in ("材料", "温度", "作用"):
            # 收集列名（第 1..n 格）
            if not header_seen:
                columns = [clean(c) for c in cells[1:] if clean(c)]
                header_seen = True
            continue

        name = first
        if not name:
            continue

        # 取各用量列；某格可能是 \multicolumn{3}{|c|}{几滴}（跨列值）
        amounts = []
        idx = 1
        # 取各用量列；某格可能是 \multicolumn{3}{|c|}{几滴}（跨列同值）
        amounts = []
        idx = 1
        while idx < len(cells):
            span, content = _parse_multicolumn(cells[idx])
            if span is not None:
                # 跨 n 列 = 这 n 列的值都相同，复制 n 份
                val = clean(content)
                amounts.extend([val] * span)
                idx += 1
            else:
                amounts.append(clean(cells[idx]))
                idx += 1
        # 对齐到 n_amount_cols
        amounts = (amounts + [""] * n_amount_cols)[:n_amount_cols]

        materials.append({"group": cur_group, "name": name, "amounts": amounts})

    # 若没识别到表头列名，补默认
    if not columns:
        columns = ["份量"] if n_amount_cols == 1 else [f"配方{i+1}" for i in range(n_amount_cols)]

    return columns, materials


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
    """从一段(单道菜)内容里抽 materials / columns / steps / note。"""
    materials = []
    columns = ["份量"]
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
            cols, mats = parse_material_table(tab)
            materials.extend(mats)
            if cols:
                columns = cols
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
            text_mats = parse_materials_from_text(work)
            if text_mats:
                # 纯文本材料：单列
                materials = [{"group": "", "name": m["name"], "amounts": [m.get("amount", "")]} for m in text_mats]
                columns = ["份量"]
            work = re.sub(r"材料[:：][^\n]*", "", work, count=1)

    # 剩余文字当 note
    leftover = clean(work)
    if leftover:
        note_parts.append(leftover)

    note = "\n".join(p for p in note_parts if p).strip()
    return materials, columns, steps, note


# 同物异名词 -> 统一主名。仅做「完整词相等」映射（避免 五花肉/牛五花肉 误合并）。
# 选任一变体都能命中全部；索引里统一用主名。
SYNONYMS = {
    "番茄": "西红柿",
    "生姜": "姜",
    "大蒜": "蒜", "蒜瓣": "蒜", "蒜头": "蒜",
    "香葱": "小葱",
    "马铃薯": "土豆",
    # 碎变体合并（修饰词/量级不同，实际同物）
    "大号鸡蛋": "鸡蛋", "L号鸡蛋": "鸡蛋", "全蛋": "鸡蛋", "全蛋液": "鸡蛋",
    "全脂牛奶": "牛奶",
    "绵白糖": "白糖",
    # 葱：小葱/香葱 是同一物；大葱单独保留（不同食材，不合并）
}

# 香辛料（葱/姜/蒜/香草等增香类）：不算"主料"，找菜推荐里单独归组、垫底，
# 避免霸占蔬菜组前面（用户找菜想的是土豆/西红柿，不是蒜）。
AROMATICS = ("葱", "姜", "蒜", "香菜", "香草", "薄荷", "罗勒", "百里香", "牛至",
             "欧芹", "迷迭香", "茴香", "白芷", "白蔻", "草果", "陈皮", "山奈", "甘草")


def canonical(kw):
    """同义词归一：变体 -> 主名（完整词匹配）。"""
    return SYNONYMS.get(kw, kw)


def normalize_ingredient(name):
    """把一个食材名拆成归一化的候选关键词集合（用于食材反查索引）。

    "五花肉/排骨"      -> ["五花肉", "排骨"]
    "糖(最好是冰糖)"    -> ["糖"]            (括号内备注丢弃, 主名保留)
    "小葱（装饰）"      -> ["小葱"]
    "鸡蛋 + 水"        -> ["鸡蛋", "水"]
    "米醋或柠檬汁"      -> ["米醋", "柠檬汁"]
    "红薯粉条 / 粉丝"   -> ["红薯粉条", "粉丝"]
    变体之间用 / ＋ + 、 或 分隔。同物异名统一到主名（见 SYNONYMS）。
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
        p = canonical(p)   # 同义词归一
        if p not in out:
            out.append(p)
    return out


# 基础调料：默认家里都有，"找菜"不推荐（搜索仍可搜到）。子串匹配。
PANTRY_WORDS = [
    "盐", "糖", "油", "水", "酱油", "醋", "料酒", "黄酒", "米酒", "白酒", "清酒",
    "味醂", "味霖", "胡椒", "花椒", "淀粉", "味精", "鸡精", "鸡粉", "小苏打",
    "泡打粉", "酵母", "香草精", "香草精华", "香油", "八角", "桂皮", "香叶",
    "孜然", "五香粉", "老抽", "生抽", "冰", "开水", "热水", "冷水", "温水",
    "饮用水", "清水", "矿泉水", "室温水", "沸水", "常温水",
]

# 分类规则：按关键词子串判断（顺序敏感，先具体后泛）
CATEGORY_RULES = [
    ("egg_dairy", ["蛋", "奶", "黄油", "芝士", "奶酪", "奶油", "马斯卡彭", "酸奶", "炼乳", "乳"]),
    ("seafood", ["鱼", "虾", "蟹", "鱿", "章鱼", "贝", "蛤", "蚝", "海虹", "扇贝",
                 "墨鱼", "海米", "鳕", "鲈", "龙头"]),
    ("meat", ["牛", "猪", "羊", "鸡", "鸭", "鹅", "五花", "里脊", "排骨", "肉",
              "火腿", "腊肠", "培根", "牛腩", "牛腱", "蹄", "骨"]),
    # 调料酱汁先于水果/主食/蔬菜：避免"白葡萄酒"被当"葡萄"、"辣椒粉"被当"粉"、
    # "花椒/胡椒"被当"椒"(蔬菜)、"小米辣"被当"米"(主食)
    ("seasoning", ["酱", "酒", "甘", "果胶", "藏红花", "香草", "可可", "抹茶", "色",
                   "椒粉", "辣椒粉", "咖喱", "芷", "蔻", "百里香", "薄荷", "牛至", "罗勒", "迷迭香",
                   "花椒", "胡椒", "孜然", "椒盐", "醋", "豆瓣", "小米辣", "小米椒",
                   "芽菜", "豆豉", "泡椒", "鱼露", "南乳", "磨豉"]),
    ("fruit", ["苹果", "香蕉", "橙", "柠檬", "青柠", "莓", "葡萄", "栗子", "芒果",
               "菠萝", "草莓", "牛油果", "金桔", "桃", "枣"]),
    ("grain", ["面", "米", "粉", "饭", "面包", "吐司", "薯", "燕麦", "糯米", "意面", "粉条", "粉丝"]),
    ("veg", ["菜", "葱", "姜", "蒜", "椒", "茄", "瓜", "萝卜", "土豆", "番茄", "西红柿",
             "洋葱", "蘑菇", "香菇", "口蘑", "豆", "笋", "藕", "芹", "菠菜", "南瓜", "山药",
             "胡萝卜", "青豆", "玉米", "花菜", "西兰花", "韭菜", "空心菜", "香芋"]),
]


def is_pantry(kw):
    return any(w in kw for w in PANTRY_WORDS)


def classify(kw):
    for cat, words in CATEGORY_RULES:
        if any(w in kw for w in words):
            return cat
    return "other"


def build_ingredient_index(recipes):
    """构建 食材 -> 菜谱id列表 的倒排索引。

    每条记录：{display, recipes:[...], pantry: bool, cat: 'meat'|'seafood'|...}
    """
    index = {}
    for r in recipes:
        seen_in_recipe = set()
        for m in r["materials"]:
            for kw in normalize_ingredient(m["name"]):
                if not kw or kw in seen_in_recipe:
                    continue
                seen_in_recipe.add(kw)
                e = index.setdefault(kw, {"display": kw, "recipes": []})
                if r["id"] not in e["recipes"]:
                    e["recipes"].append(r["id"])
    # 补 pantry / cat
    for kw, e in index.items():
        e["pantry"] = is_pantry(kw)
        e["cat"] = classify(kw)
        # 香辛料（葱姜蒜/香草）标记：不算主料，找菜推荐里单独归组垫底。
        # 注意：洋葱是主食材，不算香辛料
        e["aromatic"] = any(w in kw for w in AROMATICS) and "洋葱" not in kw
    return index


CATEGORY_LABELS = {
    "meat": "肉禽", "seafood": "海鲜", "egg_dairy": "蛋奶",
    "grain": "主食", "veg": "蔬菜", "fruit": "水果",
    "seasoning": "调料酱汁", "other": "其他",
}


def build_material_categories(recipes):
    """原始材料名 -> 分类（供采购清单按食材类别分组）。
    与 ingredient 索引不同，这里保留原始材料名（如"五花肉/排骨"）。
    基础调料也归类（盐/糖/酱油->seasoning，水->other）。
    """
    out = {}
    for r in recipes:
        for m in r["materials"]:
            raw = m["name"]
            if raw in out:
                continue
            # 用归一化后的首个关键词判断类别
            kws = normalize_ingredient(raw)
            cat = "other"
            if kws:
                k = kws[0]
                # 先按食材类别规则判（黄油→蛋奶、酱油含"油"但应调料，见下）
                cat = classify(k)
                if cat == "other" and is_pantry(k):
                    # 判不出具体类别的基础调料：水/冰归 other，其余归调料
                    if any(w in k for w in ("水", "冰")):
                        cat = "other"
                    else:
                        cat = "seasoning"
            out[raw] = cat
    return out


def parse_reference_chunk(chunk):
    """速查段落 -> 提取其中的表格为结构化数据，其余保留为纯文本。

    返回 {'text': 纯文本, 'tables': [{'caption', 'headers', 'rows'}]}
    """
    work = chunk
    tables = []
    # 逐个抽取 table 环境
    while True:
        tb = work.find("\\begin{table}")
        if tb == -1:
            break
        body, endi = find_env(work, "table", tb)
        if body is None:
            break
        tab, _ = find_env(body, "tabular", 0)
        if tab is not None:
            # 列数
            m = re.match(r"\s*\{([^}]*)\}", tab)
            ncols = _col_count(m.group(1)) if m else 2
            # 去列格式首部
            tab2 = re.sub(r"^\s*\{[^}]*\}", "", tab, count=1)
            # caption
            cap = ""
            cm = re.search(r"\\caption\{([^{}]*)\}", body)
            if cm:
                cap = clean(cm.group(1))
            headers = []
            rows = []
            for raw in re.split(r"\\\\", tab2):
                raw = raw.replace("\\hline", "").strip()
                if not raw:
                    continue
                cells = _split_cells(raw)
                vals = [clean(c) for c in cells]
                # 表头行（含 \textbf 原始）——用原始判断
                if "\\textbf" in raw and not headers:
                    headers = vals
                    continue
                # 跳过可能的"材料/温度/作用"风格表头
                if not headers and vals and vals[0] in ("材料", "温度", "作用", "份量"):
                    headers = vals
                    continue
                rows.append(vals)
            if headers or rows:
                tables.append({"caption": cap, "headers": headers, "rows": rows, "ncols": ncols})
        # 移除这段 table 继续
        work = work[:tb] + work[endi:]
    text = clean(work)
    return {"text": text, "tables": tables}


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
            sections = []
            for (s, sub, chunk) in secs:
                pc = parse_reference_chunk(chunk)
                sections.append({
                    "title": s, "subtitle": sub,
                    "text": pc["text"], "tables": pc["tables"],
                })
            references.append({
                "key": key,
                "name": name,
                "source": relpath,
                "sections": sections,
            })
            continue

        prefer_text = (key == "drinks")
        for (title, sub, chunk) in secs:
            mats, cols, steps, note = parse_recipe_chunk(chunk, prefer_text_materials=prefer_text)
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
                "columns": cols,   # 材料表列名（多配方时 >1）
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
        "ingredientCategories": CATEGORY_LABELS,
        "ingredientSynonyms": SYNONYMS,
        "materialCategories": build_material_categories(recipes),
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
    # 数据质量提示（amounts 是数组，全为空才算"用量为空"）
    no_amt = sum(1 for r in recipes for m in r["materials"] if not any(a for a in m.get("amounts", [])))
    total_m = sum(len(r["materials"]) for r in recipes)
    print("材料条目: %d, 其中用量为空: %d (%.0f%%)" % (
        total_m, no_amt, 100.0 * no_amt / total_m if total_m else 0))
    multi = [r["name"] for r in recipes if len(r.get("columns", [])) > 1]
    if multi:
        print("多列表(多配方): %d 道 -> %s" % (len(multi), ", ".join(multi)))
    no_step = [r["name"] for r in recipes if not r["steps"]]
    if no_step:
        print("无步骤的菜(%d): %s" % (len(no_step), ", ".join(no_step[:10])))


if __name__ == "__main__":
    main()
