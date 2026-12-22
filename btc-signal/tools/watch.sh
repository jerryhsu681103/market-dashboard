#!/usr/bin/env bash
# 美股時段（紐約 09:25–16:10）內連續執行，每 5 分鐘檢查一次；其他時間只檢查一次就結束。
set -u
M=/tmp/m; K=/tmp/k; EVERY=${EVERY:-300}; MAX=${MAX:-19800}; T0=$(date +%s)     # 單次最多跑 5.5 小時，之後交棒給下一個
URL="https://x-access-token:${TOKEN}@github.com/${REPO}.git"
mkdir -p $M $K
git fetch -q --depth=1 origin monitor-state 2>/dev/null && git show FETCH_HEAD:state.json > $M/state.json
grep -v USDT btc-signal/monitor.txt > /tmp/list.txt
ny() { TZ=America/New_York date "+%u %-H %-M" | awk '{print ($1<=5) ? $2*60+$3 : -1}'; }      # 週末回傳 -1

save() {
  cmp -s $M/state.json $M/saved.json && return
  rm -rf $M/g && mkdir $M/g && cp $M/state.json $M/g/ && ( cd $M/g && git init -q -b monitor-state && git config user.name signal-bot && git config user.email actions@users.noreply.github.com \
    && git add state.json && git commit -q -m state && git push -q -f "$URL" monitor-state 2>/dev/null ) && cp $M/state.json $M/saved.json || echo "狀態儲存失敗，下一輪再試"
}
check() {      # $1 = 1 時連股票一起檢查
  echo "--- $(TZ=Asia/Taipei date '+%F %T') 台北"
  rm -f $K/*.json
  [ "$1" = 1 ] && { python btc-signal/tools/build_kdata.py $K /tmp/list.txt || true; }
  STOCKS=$1 node btc-signal/tools/monitor.mjs $K $M/state.json || echo "這一輪檢查失敗"
  save
}

N=$(ny)
if [ "$N" -lt 480 ] || [ "$N" -ge 970 ]; then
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
