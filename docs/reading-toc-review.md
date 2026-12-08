# 专题与手册目录审阅

基线为 `5bc6016`。下表对照正文与桌面、手机共用的目录，数字为原入口数 → 本次入口数。共审阅 9 篇专题、13 本手册，另对中间件样板做回归。页面链接指向本工作区的静态构建预览。

## 专题手记

| 页面 | 入口数 | 取舍依据 |
|---|---:|---|
| [Async Hardware 与并发数据交接](http://127.0.0.1:4549/articles/async-hardware-concurrency/) | 4 → 4 | 引入异步的原因、谁触发、怎样判断数据可用、如何选择原语，各回答一个问题。 |
| [控制循环、周期测量与实时性边界](http://127.0.0.1:4549/articles/control-loop-realtime/) | 6 → 6 | 两拍时间线可用于核算起点间隔和截止时间；慢段定位、时钟选择、现场采集可分别查阅。 |
| [Controller 执行调度与控制数据流](http://127.0.0.1:4549/articles/controller-execution-flow/) | 5 → 5 | 降频后用了哪个 period、哪个线程更新、接口归谁、停用后实际写什么，都有不同证据。 |
| [Controller 生命周期、切换与 Chaining](http://127.0.0.1:4549/articles/controller-lifecycle-chaining/) | 6 → 5 | 四概念对照由点名“四概念辨析”的父章节收录。保留参考接口从导出到申领的流转图入口。 |
| [C++ 执行模型与 ROS2 Executor](http://127.0.0.1:4549/articles/cpp-executor/) | 9 → 8 | Mutex 的三个风险解释父章节中的实时代价。保留 try_lock 读旧数据的判断、Atomic 发布语义和 Service 死锁诊断。 |
| [Fallback Controller 与故障传播诊断](http://127.0.0.1:4549/articles/fallback-fault-diagnosis/) | 3 → 3 | 备用控制器的触发条件、其他控制器的停用原因和故障后的核查清单可分别使用。 |
| [Hardware Interface 与 ResourceManager](http://127.0.0.1:4549/articles/hardware-interface-rm/) | 5 → 5 | 角色、生命周期、接口区别、rw_rate 和错误返回提供五个明确的查询目标。 |
| [ros2_control 架构与实时启动配置](http://127.0.0.1:4549/articles/ros2-control-architecture/) | 5 → 5 | 执行路径、管理器组件、实时配置、退出阻塞和 Linux 命令分别对应架构阅读和现场核对。 |
| [UMI 示范数据](http://127.0.0.1:4549/articles/umi/) | 5 → 5 | 采样时序和位姿表示回答不同问题；单轴核查有独立可运行的 Python 示例。 |

## 工程书架

| 页面 | 入口数 | 取舍依据 |
|---|---:|---|
| [状态机与异步录制](http://127.0.0.1:4549/handbooks/async/) | 7 → 7 | 本工作区版本按所有权、转移条件、线程、取消竞态、验证证据组织，均可单查。 |
| [CANopen + can-utils](http://127.0.0.1:4549/handbooks/canopen-canutils-cheatsheet/) | 16 → 15 | “健康运行应看到”解释正常启动后的观测结果，归入“正常启动与运行”。保留四层对照、COB-ID、SDO 命令字、模式对象等入口。 |
| [CiA 402 基本值](http://127.0.0.1:4549/handbooks/cia402-basic-values/) | 5 → 5 | 使能、回滚、状态字解码是三种查表目的，各自的逐步数值已在正文中。 |
| [Docker 与 Docker Compose](http://127.0.0.1:4549/handbooks/docker/) | 55 → 41 | 核心对象、Compose 作用、镜像与容器区别由各章引入；三份示例随章阅读。五步 SOP 和三类学习资源各有一个父入口。保留 CLI 各项操作、参数对照、ROS2 通信诊断和常见故障表。 |
| [EtherCAT + IgH CLI](http://127.0.0.1:4549/handbooks/ethercat-igh-cheatsheet/) | 20 → 17 | 健康基线随启动章，原始字节示例随过程数据章，命令输出解释随只读排查章。保留选择器、WKC、DC 时序、SDO 读取与错误码。 |
| [EtherCAT 与 SocketCAN 命令行](http://127.0.0.1:4549/handbooks/fieldbus-cli-cheatsheet/) | 5 → 5 | IgH、SocketCAN 各有专属命令；工具适用层次和现场选用顺序也可独立查。 |
| [GitLab CI、Runner 与跨架构构建](http://127.0.0.1:4549/handbooks/gitlab-ci/) | 9 → 9 | 最小依赖示例是可单独查用的 YAML；架构名称对照、ELF 核查、模拟执行和交叉编译用途不同。 |
| [ros2_control + CANopen + EtherCAT 综合速查](http://127.0.0.1:4549/handbooks/integrated-control-stack-cheatsheet/) | 15 → 13 | 状态向量是五条状态线的同拍实例，正常停机是停机章的首条路径。保留状态机轮廓和故障停机，便于跨层对照和直接排障。 |
| [ROS2 日常速记](http://127.0.0.1:4549/handbooks/ros-daily/) | 15 → 15 | 录制、回放、查看对应 record、play、info；C++ 和 Python 定位包路径使用不同 API。组件构造失败也是独立故障。 |
| [ROS2 Launch](http://127.0.0.1:4549/handbooks/ros-launch/) | 10 → 10 | 参数注入、重映射、节点组合、事件、嵌套、环境变量和日志配置都适合按任务查阅。 |
| [ROS2 Jazzy ros2_control](http://127.0.0.1:4549/handbooks/ros2-control-jazzy-cheatsheet/) | 21 → 20 | “状态与接口占用”延续同章观察命令表，在“Jazzy 常用观察命令”集中查找。保留接口申领、激活、错误路径与实时数据交接等入口。 |
| [ros2_control 源码导读](http://127.0.0.1:4549/handbooks/ros2-control-source/) | 9 → 9 | read、update、write 虽按顺序执行，分别回答读取跳过、控制器实际周期和硬件反馈，值得直接定位源码。 |
| [实时 Linux](http://127.0.0.1:4549/handbooks/rt-linux/) | 6 → 6 | 环境记录、入环前配置、超期判定、测量定位及电源与内存拓扑各有独立的核查对象。 |
| [中间件样板](http://127.0.0.1:4549/handbooks/middleware/) | 24 → 24 | 通信链路的四个阶段继续共用“二、ROS2 通信链路”。保留 QoS 兼容性、多机通信和分层命令入口。 |

## 代表页验收

- [Docker：进入容器](http://127.0.0.1:4549/handbooks/docker/#44-进入容器)仍可从 CLI 直接查阅。[SOP 第四步](http://127.0.0.1:4549/handbooks/docker/#step-4进入容器)保留原位置，阅读时目录选中“8. Docker 故障排查 SOP”。该章原有父章节、五步和常见故障表七个入口，现在保留父章节和故障表两个。
- [Controller Chaining：四概念对照](http://127.0.0.1:4549/articles/controller-lifecycle-chaining/#四个极易混淆的概念必须严格区分)在参考接口流转图之后；阅读对照表时，目录返回“Controller Chaining 与四概念辨析”。该章由三个入口减至两个。
- [中间件：端点匹配](http://127.0.0.1:4549/handbooks/middleware/#2-端点匹配matching)仍直达第二阶段，两端目录均选中通信链路章。

## 验证结果

`npm run build` 成功生成 28 个静态页面。23 个阅读页的正文 HTML 及页面内全部 id 均与基线一致。目录合计 265 → 242；桌面、手机的 242 个链接目标和顺序相同。

在 1280 × 900 和 390 × 844 两种视口分别遍历全部 269 个二、三级标题。可见项通过目录点击，隐藏项通过原深链打开，538 次均核对了目标与当前入口。另在两种视口检查了 Launch 的旧重映射锚点、中间件的旧诊断锚点、异步录制的旧 Takeaway 锚点以及 Docker 的 Compose 示例；清除 URL 片段后滚动至同一处，高亮仍正确。手册速查区的“详见”链接均指向存在的正文标题。
