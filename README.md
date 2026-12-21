# pvc-builder

用标准 PVC 管 + 3D 打印接头搭结构的参数化设计工具：管材库、参数化接头（STL 导出）、builder（BOM / 装配说明）、AI 自动搭。

状态：**M1 原型可用**（CLI）。方案见 `docs/PLAN.md`。

| 90° 弯头 | 三通（正视，可见承口台阶与内腔） | 三向角（加强筋 + 螺丝孔） |
|---|---|---|
| ![](docs/images/elbow90.png) | ![](docs/images/tee-front.png) | ![](docs/images/corner3-ribbed.png) |

## 技术栈

- TypeScript（ESM），零系统依赖：接头几何用 [manifold-3d](https://www.npmjs.com/package/manifold-3d)（wasm），**同一份代码在 Node 和浏览器里跑**，STL 在内存里生成。
- `src/core`：管材库（`data/pipes.ts`，每条带来源）、接头目录与尺寸推导、装配解算、BOM。
- `src/cad`：manifold 几何生成、STL 写出。
- `src/ai`：`PlanRequest → Assembly` 规划接口；v0 规则规划器（立方框架）。
- `src/cli`：`pvc` 命令。

## 安装与运行

```bash
pnpm install --ignore-scripts        # 只下载（~/.npmrc 7 天冷却期已生效）
safe-build -- pnpm rebuild           # 断网跑 lifecycle 脚本（当前依赖没有）
safe-build -- pnpm test              # 18 个单元测试
safe-build -- pnpm build             # 编译到 dist/
```

```bash
P="safe-build -- node dist/cli/pvc.js"
$P pipes --inch 1/2                                   # 列管材
$P fitting elbow90 -o out/elbow90.stl                 # 默认管：泰标 1/2" PVC 13.5
$P fitting corner3 --style ribbed --screw -o out/c3.stl
$P fitting tee --pipe astm-sch40-3/4 --clearance 0.4 -o out/tee34.stl
$P bom examples/elbow-two-pipes.pvc.json --stl out/   # 出 BOM 并导出所用接头 STL
$P plan box --w 600 --d 400 --h 800 -o examples/box.pvc.json && $P bom examples/box.pvc.json
```

接头类型：elbow90、elbow45、tee、cross、corner3、corner4、corner5、coupling、cap。风格：round / angular / ribbed。

## 关键尺寸规则

- 承口孔径 = 管材最大外径（外径 + 正公差）+ 间隙（默认 0.3 mm，PETG 试打后校正）。泰标 1/2" → Ø22.45。
- 承口深度默认 1.2 × 外径（1/2" → 26.4 mm），壁厚 3.2 mm，入口 1 mm 倒角。
- 各承口孔底距中心的距离（`stop`）自动算到孔互不相交；管段切割长度 = 节点中心距 − 两端 `stop`。
- 装配文件 `*.pvc.json`：`nodes`（接头 + 位置 + 欧拉角）与 `segments`（两端是节点端口或自由端）。
