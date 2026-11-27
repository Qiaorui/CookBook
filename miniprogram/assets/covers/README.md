# 封面手绘图（可选）

把你的手绘图 / AI 生成图 / 实拍图放这个目录，**按菜谱 id 命名**即可自动生效，无需改代码。

## 命名规则

文件名 = 菜谱 id + 扩展名，支持 `.png` `.jpg` `.jpeg` `.webp`：

```
asia-001.png      # 红烧肉/排骨 · 传统做法
asia-002.png      # 红烧肉/排骨 · 创新做法
western-001.png   # 油炸小鱿鱼
baking-001.png    # 法式千层酥皮
drinks-001.png    # 圣诞热红酒
```

菜谱 id 列表见 `miniprogram/data/recipes.json` 的 `id` 字段，或运行 `python3 scripts/list_recipes.py` 打印全部 id 与菜名。

## 生效流程

1. 把图片丢进本目录（按 id 命名）。
2. 运行 `./sync.sh`（会自动重建 `index.js` 清单）。
3. 重新编译小程序 → 没图的菜继续用 emoji 兜底，有图的显示你的手绘图。

**优先级**：app 内上传的照片（`utils/photo.js`） > 本目录手绘图 > emoji 兜底。

## ⚠️ 包体大小

小程序**主包上限 2MB**。手绘图建议：
- 单张压到 **< 30KB**（WebP / 压缩 PNG，尺寸 300×300 足够列表缩略图）；
- 131 张全放主包会超限——超过约 60 张时，改用**微信云存储**（在 `utils/photo.js` 填 `CLOUD_ENV`），或拆子包。

## 出图提示词

`PROMPTS.md` 里已按 131 道菜生成好手绘风提示词，拿去即梦 / Midjourney / DALL·E 批量生成即可。
