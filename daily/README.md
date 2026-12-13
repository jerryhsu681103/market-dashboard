# 每日市場看板

網址：https://jerryhsu681103.github.io/market-dashboard/daily/

| 檔案 | 用途 | 更新方式 |
|---|---|---|
| `build_board.py` | 抓行情（Yahoo）、恐慌燈號指標（fear-signal）、經濟日曆（TradingView／金十／富途）、新聞 | GitHub Actions `daily-board`：台北 週一～六 07:10、週一～五 13:45 |
| `data/board.json` | 上述程式的輸出 | 自動 |
| `data/analysis.json` | 一句話、警示卡、局勢、AI 動態、財經重點、當日市場分析、本週核對過的日曆 | Claude 排程任務每天早上撰寫 |

富途日曆若顯示 0 筆：到 Settings → Secrets → Actions 新增 `MOOMOO_TOKEN`（moomoo OpenAPI 的 Access Token）。
