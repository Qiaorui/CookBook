# CookBook · 家庭食谱

两件东西共用一份内容：

1. **LaTeX 食谱书**（`main.tex` 等）—— 排版成 PDF。
2. **微信小程序**（`miniprogram/`）—— 浏览菜谱、家人点菜、自动汇总采购清单。

LaTeX 是**唯一数据源**。改菜谱只动 `.tex`，再跑脚本同步给小程序。

> 🚀 **要发布上线？** 看 [DEPLOY.md](DEPLOY.md) —— 云集合、云函数部署、隐私协议、提审的完整清单。

## 从 Overleaf 导入（日常改食谱的推荐流程）

你在 Overleaf 编辑 LaTeX，导出 ZIP 后一条命令导入——**只覆盖 LaTeX 文件，绝不碰小程序/脚本**：

```sh
./import-overleaf.sh ~/Downloads/CookBook.zip    # 直接吃 Overleaf 下载的 zip
# 或已解压的目录:
./import-overleaf.sh /path/to/unzipped/folder
```

它会：定位 LaTeX 根 → 只覆盖 `main.tex/mainmatter/appendix/frontmatter/references.bib/resource` → 跑 `./sync.sh` → **对比菜谱数，骤降会告警**（多半是 `.tex` 结构被改动了）。

> ⚠️ 导入后只是**本地**更新。要让手机上的正式版变化，仍需在开发者工具「上传」+ 公众平台「提审发布」。

## 快速上手：`./sync.sh`

```sh
./sync.sh          # 同步数据 (LaTeX -> 小程序)   ← 最常用
./sync.sh pdf      # 编译 main.pdf
./sync.sh open     # 在微信开发者工具打开小程序
./sync.sh all      # 编译 PDF + 同步数据 + 打开预览
./sync.sh doctor   # 检查环境依赖
```

**改一道菜的流程**：改 `.tex` → `./sync.sh` → 在开发者工具里刷新即可。

## 构建 PDF

需 XeLaTeX（安装 TeX Live / MacTeX；`./sync.sh pdf` 会自动找 MacTeX 路径）。
也可手动：

```sh
xelatex main.tex   # 跑两遍让目录正确
```

## 同步到小程序

```sh
./sync.sh          # 等价于 python3 scripts/parse_tex.py
```

把 `mainmatter/` + `appendix/` 解析成 `miniprogram/data/recipes.js`（同时输出 `recipes.json` 便于调试）。
**改了任何 `.tex` 菜谱后都要重跑这一步**，否则小程序里还是旧内容。

## 日常维护约定

日常**只改 `.tex`**，然后跑上面的脚本同步。解析器依赖固定结构（详见 `CLAUDE.md` 的 Parser contract）：

- 一道菜 = 一个 `\section{菜名}`；同一道菜的多个做法用 `\subsection{做法名}`（会显示成「菜名 · 做法名」）。
- 材料表头固定 `\textbf{材料} & \textbf{份量}`，一行一个食材；份量不知道就留空。
- 步骤用 `enumerate`，子步骤用嵌套 `itemize`/`enumerate`。
- **`%` 开头是注释**，会被丢掉（写 `% 待改`、`% 参考链接` 都不会进小程序）；要写百分号用 `\%`。

## 封面图片

没有照片时，每道菜显示**按菜系配色的渐变封面 + 菜品 emoji**（自动推断，零版权、131 道立刻好看）。

**封面优先级**：app 内上传的照片 > `assets/covers/` 手绘图 > emoji 兜底。

### 添加手绘图（推荐用于统一视觉）

1. 运行 `python3 scripts/list_recipes.py` 看全部 **菜谱 id**（如 `asia-001`）。
2. `python3 scripts/gen_prompts.py` 生成 `assets/covers/PROMPTS.md`（131 条手绘风出图提示词）。
3. 拿去即梦 / Midjourney / DALL·E 生成，**按 id 命名**（如 `asia-001.png`）丢进 `miniprogram/assets/covers/`。
4. `./sync.sh` 自动重建清单 → 重新编译，没图的继续用 emoji 兜底。

> ⚠️ 主包 2MB 上限：单张压到 <30KB；超过约 60 张改用云存储（`utils/photo.js` 填 `CLOUD_ENV`）。

### app 内拍照/替换（已内置）

进详情页点顶部封面 → 拍照 / 相册 / 移除。

**两种存储模式**（在 `miniprogram/utils/cloud.js` 顶部 `CLOUD_ENV` 切换，**照片和心愿单共用**）：

| 模式 | `CLOUD_ENV` | 图片存哪 | 映射/心愿存哪 | 家人共享 |
|---|---|---|---|---|
| 本机（默认） | `''` | 本机 `USER_DATA_PATH/covers` | 本地 storage | ❌ |
| 云（推荐） | 你的云环境 ID | 微信云存储(CDN) | **云数据库 `covers` + `wishes` 集合** | ✅ |

**开启云同步的步骤**：

1. 用自己的 AppID（替换 `project.config.json` 的 `touristappid`），在开发者工具里开通「云开发」。
2. 云开发控制台 → 数据库 → 新建四个集合：**`covers`**（封面映射）、**`wishes`**（心愿单）、**`tables`**（桌子）、**`table_items`**（每桌菜品），权限都设「所有用户可读写 / 自定义 `{"read":true,"write":true}`」。
3. 把环境 ID 填进 `utils/cloud.js` 的 `CLOUD_ENV`。
4. 重新编译。之后：照片上传→云存储+`covers`；心愿单→`wishes`；点菜/聚餐→`tables`+`table_items`（点菜页实时 `watch`）。启动时 `app.cloudReady` 以云端为准拉全量到本地缓存。

### 白名单授权（门禁）

发布给家人/朋友前建议启用：只有经你审批的微信才能使用。

1. 云开发 → 数据库 → 新建 **`users`** 集合，权限设「**自定义安全规则 `{"read":false,"write":false}`**」——客户端碰不到，只有云函数能读写。
2. 部署两个云函数：`cloudfunctions/login`、`cloudfunctions/admin`（右键 →「**上传并部署：云端安装依赖**」）。
3. 你自己第一次进小程序，会在 `users` 里生成一条记录，复制它的 `_openid`。
4. 把 openid 填进**两个**云函数里的 `ADMIN_OPENIDS`（保持一致），重新部署。
5. 之后：陌生人打开 → 填「称呼/备注」申请 → 你在首页右上「管理」审批 → 通过后对方可进入使用。

> 此为「门禁级」：未授权者进不了 UI，但懂技术者理论上能绕过前端直连数据库。要做到「堡垒级」需所有数据读写都改走云函数。







## 运行小程序

1. 用 **微信开发者工具** 打开 `miniprogram/` 目录。
2. 用 `游客 AppID` 即可预览；正式上线再换成自己的 AppID（改 `project.config.json`）。

四个页面（底部 Tab），两条流：

| 页面 | 场景 | 作用 |
|---|---|---|
| 菜谱 | 读 | 纯浏览：按菜系筛选 + 搜菜名/食材，点进详情看做法 |
| 找菜 | 读 | **食材反查**：勾选手头有的食材（土豆、鸡蛋…），列出能做的菜，显示命中几样、还差什么 |
| 详情 | 共用 | 材料表（可复制）+ 编号步骤 + 子步骤 + 备注。按钮随来源变：从菜谱来=「加入点菜」，从点菜来=「已点·移除」 |
| 速查 | 读 | 酱汁腌料、奶酪、厨房小技巧 |
| 点菜 | 选 | 独立点菜屏，分段【已点】【心愿单】：已点=从菜单挑的菜；心愿单=自由写"想吃但菜单没有的"（可备注、标记已做、删除） |
| 采购 | 选 | 把点菜清单里的食材按菜系分组、可折叠；支持逐项勾选 / 整组全选 / 一键取消已购，进度条显示完成度，可复制带 ☑ 的清单 |

**读 vs 选**：菜谱 tab 是"这道菜怎么做"，点菜 tab 是"这顿/这周吃什么"。两个场景靠入口自然分流，不需要登录选身份；想"边点菜边看做法"就是点菜屏里点开某道菜进详情。

## 目录

```
CookBook/
├── sync.sh                     # 一键脚本 (同步 / pdf / open / all / doctor)
├── main.tex / frontmatter/ / mainmatter/ / appendix/  # LaTeX 书 = 数据源
├── scripts/
│   ├── parse_tex.py            # .tex → miniprogram/data/recipes.js
│   ├── build_covers.py         # 扫描 assets/covers → index.js 清单
│   ├── gen_prompts.py          # 生成手绘图出图提示词 PROMPTS.md
│   ├── gen_tab_icons.py        # 生成底部 tab 图标（81px PNG，两态）
│   └── list_recipes.py         # 打印菜谱 id + 菜名（给图命名用）
└── miniprogram/                # 微信小程序
    ├── app.js / app.json / app.wxss / project.config.json
    ├── data/recipes.js         # 脚本生成，勿手改
    ├── utils/store.js          # 点菜/采购的本地存储 + 合并逻辑
    ├── utils/theme.js          # 菜系配色 + 菜品 emoji 推断（默认封面）
    ├── utils/photo.js          # 封面照片：拍照/相册/替换/移除 + 云存储
    └── pages/{index,finder,reference,wishlist,shopping,recipe}/
```

## 已知待办

- 部分菜谱「份量」在源文件里为空（约 38% 食材条目），做采购清单时用量不全。可在 `.tex` 补全后重跑脚本。
- `顺德炸牛奶` 源文件只有材料表、没有步骤。
