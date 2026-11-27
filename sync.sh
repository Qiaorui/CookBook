#!/usr/bin/env bash
#
# 食谱一键工具 —— 改完 .tex 后同步到小程序 / 编译 PDF / 打开预览
#
# 用法:
#   ./sync.sh            同步数据(LaTeX -> miniprogram/data)  [最常用]
#   ./sync.sh pdf        编译 PDF (xelatex 跑两遍)
#   ./sync.sh open       在微信开发者工具里打开小程序
#   ./sync.sh all        pdf + 同步数据 + 打开预览
#   ./sync.sh doctor     检查环境依赖
#
# 改菜谱的日常流程: 改 .tex -> ./sync.sh (数据已更新) -> 在工具里刷新
# 想一气呵成看效果:  改 .tex -> ./sync.sh all
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

# ---- 工具定位 (含 MacTeX 常见路径兜底) ----
find_xelatex() {
  if command -v xelatex >/dev/null 2>&1; then
    command -v xelatex
    return 0
  fi
  local candidates=(
    "/Library/TeX/texbin/xelatex"
    "/usr/local/texlive/2025/bin/universal-darwin/xelatex"
    "/usr/local/texlive/2024/bin/universal-darwin/xelatex"
    "/opt/homebrew/bin/xelatex"
    "$HOME/.TinyTeX/bin/universal-darwin/xelatex"
  )
  local c
  for c in "${candidates[@]}"; do
    [ -x "$c" ] && { echo "$c"; return 0; }
  done
  return 1
}

DEVTOOLS_CLI="/Applications/wechatwebdevtools.app/Contents/MacOS/cli"

# ---- 子命令 ----
cmd_parse() {
  echo "▶ 同步数据: LaTeX -> miniprogram/data"
  python3 scripts/parse_tex.py
  echo "▶ 扫描封面图: assets/covers -> index.js"
  python3 scripts/build_covers.py
  echo "▶ 生成出图提示词: assets/covers/PROMPTS.md"
  python3 scripts/gen_prompts.py
}

cmd_pdf() {
  local xe
  if ! xe="$(find_xelatex)"; then
    echo "✗ 找不到 xelatex。请先安装 TeX Live / MacTeX，或 cargo install tinytex。"
    echo "  (只做小程序同步的话, 不装也能用: ./sync.sh)"
    return 1
  fi
  echo "▶ 编译 PDF (xelatex x2, 使用 $xe)"
  "$xe" -interaction=nonstopmode -halt-on-error main.tex >/dev/null
  "$xe" -interaction=nonstopmode -halt-on-error main.tex >/dev/null
  echo "✓ 生成 main.pdf"
}

cmd_open() {
  if [ ! -x "$DEVTOOLS_CLI" ]; then
    echo "✗ 未找到微信开发者工具: $DEVTOOLS_CLI"
    echo "  请先安装微信开发者工具，或手动打开 miniprogram/ 目录。"
    return 1
  fi
  echo "▶ 在微信开发者工具打开 miniprogram/"
  # 服务端口已开启时直接 open; 若被禁用会弹 y/N, 自动应答 y
  echo "y" | "$DEVTOOLS_CLI" open --project "$ROOT/miniprogram" 2>&1 | tail -3
}

cmd_doctor() {
  echo "== 环境检查 =="
  printf '  python3 : '; command -v python3 || echo "缺失 ✗"
  printf '  xelatex : '; find_xelatex || echo "未找到 (仅影响 PDF, 不影响小程序)"
  printf '  devtools: '; [ -x "$DEVTOOLS_CLI" ] && echo "ok" || echo "缺失 ✗"
  echo "== 数据 =="
  [ -f miniprogram/data/recipes.js ] && \
    echo "  recipes.js 存在 ($(wc -c < miniprogram/data/recipes.js | tr -d ' ') 字节)" || \
    echo "  recipes.js 缺失, 先跑 ./sync.sh"
}

usage() {
  cat <<'EOF'
食谱一键工具 —— 改完 .tex 后同步到小程序 / 编译 PDF / 打开预览

用法:
  ./sync.sh            同步数据 (LaTeX -> miniprogram/data)   [最常用]
  ./sync.sh pdf        编译 PDF (xelatex 跑两遍)
  ./sync.sh open       在微信开发者工具里打开小程序
  ./sync.sh all        pdf + 同步数据 + 打开预览
  ./sync.sh doctor     检查环境依赖

日常: 改 .tex -> ./sync.sh -> 在开发者工具里刷新
一气呵成: 改 .tex -> ./sync.sh all
EOF
}

case "${1:-parse}" in
  parse|sync)  cmd_parse ;;
  pdf)         cmd_pdf ;;
  open)        cmd_open ;;
  all)         cmd_pdf && cmd_parse && cmd_open ;;
  doctor)      cmd_doctor ;;
  -h|--help|help) usage ;;
  *) echo "未知命令: $1"; echo; usage; exit 1 ;;
esac
