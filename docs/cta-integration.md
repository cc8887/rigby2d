# CTA 功能集成（开发分支）

本分支将 `cta_skinning_demo` 的 18 阶段移入 Rigby2D，并提供原生角色工具、参考动作烘焙、角色标定、视频动捕与清理后的 3D 动捕导入。在文件菜单、检查器和时间轴可直接使用这些工具；脚本菜单保留完整工具箱和实验室。

当前集成基线为 Rigby2D 0.6.2（`fork/develop`，commit `2ac963a`）；本地工作分支为 `codex/cta-feature-integration`。源演示已同步到 `ef9c413035c9e1b01332db84e5d5d83867bb219e`，包含 S18、独立 3D 姿态清理及部位网格修复。逐文件来源及 SHA-256 见 `src/extensions/cta/vendor/source-manifest.json`。GVHMR / RGB 推理仍在外部本地环境运行，清理结果通过[3D 动捕导入](cta-mocap.md)进入原生时间轴。

## 使用

```powershell
npm ci
npm run web:dev
```

### 原生编辑器入口

| 操作位置 | 功能 |
| --- | --- |
| 文件 → 新建 → 参考角色 | 创建带贴图的角色，选择参考动作及效果 |
| 文件 → 导入 → 视频动捕 / 3D 动捕导入 | 选文件，检查骨骼映射，预览后烘焙 |
| 文件 → 角色标定，或选中骨骼后的检查器 | 保存视角、附件、面部和口型映射；烘焙转头与表情 |
| 网格所在插槽的检查器 | 设置模式下可双骨绑定；两个模式均可烘焙带固定点的网格变形 |
| 骨骼检查器 | 为选中的骨骼绘制运动路径；正长度骨骼可烘焙单骨或骨链弹簧 |
| 插槽检查器 → 图层规则 | 设置部位映射，应用层序、补片或多边形遮罩 |
| 编辑菜单或动画时间标尺右键 → 精简关键帧 | 按允许误差精简当前动画 |
| 影片工作区 → 检查器的“项目”页 → 音频 → 口型同步 | 有音轨和角色配置时，可从语音时序驱动口型或从响度驱动具名面部控制 |
| 文件 → 重定向动画 | 勾选按 FreeBone 模板腿长缩放，指定源和目标模板 |
| 脚本 → CTA 工具箱 | 浏览所有工具与 18 阶段实验室 |

### 工具箱

1. **当前角色工具**：对当前项目生成双骨权重、FFD/Morph/Pin 变形、路径缓动、弹簧动画，或精简当前动画。结构编辑和烘焙都可撤销；新动画使用唯一名称。
2. **CTA 参考角色**：创建原演示的模板骨骼与真正的加权网格，再选择动作和效果烘焙。关掉工具箱，在 Rigby 主视口、时间轴、网格工具中继续编辑；按正常流程保存 `.rigby` 或导出骨骼数据。
3. **视角 / 面部 / 图层**：把视角、骨骼、网格和图层映射到已有素材。可保存具名角色配置，烘焙附件切换、跨视角 FFD、面部动作、层序和多边形遮罩，并按部位规则从已有附件生成补片图层。
4. **视频动捕**：选择本地视频或 30 fps 的 33 点观测 JSON，检查骨骼映射、镜像和位移比例，然后预览、烘焙。识别后的 S18 视频也可通过实验室上方的按钮直接交接，保留其实验室滤波设置。
5. **3D 动捕导入**：选择清理后的世界坐标结果，映射当前角色、预览并烘焙成新的原生动画，含目标腿长的接触 IK 和有界骨盆补偿。
6. **18 阶段实验室**：原演示包含 S18 视频动捕、参数、证据表、固定点、IK 目标和鼠标路径。实验室在 iframe 中运行，按需把完成的 S18 观测交给原生视频动捕页。

烘焙在指定采样时刻重现算法输出，时刻之间由 Rigby 原生线性关键帧插值。弹簧属于顺序模拟，采样率会影响结果。参考角色的单张纹理不代表独立的五官贴图或补片图层。

参考角色的原始过滤网格包含孔洞和未使用顶点，不满足当前上游二进制 `.skel` 写入器的拓扑约束。参考角色使用 `.rigby` 或骨骼 JSON 保存 / 导出；本分支没有为二进制导出伪造 hull 或改变源网格。

## 功能对应

“实验室”列均指原演示已经实现的行为；源项目的差距报告、未实现计划和未验证的专有引擎行为不计入已迁移功能。

| 阶段 | 完整实验室 | Rigby 原生接入 |
| --- | --- | --- |
| S1 图元 / 掩膜 | 保留 | 参考角色按原解析图元和掩膜构建；任意图片可走上游网格工具 |
| S2 自动三角化 | 保留 | 参考角色使用原采样、Delaunay 和质量过滤；上游图片网格生成保持可用 |
| S3 模板 / 双骨权重 | 保留 | 参考骨架导入；当前任意网格可按选定骨骼生成两影响权重 |
| S4 LBS / Pin | 保留 | 原生 weighted mesh；固定点通过逐影响 deform 保持世界位置 |
| S5 FFD | 保留 | 当前网格呼吸晶格 / 通用 lattice API；原生 deform 轨道 |
| S6 Morph | 保留 | 当前网格形状插值 / 通用目标 API；参考 Smile / Blink |
| S7 角度联动 / 弹簧 | 保留 | 参考头部投影、耳朵惯性；保存成骨骼与变形轨道 |
| S8 16 视位 | 保留 | 参考角色的 viseme API 与三部件强度；自动音频处理使用上游 Lip Sync |
| S9 双骨 IK | 保留 | 参考动作可烘焙 IK；任意角色继续使用上游实时 IK 约束 |
| S10 关键帧精简 | 保留 | 按容差精简骨骼、插槽颜色与透明度、网格变形的线性关键帧，保留端点和非线性区间边界 |
| S11 精灵角度全表 | 保留 | 原表查询 API；参考角色使用原来的唯一命中区域近似 |
| S12 FreeBone | 保留 | 原模板尺度 / 重定向算法 API；真正跨角色动画重定向复用上游 Retarget |
| S13 多视角 / 跨角 FFD | 保留 | 26 / 10 / 6 视图映射、hold 附件切换、对应晶格的 smoothFFD 原生变形轨道 |
| S14 面部标定 | 保留 | 具名配置界面将通道映射为原生骨骼 / Morph 轨道 |
| S15 三模式 / 七分布 / 预设 | 保留 | 选定骨骼或链条烘焙；平移 / 伸缩预设可写成原生 translate / scale |
| S16 鼠标路径 / 36 缓动 | 保留 | 当前骨骼手绘路径 → 原生 translate 轨道；保留 overshoot |
| S17 层序 / 补片 / 遮罩 | 保留 | 部位映射驱动原生静止和动画层序。按补片规则选择已有美术附件，并创建独立补片图层。可从世界坐标多边形创建 clipping |
| S18 视频动捕 | 保留二维预览及 3D 导出 | 本地视频识别或实验室交接后可写入当前角色骨骼轨道。髋部相对 3D 可投影为固定根姿态。世界接触与世界根轨迹走独立 SMPL22 导入 |

原数据表与公式重建的边界沿用源代码注释：面部几何、角度投影、弹簧积分器、图层方向解释等包含演示约定，并非经过验证的 CTA 原生引擎复刻。Spring 的 CollisionRadius 在源项目只是可视化参数，没有碰撞求解器。

## 隔离与扩展

```text
src/editor/{main,inspector,timeline}.js   菜单、选择对象和时间标尺命令
  └─ src/extensions/cta/editor.js
       └─ workspace.js          点击后才载入的编辑器 UI
            ├─ reference-rig.js 参考角色与管线烘焙
            ├─ rigby-adapter.js 通用原生 authoring 操作
            ├─ profiles.js      具名角色标定与视角映射
            └─ runtime.js       每个调用者独立的 CTA namespace
                 └─ vendor/     可再生成的原算法与数据快照
public/cta-lab/                  完整原静态演示
test/cta-legacy/                 原回归套件，独立 CommonJS 边界
scripts/sync-cta.mjs             显式导入 / SHA 校验 / 本地修改保护
scripts/cta-source-snapshot.mjs  从固定 Git commit 读取源码，避免换行差异
scripts/cta-source-patches.mjs   精确锚点的数值修复，生成时统一应用
```

骨骼及插槽改名时同步更新 CTA 配置中的引用。播放只需要上游已有的骨骼、网格、deform、附件和 draw-order 能力；导出的骨骼动画不依赖 CTA 求值器。

新增参考角色资料存于 `Skeleton.extra.cta.reference`，角色标定存于 `Skeleton.extra.cta.profiles`，都带版本号。保存几何对应关系以及骨骼 / slot / attachment **名称**；当前调用时解析成上游使用的索引。标定只保存 JSON 数据，不持久化闭包、运行时实例或对象指针。缺失的资产和不支持的版本明确报错。

`.gitattributes` 只为三处生成快照目录关闭自动换行转换，保证 Windows / Linux 检出后的文件字节与来源清单一致。手写 adapter 和上游其他文件仍使用各自的正常 Git 策略。

### 算法调用

```js
import { createRuntime } from '../src/extensions/cta/runtime.js';
import { bakeBonePath } from '../src/extensions/cta/rigby-adapter.js';

const cta = createRuntime();
const channels = cta.facial.channelMix({ x: 1 }, { mode: 'KeyEdit', group: 'mouth' });
// 通道保留原来的百分数单位；不要直接当作 [-1, 1]。

bakeBonePath(skeleton, {
  animation: 'CTA path',
  bone: skeleton.boneIndex('hand'),
  path: [[0, 0], [100, 50], [160, 0]], // Rigby 世界坐标，Y 向上
  duration: 2,
  fps: 30,
  easing: 'TT_LINEAR',
});
```

`rigby-adapter.js` 的各导出函数均附参数说明。可传入一个已有 Animation 实例组合多个操作；传动画名称会创建唯一名称的新动画。复杂角色应先定义 profile，再烘焙，避免把源演示的固定坐标或通道编号套到未标定的角色上。

### 面部与视角标定

`profiles.js` 提供 `saveProfile`、`loadProfile`、`bakeFacialProfile` 和 `bakeViewProfile`。例如将源口型通道标定到用户自己的网格：

```js
import { saveProfile, bakeFacialProfile } from '../src/extensions/cta/profiles.js';

saveProfile(skeleton, 'my-face', {
  version: 1,
  face: { mode: 'KeyEdit', group: 'mouth' },
  morphs: {
    morph_26: [{
      slot: 'mouth',
      attachment: 'mouth-mesh',
      deltas: worldDeltas, // 用户标定的完整 [dx,dy,...]，每个顶点一对
    }],
  },
});
const { animation, report } = bakeFacialProfile(skeleton, {
  profile: 'my-face',
  animation: 'mouth control',
  frames: [{ time: 0, x: 0 }, { time: .5, x: 1 }, { time: 1, x: 0 }],
});
// report.unmapped 列出产生了值、但没有目标映射的通道。
```

骨骼映射格式为 `bones: {bone_01: {bone: 'jaw', rotate: 20, translate: [0, -4], scale: [0, .1]}}`。数值是通道为 100 时相对于 setup 的增量；Morph 先求值骨骼姿态，再加入世界空间位移。

视角 profile 使用 `level: 26 | 10 | 6` 和 `views: {角度名: {slot名: attachment名或null}}`。角度名由 `cta.multiangle.classify(...).level26/level10/level6.name` 获取，不能把任意自定义贴图名当作角度名。`bakeViewProfile` 的输入帧为 `{time, yaw, pitch}`，先使用原 15° hold，再选择映射附件。缺少目标视图会整体失败；显式 `null` 表示隐藏 slot。两个 profile 烘焙 API 始终创建新动画，失败不发布部分结果。

工具箱可以直接添加视角和面部骨骼映射。密集的逐顶点 Morph、视角晶格和批量帧仍通过 JSON 编辑。跨视角 FFD 可写入新动画或当前视角动画，要求两端控制点对应同一张网格。补片使用角色已有美术资源，遮罩使用角色坐标中的多边形。

视频动捕自动给出同名骨骼建议，可手工更正或跳过某些部位。二维动作通过设置姿态方向差重定向，并把画面位移变为目标髋骨父级坐标。源为空或映射无效时不会发布动作。实验室和视频动捕页都可下载清理后的 SDK 髋部相对姿态。该 JSON 在视频页用固定正面投影烘焙，根位移为零。已有全局轨迹的清理结果使用 3D 导入页。

## 更新源演示

不要手改 `vendor/`、`public/cta-lab/` 或 `test/cta-legacy/`。它们由同一快照生成：

```powershell
node scripts/sync-cta.mjs --source G:/Github/cta_skinning_demo --check
node scripts/sync-cta.mjs --source G:/Github/cta_skinning_demo
npm test
npm run web:build
```

第一次命令只核对；第二次导入有差异的已审查源码。重复导入输出一致。已有生成文件遭手工修改时，同步器拒绝覆盖，先将自定义逻辑移到 adapter 或 profile。同步前检查源提交；新快照的审查应包含算法、数据及来源变更。

导入读取源仓库 `HEAD` 的 Git blob，不依赖工作树的 CRLF / LF。源代码有未提交修改时拒绝导入，先审查并提交源改动。manifest 第 2 版分别记录源 blob SHA、应用补丁后的 SHA、补丁 ID 与补丁集哈希。`cta-source-patches.mjs` 同时作用于实验室和 ESM 模块；每个锚点必须匹配一次，源实现变化后拒绝套用旧补丁。原 `cta_skinning_demo` 仓库保持不动。

## 跟进 Rigby 上游

保持源快照、原生适配、编辑器接线为不同提交；无需把 CTA 行为混入 `Pose`、mesh evaluator 或各引擎运行时。更新顺序：

```powershell
git fetch origin develop
git rebase origin/develop
npm ci
npm test
npm run web:build
```

升级时核对编辑器菜单、检查器和时间标尺的命令，以及口型同步和重定向对话框。更重要的语义兼容点是 `Skeleton` snapshot / extra、Animation 轨道布局、Pose 世界矩阵与每个 influence 的 deform 布局、App 的 history / loadDocument。新增测试通过实际求值和 roundtrip 检查这些接口；测试失败应在 adapter 修复，先避免修改上游核心。

用 `node scripts/check-cta-editor-ui.mjs` 检查上下文入口、角色口型与模板重定向。每次升级可运行 `node scripts/check-cta-functional.mjs` 和 `node scripts/check-cta-native-workflows.mjs`，复验工具箱、18 个实验室阶段和原生时间轴工作流。后者可用 `--video` 指定本地视频，验证真实识别和实验室交接。上游以后若提供正式 JS 插件生命周期，可只替换 `editor.js` 的接入方式，保留算法、标定和烘焙层。

## 当前验证结果

- 上游安装依赖后的基线：257 项测试通过。
- 初版集成 `npm test` 为 291 项；本轮算法补强后的结果和覆盖范围见 [算法回归报告](cta-algorithm-regression.md)。源演示 runner 继续实际执行原来的 201 项断言。
- `npm run web:build` 通过。CTA 工具箱以独立 chunk 按需载入；Vite 对大于 500 kB 的 chunk 保留体积提示。
- 实际 Chromium 操作通过：创建参考角色，FFD / IK 参考动作、网格变形、路径、弹簧、精简、17 阶段导航、撤销及重做；无页面脚本异常。
- 浏览器中 `.rigby` ZIP 写入 / 重开通过：骨骼权重、动画、元数据和 PNG 像素一致，无缺图警告。
- 参考管线与原演示在采样时刻的顶点误差小于 `1e-8`；JSON snapshot、3.8 / 4.2 / 4.3 适用的往返测试通过。
- 同步器 `--check`、重复同步零写入和 Git 提交内容的逐文件 SHA 校验通过。

后续补充了可复跑的真实界面功能测试与全帧对照：18 项浏览器功能、13 场景 / 793 帧，包含保存重开、全顶点 / 骨端点误差及逐帧 PNG。完整 Node 测试现为 398 项。数值迁移通过，原生软件渲染存在明确的纹理采样差异，详细结果、失败范围和复跑命令见[功能与逐帧回归报告](cta-functional-regression.md)。

本轮验证的是 Web 编辑器和原生数据接口；未构建 Windows 安装包。

## 范围与来源

本分支是本地集成实现，保留 Rigby2D 自身的授权与品牌边界。源演示的文本快照附带采集路径 / hash；未引入 CTA 可执行文件、二进制、安装图片或专有角色素材。新增参考纹理由演示网格在本地绘制。后续发布上游 PR 或分发包含原始配置快照的插件时，应另行审查该快照的分发权利。
