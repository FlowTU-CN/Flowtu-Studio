#!/bin/bash
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
fail() { printf 'FlowTU Studio 0.9 启动失败。%s\n' "$1" >&2; exit 1; }
trap 'fail "请完整解压到可写目录，确认保留了文件权限和符号链接。"' ERR
cd "$(dirname "$0")"
ROOT="$(pwd -P)"
if [[ "$(uname -sm)" != 'Darwin arm64' ]]; then
    fail '启动器需要 Apple 芯片 Mac。请使用原生终端，其他平台可在 Studio 目录自行构建。'
fi
PORT=4195
case "$*" in
    --prepare|'') ;;
    --verify) PORT=4197 ;;
    *) fail '可选参数为 --prepare 或 --verify。' ;;
esac
RUNTIME="$ROOT/Runtime"
LOCAL="$RUNTIME/home"
ANALYSIS="$LOCAL/.config/flowtu-workbench/analysis"
[[ -x "$RUNTIME/node" && -x "$RUNTIME/python/bin/python3.12" ]] || fail '缺少随包提供的 Node 或 Python，或文件不可执行。'
[[ -f Studio/dist/index.html && -f Studio/dist/community.html && -f Studio/node_modules/vite/bin/vite.js ]] || fail '预构建网页或依赖不完整。'
[[ -w "$ANALYSIS" && -w Studio/public && -w Studio/node_modules ]] || fail '请将文件夹移到可写磁盘再启动。'
# Regenerate absolute Python paths only on the receiving machine, including after a move.
for component in beat-calibrate chord-analysis; do
    venv="$ANALYSIS/$component/macos-local"
    [[ -d "$venv/lib/python3.12/site-packages" ]] || fail "缺少本机分析依赖 $component。"
    mkdir -p "$venv/bin"
    ln -sfn "$RUNTIME/python/bin/python3.12" "$venv/bin/python3.12"
    ln -sfn python3.12 "$venv/bin/python3"
    ln -sfn python3.12 "$venv/bin/python"
    printf 'home = %s\ninclude-system-site-packages = false\nversion = 3.12.16\n' "$RUNTIME/python/bin" > "$venv/pyvenv.cfg"
done
for component in beat-calibrate chord-analysis dettato; do
    [[ -x "$ANALYSIS/$component/venv/bin/python" ]] || fail "分析组件 $component 的符号链接缺失，请重新解压。"
done
if [[ "$*" == --prepare ]]; then exit 0; fi
cd "$ROOT/Studio"
ADDR="http://127.0.0.1:$PORT"
URL="$ADDR/?example=night&score=arrange"
if /usr/sbin/lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "端口 $PORT 已占用。请先关闭此前启动的本机预览，或回到已打开的窗口。"
fi
printf 'FlowTU Studio 0.9 · 本机工作台\n%s\n请保留此窗口，按 Control + C 可停止。\n' "$URL"
if [[ "$PORT" == 4195 ]]; then
    owner=$$
    (
        for n in {1..60}; do
            kill -0 "$owner" 2>/dev/null || exit 0
            if curl -q --noproxy '*' -fsS --max-time 1 "$ADDR/api/flowtu/analysis/status" 2>/dev/null | grep -q '"chord-analysis"'; then
                open "$URL" || echo "请手动打开 $URL"
                exit 0
            fi
            sleep 0.5
        done
        echo "启动时间较长，请稍后手动打开 $URL"
    ) &
fi
# Do not pass the launch shell's credentials, profile, Node options or proxy settings.
exec /usr/bin/env -i HOME="$LOCAL" PATH="$RUNTIME:$RUNTIME/python/bin:$PATH" LANG=en_US.UTF-8 \
    PYTHONDONTWRITEBYTECODE=1 "$RUNTIME/node" node_modules/vite/bin/vite.js preview \
    --config flowtu.vite.config.ts --host 127.0.0.1 --port "$PORT" --strictPort
