<p align="center"><img src="apps/web/public/logo.svg" width="96" alt="PVC Builder logo"></p>

# PVC Builder

用标准 PVC 管 + 3D 打印接头搭结构的参数化设计工具：管材库、参数化接头（STL）、3D builder（物料清单）、AI 自动搭。

**线上：<https://pvc.tankxu.com>**（Cloudflare Workers，邮箱验证码登录，方案存云端）

| 90° 弯头 | 三通（可见承口台阶与内腔） | 三向角（加强筋 + 螺丝孔） |
|---|---|---|
| ![](docs/images/elbow90.png) | ![](docs/images/tee-front.png) | ![](docs/images/corner3-ribbed.png) |

## 仓库结构

```
packages/core   @pvc/core   管材库、接头目录与尺寸推导、装配解算、BOM、规划器、manifold 几何 + STL、CLI
apps/web        @pvc/web    Vite + React + react-three-fiber 前端 ＋ Cloudflare Worker API（cf 1.0 / cloudflare.config.ts）
docs/           方案、管材标准数据来源、渲染图
```

- 接头几何用 [manifold-3d](https://www.npmjs.com/package/manifold-3d)（wasm），**浏览器和 Node 跑同一份代码**，STL 在内存里生成，不依赖任何本地 CAD 软件。
- 管材数据：TIS 17-2561（泰标，默认 1/2" PVC 13.5，外径 22 mm）、ASTM D1785 Sch40/80、ASTM D2241 SDR，每条带来源，见 `docs/refs/pipe-standards.md`。

## Web 功能

- 3D 摆放：加接头 → 点绿色端口 → 填中心距 + 末端接头 → 延伸；点管段/接头编辑位置、旋转、类型；Delete 删除，⌘Z 撤销。
- 模板：立方框架（长宽高 → 8 个三向角 + 12 根管）。
- 物料清单：切割清单、按 4 m 整管装箱、接头数量，每种接头一键下载 STL，BOM 导出 Markdown，方案导出/导入 JSON。
- 登录：邮箱 6 位验证码（Cloudflare Email Service 从 `login@pvc.tankxu.com` 发送），方案保存到 D1。
- AI 自动搭：自然语言 → Claude（结构化输出「节点 + 连线」）→ 自动选接头与旋转 → 校验回灌（最多 3 轮）。需要配置 `ANTHROPIC_API_KEY`。

## 本地开发

```bash
pnpm install --ignore-scripts          # 只下载（~/.npmrc 与项目 .npmrc 的 7 天冷却期生效）
safe-build -- pnpm rebuild             # 断网跑 lifecycle 脚本
safe-build -- pnpm -F @pvc/core build  # 先编译核心库（web 依赖 dist）
safe-build -- pnpm test                # 核心库单元测试（20 个）
safe-build --loopback -- pnpm dev      # http://localhost:5173 ，开发模式验证码直接显示在页面上（DEV_ECHO_CODE=1）
```

本地 D1：`pnpm -F @pvc/web db:migrate:local`。

### CLI（核心库）

```bash
P="safe-build -- pnpm -s pvc"
$P pipes --inch 1/2
$P fitting elbow90 -o out/elbow90.stl
$P fitting corner3 --style ribbed --screw -o out/c3.stl
$P plan box --w 600 --d 400 --h 800 -o f.pvc.json && $P bom f.pvc.json --stl out/
```

## 部署（Cloudflare）

```bash
safe-build --loopback -- pnpm build            # 沙箱里构建（Build Output v1 在 apps/web/.cloudflare/output）
cd apps/web && pnpm exec cf deploy --prebuilt  # 用已构建产物部署
pnpm -F @pvc/web db:migrate                    # 新迁移时
```

资源：Worker `pvc-builder`（自定义域 pvc.tankxu.com）、D1 `pvc-builder`、Email Sending 域 `pvc.tankxu.com`。

**启用 AI 自动搭**（key 不进仓库，用 Cloudflare secret）：

```bash
cd apps/web && pnpm exec cf workers secrets update ANTHROPIC_API_KEY --worker pvc-builder
```

设置后 `/api/me` 返回 `aiEnabled: true`，前端「AI 自动搭」按钮可用。模型由 `CLAUDE_MODEL` 变量控制（默认 claude-opus-5-5）。

## 关键尺寸规则

- 承口孔径 = 管材最大外径（外径 + 正公差）+ 间隙（默认 0.3 mm，PETG 试打后校正）。泰标 1/2" → Ø22.45。
- 承口深度默认 1.2 × 外径（1/2" → 26.4 mm），壁厚 3.2 mm，入口 1 mm 倒角，各承口孔底距离自动算到互不相交。
- 管段切割长度 = 节点中心距 − 两端「中心到承口底」距离。
