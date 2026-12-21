# 管材尺寸数据来源

| 标准 | 用途 | 来源 | 核对方式 |
|---|---|---|---|
| TIS 17-2561 (มอก. 17-2561) | 泰国 PVC 硬管（饮用水），PVC 5/7/8.5/10.5/13.5 | https://www.tisi.go.th/data/standard/fulltext/TIS-17-2561m.pdf 第 3 页 ตารางที่ 2 | 2026-12-21 下载官方 PDF，pdftoppm 渲染页面逐格核对 |
| TIS 17-2532 | 旧版（Class 5/8.5/13.5），2019 被 17-2561 取代 | https://tvtpipe.com/en/difference-between-tis-17-2532-and-tis-17-2561/ | 仅用于说明等级差异 |
| ASTM D1785 | 美标 Sch 40/80 PVC 管 | https://www.engineeringtoolbox.com/pvc-cpvc-pipes-dimensions-d_795.html（正式文本 ASTM D1785-26 付费） | 与 Wavin / Charlotte Pipe 数据表交叉一致 |
| ASTM D2241 | 美标 SDR 系列（SDR 13.5/17/21/26…） | https://www.engineeringtoolbox.com/ASTM-D2241-pvc-sdr-pipe-d_2129.html（正式文本 ASTM D2241-25a 付费） | 以 OD/SDR 公式复算每格 |
| ASTM D2466 | 美标 Sch 40 承插接头承口尺寸（参考） | Wavin PVC Sch40 Fittings Data Sheet | 1/2" 入口 0.848±0.004"，底 0.836±0.004" |

数据本身见 `docs/PLAN.md` §3，代码化后放 `packages/core/data/pipes.json`，每条记录带 `source` 字段。
