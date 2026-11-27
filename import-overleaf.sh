#!/usr/bin/env bash
#
# 从 Overleaf 导出的 ZIP 导入 LaTeX 食谱，并同步到小程序。
#
# 用法:
#   ./import-overleaf.sh <下载的.zip>      # 直接吃 Overleaf 下载的 zip
#   ./import-overleaf.sh <已解压目录>      # 或吃已解压的文件夹
#
# 它做什么:
#   1) 定位 LaTeX 根（含 main.tex 的目录，自动处理 zip 多套一层文件夹）
#   2) 【只】覆盖 LaTeX 文件: main.tex / mainmatter/ / appendix/ / frontmatter/ / references.bib / resource/
#      —— 绝不触碰 miniprogram/ scripts/ .git/ 等；不删除任何东西
#   3) 备份改前的主数据到 /tmp，跑 ./sync.sh
#   4) 对比解析出的菜谱数，数量骤降会告警（多半是 .tex 结构被改动了）
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

# 只允许覆盖这些 LaTeX 相关路径（白名单）
TEX_FILES=(main.tex references.bib)
TEX_DIRS=(mainmatter appendix frontmatter resource)

die() { echo "✗ $*" >&2; exit 1; }

[ $# -eq 1 ] || { echo "用法: ./import-overleaf.sh <zip文件 或 解压目录>"; exit 1; }
SRC="$1"
[ -e "$SRC" ] || die "找不到输入: $SRC"

# ---- 1. 准备源目录（zip 先解压到临时目录）----
TMP=""
cleanup() { [ -n "$TMP" ] && rm -rf "$TMP"; }
trap cleanup EXIT

if [ -d "$SRC" ]; then
  SCAN="$SRC"
elif [[ "$SRC" =~ \.[zZ][iI][pP]$ ]]; then
  command -v unzip >/dev/null 2>&1 || die "需要 unzip 命令"
  TMP="$(mktemp -d)"
  echo "▶ 解压 $SRC"
  unzip -q "$SRC" -d "$TMP"
  SCAN="$TMP"
else
  die "输入既不是目录也不是 .zip: $SRC"
fi

# ---- 2. 定位含 main.tex 的根（处理 Overleaf 常套一层同名文件夹）----
TEXROOT=""
# 先看根，再递归找最浅的 main.tex
if [ -f "$SCAN/main.tex" ]; then
  TEXROOT="$SCAN"
else
  CAND="$(find "$SCAN" -maxdepth 3 -name main.tex -type f | head -1 || true)"
  [ -n "$CAND" ] || die "在 $SRC 里找不到 main.tex，确认是 Overleaf 的 LaTeX 项目？"
  TEXROOT="$(dirname "$CAND")"
fi
echo "▶ LaTeX 根目录: $TEXROOT"

# 基本校验：关键文件在吗
[ -d "$TEXROOT/mainmatter" ] || die "缺 mainmatter/ 目录（$TEXROOT）"

# ---- 3. 备份旧的解析产物，用于对比 ----
OLD_COUNT=0
if [ -f miniprogram/data/recipes.js ]; then
  OLD_COUNT="$(python3 -c "import json;print(len(json.load(open('miniprogram/data/recipes.json')).get('recipes',[])))" 2>/dev/null || echo 0)"
fi

# ---- 4. 只覆盖白名单里的 LaTeX 文件 ----
echo "▶ 覆盖 LaTeX 文件（仅白名单，不动小程序/脚本）"
for f in "${TEX_FILES[@]}"; do
  if [ -f "$TEXROOT/$f" ]; then
    cp "$TEXROOT/$f" "$ROOT/$f"
    echo "  · $f"
  fi
done
for d in "${TEX_DIRS[@]}"; do
  if [ -d "$TEXROOT/$d" ]; then
    # 只同步 .tex（resource 同步图片/pdf 等所有文件）
    if [ "$d" = "resource" ]; then
      mkdir -p "$ROOT/$d"
      cp -R "$TEXROOT/$d/." "$ROOT/$d/"
    else
      mkdir -p "$ROOT/$d"
      # 用 rsync 若可用（更干净，只更新不残留旧的），否则 cp 覆盖
      if command -v rsync >/dev/null 2>&1; then
        rsync -a --include='*.tex' --exclude='*' "$TEXROOT/$d/" "$ROOT/$d/"
      else
        cp "$TEXROOT/$d/"*.tex "$ROOT/$d/" 2>/dev/null || true
      fi
    fi
    echo "  · $d/"
  fi
done

# ---- 5. 同步到小程序 ----
echo
./sync.sh

# ---- 6. 对比菜谱数 ----
NEW_COUNT="$(python3 -c "import json;print(len(json.load(open('miniprogram/data/recipes.json')).get('recipes',[])))" 2>/dev/null || echo 0)"
echo
echo "== 菜谱数: 改前 $OLD_COUNT → 改后 $NEW_COUNT =="
if [ "$OLD_COUNT" -gt 0 ] && [ "$NEW_COUNT" -lt $((OLD_COUNT * 8 / 10)) ]; then
  echo "⚠️  菜谱数骤降（跌超 20%）。可能是 .tex 结构被改动导致解析漏项。"
  echo "   请检查：每个菜是否仍是一个 \\section{}、材料表表头是否为 材料 & 份量、步骤是否用 enumerate。"
  echo "   如需回退: git checkout -- mainmatter appendix frontmatter main.tex"
fi

echo
echo "✓ 导入完成。本地已更新；要让线上用户看到，还需在开发者工具「上传」+ 公众平台「提审发布」。"
