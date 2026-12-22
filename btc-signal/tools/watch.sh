#!/usr/bin/env bash
# 紐約 07:30–16:10 內連續執行，每 5 分鐘檢查一次（09:25 起含股票）；其他時間只檢查一次就結束。
# 每輪把結果推到 live 分支的 live.json，網頁每 5 分鐘讀一次。
set -u
M=/tmp/m; K=/tmp/k; EVERY=${EVERY:-300}; MAX=${MAX:-19800}; T0=$(date +%s)     # 單次最多跑 5.5 小時，之後交棒給下一個
URL="https://x-access-token:${TOKEN}@github.com/${REPO}.git"
mkdir -p $M $K
git fetch -q --depth=1 origin monitor-state 2>/dev/null && git show FETCH_HEAD:state.json > $M/state.json
git fetch -q --depth=1 origin live 2>/dev/null && git show FETCH_HEAD:live.json > $M/live.json
grep -v USDT btc-signal/monitor.txt > /tmp/list.txt
ny() { TZ=America/New_York date "+%u %-H %-M" | awk '{print ($1<=5) ? $2*60+$3 : -1}'; }      # 週末回傳 -1

push() {      # $1 = 檔名、$2 = 分支；只留最新一版，不讓專案變大
  cmp -s $M/$1 $M/saved-$1 && return
  rm -rf $M/g && mkdir $M/g && cp $M/$1 $M/g/ && ( cd $M/g && git init -q -b $2 && git config user.name signal-bot && git config user.email actions@users.noreply.github.com \
    && git add $1 && git commit -q -m $2 && git push -q -f "$URL" $2 2>/dev/null ) && cp $M/$1 $M/saved-$1 || echo "$1 儲存失敗，下一輪再試"
}
check() {      # $1 = 1 時連股票一起檢查
  echo "--- $(TZ=Asia/Taipei date '+%F %T') 台北"
  rm -f $K/*.json
  [ "$1" = 1 ] && { python btc-signal/tools/build_kdata.py $K /tmp/list.txt || true; }
  STOCKS=$1 node btc-signal/tools/monitor.mjs $K $M/state.json $M/live.json || echo "這一輪檢查失敗"
  push state.json monitor-state; [ -f $M/live.json ] && push live.json live
}

N=$(ny)
if [ "$N" -lt 450 ] || [ "$N" -ge 970 ]; then
  [ "${EVENT:-}" = schedule ] && check 0 || check 1
  exit 0
fi
while :; do
  N=$(ny); S=$(date +%s)
  [ "$N" -ge 970 ] || [ "$N" -lt 0 ] && { echo "美股收盤，結束"; exit 0; }
  if [ $((S - T0)) -ge "$MAX" ]; then
    echo "交棒給下一個執行"
    curl -sf -X POST -H "Authorization: Bearer $TOKEN" "https://api.github.com/repos/$REPO/actions/workflows/signal-monitor.yml/dispatches" -d '{"ref":"main"}' || echo "交棒失敗，改由排程接手"
    exit 0
  fi
  if [ "$N" -ge 565 ]; then check 1; else check 0; fi      # 09:25 前先只看比特幣
  W=$((EVERY - ($(date +%s) - S))); [ $W -gt 0 ] && sleep $W
done
