# CTA 算法回归报告

本轮从初版的 291 项测试继续补强。测试针对当前公开的数学重建与 Rigby 适配契约，不代表已证明它们与 CTA 专有原生求解器一致。

## 初版已完成的检查

- Rigby 上游基线 257 项。
- 新增初版原生适配、参考角色、profile、来源与隔离检查 34 项。其中 5 个源套件进程实际运行原来的 **201 条断言**；201 是这些套件内部的检查数，不应再次加到 Node 顶层测试总数。
- 骨骼 / 每影响变形的采样点对照、JSON 3.8 / 4.2 / 4.3 适用往返、`.rigby` ZIP / PNG 像素往返。
- Chromium 中创建角色、参考 FFD / IK、当前角色网格变形、路径、弹簧、精简、17 阶段导航、撤销和重做。

初版主要验证迁移等价与常见原生接口；本轮增加独立公式、数学不变量、穷举表、固定 seed 和反向变异验证。

## 新增算法覆盖

| 套件 | 顶层项数 | 独立预期与覆盖 |
| --- | ---: | --- |
| `cta-geometry-properties.test.js` | 19 | 独立矩阵与旋转、Delaunay 空圆行列式 / Euler / 凸包面积、解析掩膜、三角形面积与角度、权重排名 / 归一、LBS / FK 刚性、FFD 四角面积权重、IK 圆交点与可达环 |
| `cta-dynamics-properties.test.js` | 31 | 三模式的解析位置与速度、欠 / 临界 / 过阻尼、能量、帧率与不规则 dt、12×3×7 组合的长期稳定性、36 缓动、弧长路径、RDP 每保留跨度的误差 |
| `cta-calibration-properties.test.js` | 16 | 17×256 分类网格、三级包含、周期与 hold；96 directed FFD 的端点 / 独立多项式；42 group＋84 profile 四方向原值；198 deform 端点与内部 quaternion；6000 层序单元、拓扑冲突、遮罩 |
| `cta-motion-properties.test.js` | 14 | 30 帧精简窗口和阈值、100 seeded 曲线重建、6 动作的 30Hz 录制公式、41 部位角度表 / 级联、FreeBone 比例、16 viseme 的三通道线性、Pin 行为 |
| `cta-adapter-properties.test.js` | 7 | 60 个随机镜像 / 非均匀缩放 / 剪切骨架、独立 world 矩阵对照、动态父骨路径补偿、FFD 闭边界、连续曲线精简误差、采样率收敛、派生系数溢出前拒绝 |
| `cta-source-patches.test.js` | 3 | 补丁丢锚 / 重复锚拒绝、未修复文件字节不动、LF / CRLF 检出读取同一 Git blob、未提交源代码拒绝导入 |

共新增 **90 个顶层测试**，完整 `npm test` 实跑 **381/381 通过**，约 44.6 秒。每个 property 内有多组确定性样本；顶层项数不等于实际数值断言数。

固定随机数发生器独立于被测 CTA RNG；失败信息包含 seed、case、时间或通道。绝大多数数值容差为 `1e-8` 或更严格；力学闭式约 `3e-11`，会按预期值比例处理浮点舍入。几何与运动测试保留原演示的明确政策，例如 Morph-only 的 Pin 门控、三角波角度表和仅缩放 `_t` 的 FreeBone 示例。

## 实际发现并修复的问题

| 问题 | 最小复现 / 原行为 | 修复 |
| --- | --- | --- |
| FFD 右 / 下闭边界 | `[0,10]²` 晶格、`dx=x`，点 `(10,5)` 得到 `x=19.999` | 参数允许精确到 1，最后 cell 索引夹到合法范围，结果精确为 20 |
| IK 使用绝对 epsilon | 骨长 `1e-7, 2e-7`，可达目标 `(2e-7,0)` 被错误夹到 `3e-7` | 按真实可达环投影，归一化余弦定理，重合目标选确定方向 |
| 零阈值共线路径 | 101 个 `y=2x+1` 点，RDP 仍保留 4 点 | 用点线叉积计算段内距离，精确共线只留 2 端点；不扩大用户误差容差 |
| 缓动 ID 的隐式强转 | `null / false / []` 被当作 linear，`true / [1]` 被当作 step | 只接受合法名称、数值 ID 和兼容的非空数值字符串 |
| 角度及跨角参数吞掉非法值 | `{yaw:NaN}` 静默变为正面；非有限 frame / ID / points 传播 NaN | 明确类型 / 有限性检查，点集完整校验 |
| 弹簧错误输入污染状态 | 非有限 forcing / anchor / scale，或非法分布枚举，会在报错前改变 accumulator / 节点 | 所有这些校验移至状态写入前；派生振子系数溢出 / 下溢也提前拒绝 |
| 路径采样进度非法 | `samplePath(path, NaN)` 产生 NaN 坐标 | 校验有限进度和有限点；正常的负值 / 大于 1 仍保留 overshoot |
| 测试 fixture 未真的缩放 | 原 profile fixture 给只收 3 参数的 `transform` 传额外 scale 参数 | 改为明确赋值 `scale_x / scale_y`，新随机适配测试另用真正的镜像 / 剪切 / 非均匀缩放 |
| 来源哈希受平台换行影响 | 同一源 commit 的 Windows CRLF 与 Git LF 生成不同哈希 | 改为读取固定 Git blob；来源哈希与补丁后的输出哈希分开记录 |

以上算法修复通过 `scripts/cta-source-patches.mjs` 可审查地导入，同一补丁同时生成 `public/cta-lab` 和 `vendor`。没有手改生成文件、源仓库或上游 `src/core`。

## 采样帧之间的误差

不能仅凭采样点误差小就声称帧间精确。新增测试使用幅值 10、周期 1 秒的正弦 morph，在非关键帧时刻与独立 `sin` 公式对照，验证线性插值的误差界 `h² max|f''| / 8`。

| fps | 测得最大世界坐标误差 |
| ---: | ---: |
| 15 | 0.21733 |
| 30 | 0.054754 |
| 60 | 0.013686 |
| 120 | 0.0034173 |

步长减半时误差约缩小四倍。这个结论适用于测试的平滑形变；不能推广成所有 IK 切换、角度切换或模拟轨迹的统一误差保证。弹簧 dt 拆分等价测试使用常量 forcing，并保留 1/120 秒固定子步的余数。

## 覆盖率与测试有效性

在当前 Node 24.18.0 下，用 113 个直接数值 / 原生接口测试测得：**行 99.33%、分支 87.68%、函数 95.29%**。范围是 `src/extensions/cta` 算法及 adapter / profiles / reference，排除纯证据数据、Canvas renderer、阶段 UI；该数字不包括它们。覆盖率也不能代替独立数值预期。

重点模块分支覆盖：mesh 96.51%、spring 94.96%、facial 94.29%、multiangle 94.21%、layers 94.12%、skin 92.36%、wave 88.10%；通用 Rigby adapter 为 75.34%，仍有未穷举的错误输入和显式帧分支。

`node scripts/check-cta-mutations.mjs` 在子进程内存中反向恢复六个已知错误：FFD 边界、IK epsilon、弹簧 forcing、缓动强转、RDP 共线误差、角度 NaN。基线必须先通过；每个变异都必须确实加载且由对应性质抛出 `ERR_ASSERTION`。锚点失配、语法错误和导入失败不算“捕获”。运行前后校验工作文件 SHA，不改工作文件。

最终实跑结果为 **6/6 变异被对应断言捕获**，751 个可审查工作文件的 SHA-256 前后相同。生产构建和 Chromium 工具箱 / 原生烘焙 / 17 阶段 / 撤销重做回归也通过。

## 复跑

```powershell
npm test
node scripts/check-cta-mutations.mjs
node scripts/sync-cta.mjs --source G:/Github/cta_skinning_demo --check
npm run web:build
```

定向算法套件可直接运行：

```powershell
node --test test/cta-geometry-properties.test.js test/cta-dynamics-properties.test.js test/cta-calibration-properties.test.js test/cta-motion-properties.test.js test/cta-adapter-properties.test.js
```

覆盖率测量命令（本轮在 Node 24.18.0 验证）：

```powershell
node --experimental-test-coverage --test-coverage-include='**/src/extensions/cta/**' --test-coverage-exclude='**/vendor/evidence/**' --test-coverage-exclude='**/vendor/render.js' --test-coverage-exclude='**/vendor/stages.js' --test test/cta-adapter.test.js test/cta-reference.test.js test/cta-profiles.test.js test/cta-adapter-properties.test.js test/cta-calibration-properties.test.js test/cta-dynamics-properties.test.js test/cta-geometry-properties.test.js test/cta-motion-properties.test.js
```

本轮覆盖数学重建、配置表和原生保存 / 求值行为；未做 CTA 专有引擎的逐帧差分、GPU / 各外部引擎运行时差分或 Windows 安装包构建。

后续新增真实界面功能测试、13 场景 / 793 帧的原演示对 Rigby 数值及像素对照，以及极短时长回归。当前完整 Node 测试为 398/398，浏览器功能为 18/18；原生软件画面对照保留其失败结果，见[功能与逐帧回归报告](cta-functional-regression.md)。以上 381 项算法结果和覆盖率是上一轮测量，未将新增浏览器 / 对照代码计入旧覆盖率。
