# 两个市场的独立 API 采样

双击「运行采集.command」，或在 Mac 终端运行以下命令。输入 OpenAI API Key 后按回车，输入时不回显。仅在内存中使用，不要把 Key 写入命令、题库或聊天。

```sh
cd /Users/wego/Documents/hynote-web-todo/aeo
caffeinate -i python3 -B collect.py
```

- 只请求 https://api.openai.com/v1/responses 。模型 gpt-6-luna，推理 medium。每题仅发送英文原题。30 道学习、20 道办公，三轮独立打乱，90 + 60 = 150 次计费请求。每次都从空上下文开始，独立请求仍可能输出相同答案。
- 使用美国搜索位置提示，模型自行决定是否搜索，external_web_access=false 仅用索引缓存。未检索的回答也保留。搜索与模型 token 可能分别计费。API 结果与 ChatGPT 客户端分开分析。
- 输出在 runs/luna-us-v2-01/。raw 保存每次请求与原始响应，answers、answers-s2、answers-s3 保存正文，citations 保存回答引用和搜索操作，index.csv 汇总实际模型、时间、用量和摘要哈希。manifest.json 锁定问题和配置。历史 Limelit 和浏览器样本均不混入。
- 中断后运行原命令会跳过已成功的请求。超时或错误会停止当次运行。检查 attempts/ 记录和 API 账单后，确认需要补发再执行 python3 collect.py --retry。没有自动重发，避免重复扣费。保持 Mac 联网且不要合盖。
- python3 collect.py --dry-run 不调用 API。--limit 1 只新增一次请求，之后运行默认命令即可续跑。--limit 0 可以离线重建索引。下次复测使用 --run luna-us-v2-02。

V1 结果保留在 runs/luna-us-01/。V2 使用 prompts-v2.md，每类最多 5 题。旧版和新版之间仅按 V1 编号和原题文本匹配同题，不按新版题号直接比较。
# aeo-tracking
