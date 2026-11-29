#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成「手绘风成品图」的逐菜出图提示词 (PROMPTS.md)。

设计要点：
- 每个菜一个可整段复制的 block：文件命名 + 成品视觉要点 + 关键材料 + 做法简摘
- 从材料/步骤里自动提炼「成品视觉」线索（颜色、形态、容器、摆盘），而非硬贴步骤
- 顶部给「风格锚定语」，在同一个 ChatGPT 对话里连续生成，降低风格漂移

用法: python3 scripts/gen_prompts.py
输出: miniprogram/assets/covers/PROMPTS.md
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "miniprogram", "data", "recipes.json")
OUT = os.path.join(ROOT, "miniprogram", "assets", "covers", "PROMPTS.md")

# 统一画风（每道菜都追加）
STYLE = ("手绘食物插画，温暖的水彩+干净线条，柔和暖色调，白色或浅米色背景，"
         "单一菜品居中特写（俯视或 45° 视角），有手绘质感但写实还原食材与成品，"
         "方形 1:1，画面中不要任何文字")

# 负向
NEG = "写实照片、文字、水印、签名、logo、边框、杂乱背景、多个菜品、人物、餐具广告感"

# 按品类给额外视觉线索
CAT_HINT = {
    "亚洲餐": "中式家常菜，装在中式白瓷盘或砂锅里，酱色/红亮/油润，撒葱花或芝麻点缀",
    "西餐": "西式摆盘，简约白盘，注意酱汁淋面与配菜摆盘",
    "烘培 & 甜品": "烘焙甜点/面包，放在木质台面或白色小碟上，注意酥皮层次/奶油裱花/糖粉"  ,
    "饮品": "饮品装在玻璃杯中，冰块与装饰点缀，液体通透",
}

# 关键词 -> 视觉线索（从菜名/材料/步骤里提取，辅助模型理解成品）
VISUAL_RULES = [
    (r"红烧|卤|酱|焖|炖|东坡|扣肉|糖醋|锅包|可乐", "红亮/深褐的酱色，油润有光泽"),
    (r"清蒸|白灼|水煮|蒸", "本色清淡，表面有汤汁与葱姜点缀"),
    (r"炸|酥|脆|天妇罗|炸鸡|锅包|糖醋里脊", "金黄酥脆外壳，酥脆质感"),
    (r"炒饭|盖饭|烩饭|risotto|Paella|煲仔饭", "米饭颗粒分明/盛在盘或锅中，配菜色彩丰富"),
    (r"面|粉|拉面|意面|担担", "面条盘绕，浇头/汤汁在上，点缀葱花/青菜"),
    (r"汤|煲|炖汤|羹", "汤汁盛在汤碗/砂锅中，可见主要食材"),
    (r"蛋糕|戚风|慕斯|芝士|提拉米苏|布丁|舒芙蕾", "蛋糕切面/整体，奶油裱花，可撒糖粉或点缀水果"),
    (r"蛋糕|戚风", "蓬松蛋糕体，考虑切一块展示内部组织"),
    (r"面包|吐司|法棍|欧包|贝果|可颂|菠萝包", "面包表皮金黄，考虑掰开展示气孔/层次"),
    (r"饼干|曲奇|酥|塔|派|千层|司康", "层次分明，酥脆质感，表面有装饰"),
    (r"冰淇淋|雪糕|冰沙|sorbet|Sorbete", "冰淇淋球/冰沙，装在杯中，点缀薄荷或水果"),
    (r"沙拉", "新鲜蔬菜色彩丰富，清爽摆盘"),
    (r"披萨|pizza", "披萨整张俯视，芝士拉丝，配料均匀"),
    (r"红酒|鸡尾|Mojito|Sangria|Pimm|热红酒", "饮品装在玻璃杯中，色彩通透，有装饰"),
]

# 装饰/量词等噪声，剔除出"关键材料"
NOISE = re.compile(r"装饰|可选|适量|少量|最好|配色|建议|切.*用|用于")


def pick_visual(name, materials, steps):
    # 1) 先只从「菜名」匹配（最可信，避免步骤噪声误判）
    for pat, hint in VISUAL_RULES:
        if re.search(pat, name, re.I):
            return hint
    # 2) 菜名没命中，再看材料（中等可信）
    mat_blob = " ".join(materials)
    for pat, hint in VISUAL_RULES:
        if re.search(pat, mat_blob, re.I):
            return hint
    # 3) 最后才看步骤（弱）
    step_blob = " ".join(s[:30] for s in steps[:2])
    for pat, hint in VISUAL_RULES:
        if re.search(pat, step_blob, re.I):
            return hint
    return "还原成品外观与配料"


def key_materials(materials, limit=6):
    """取材料名（去括号备注、去噪声），挑前若干代表性食材。"""
    out = []
    for m in materials:
        nm = re.sub(r"[（(][^）)]*[）)]", "", m["name"]).strip()
        if not nm or NOISE.search(nm):
            continue
        out.append(nm)
        if len(out) >= limit:
            break
    return "、".join(out)


def brief_steps(steps, limit=3, maxlen=40):
    out = []
    for s in steps[:limit]:
        t = s["text"].strip()
        if not t:
            continue
        out.append(t[:maxlen] + ("…" if len(t) > maxlen else ""))
    return out


def main():
    with open(DATA, encoding="utf-8") as f:
        d = json.load(f)

    L = []
    L.append("# 手绘成品图 · 逐菜出图提示词\n\n")
    L.append("> 由 `scripts/gen_prompts.py` 生成。每道菜一个 block，整段复制到 ChatGPT 即可。\n")
    L.append("> 出图后按 **id 命名**（如 `asia-001.png`）放进 `miniprogram/assets/covers/`，跑 `./sync.sh` 生效。\n")
    L.append("> 建议单张压到 <30KB（WebP 300×300）。\n\n")

    L.append("## ⚠️ 使用建议（重要，先看）\n\n")
    L.append("1. **在同一个对话里连续出图**：先发第一道菜，定下画风；之后每道都加一句「保持和上一张完全相同的画风/线条/配色/背景」。\n")
    L.append("2. **先试 5-10 张**，确认风格稳定、食物形态对，再批量出剩下的。\n")
    L.append("3. **画风锚定语**（每张都可带上）：\n\n```\n")
    L.append(STYLE + "\n```\n\n")
    L.append("4. **负向**（如模型支持）：\n\n```\n" + NEG + "\n```\n\n")
    L.append("---\n\n")

    L.append("## 逐菜提示词\n\n")
    for r in d["recipes"]:
        nm = r["name"] + ("（%s）" % r["variant"] if r.get("variant") else "")
        mats = [m["name"] for m in r["materials"]]
        steps = [s["text"] for s in r["steps"]]
        visual = pick_visual(r["name"], mats, steps)
        km = key_materials(r["materials"])
        cat_hint = CAT_HINT.get(r["categoryName"], "")
        bs = brief_steps(r["steps"])

        L.append("### `%s` %s\n\n" % (r["id"], nm))
        L.append("**成品视觉**：%s\n\n" % visual)
        if km:
            L.append("**关键材料**：%s\n\n" % km)
        if bs:
            L.append("**工艺要点**：%s\n\n" % "；".join(bs))
        # 可直接复制的整段提示词
        prompt_parts = [nm.split("/")[0].strip(), visual]
        if cat_hint:
            prompt_parts.append(cat_hint)
        prompt_parts.append(STYLE)
        L.append("**▶ 复制这段**：\n\n```\n%s\n```\n\n" % "，".join(p for p in prompt_parts if p))

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.writelines(L)
    print("已生成 %s（%d 道菜）" % (os.path.relpath(OUT, ROOT), len(d["recipes"])))


if __name__ == "__main__":
    main()
