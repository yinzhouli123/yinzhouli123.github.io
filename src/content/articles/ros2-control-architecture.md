---
title: "ros2_control 源码解析"
summary: "从管理请求走到周期线程，沿 read、update、write 追踪一份反馈和一条命令，再看切换失败后谁还可能向驱动器输出。"
category: "控制与实时"
date: "2026-12-07"
order: 2
readingTime: 30
---

<span id="ros2-control-architecture"></span><span id="管理请求与控制线程"></span>

## 02 · ros2_control 整体架构与启动流程

[上一篇](/articles/cpp-executor/)追到 Executor 的回调返回。本篇的源码路径对应提交 34554753d75f，异步硬件的配置说明对应 Jazzy。

服务已经返回，能据此判断控制线程也准时跑了一拍吗？先区分接请求的 Executor 线程和按节拍读、算、写的控制线程，再去 Linux 上找各自的 TID。

### 双执行路径架构

`ros2_control` 故意把**非实时管理逻辑**和**周期性实时控制循环**拆成两条执行路径。它们仍会竞争 CPU，也需要在切换控制器时交接状态：

```mermaid
flowchart TB
    Node["ros2_control_node.cpp"] --> Exec["ROS 2 Executor 线程（管理路径）"]
    Node --> RT["Control Thread（实时控制路径）"]
    Exec --> M1["Services / Parameters / 控制器加载与切换 / Diagnostics"]
    RT --> L1["read() → update() → write() 固定周期循环"]
    M1 -. "提交切换请求，在控制循环中处理" .-> L1
```

切换控制器时，Executor 线程接收服务请求，控制线程在周期内处理切换。列举硬件接口、处理参数回调和发布诊断也走管理路径；要量一拍的耗时，打点应放在独立控制线程的读、算、写上。

### `ControllerManager` 核心子系统

`controller_manager/src/ros2_control_node.cpp` 初始化 ROS 2 上下文并构造 `ControllerManager` 后，内部协调 5 个核心模块：

1. **ResourceManager**：加载并管理所有 `HardwareComponent` 插件，持有全量 `StateInterface` 与 `CommandInterface`。
2. **Controller Loader**：通过 `pluginlib` 动态加载控制器插件。
3. **Lifecycle 管理**：驱动控制器的 `configure / activate / deactivate / cleanup` 状态机。
4. **Switching 调度**：在安全边界执行控制器切换与硬件命令模式切换。
5. **控制器更新调度**：周期主循环位于 `ros2_control_node.cpp` 创建的控制线程里。它调用管理器的 `update()` 写命令接口，再调用 `write()` 把命令交给资源层。

### 三项 Linux 实时配置的真实边界

`ros2_control_node` 启动时通常会配置三项实时策略，**三者互相正交、不能互相替代**：

| 配置项 | 系统调用 / 手段 | 解决什么问题 | 常见误解（不能保证什么） |
| :--- | :--- | :--- | :--- |
| **实时调度优先级** | `SCHED_FIFO`（`pthread_setschedparam`） | 提高控制线程的 CPU 调度优先级，减少被普通后台进程抢占 | **不等于独占 CPU 核**，仍会被更高优先级内核线程抢占，也无法解决阻塞 I/O 或锁等待 |
| **CPU 亲和性** | `CPU Affinity`（`sched_setaffinity`） | 把线程绑定到指定 CPU 核心集合，减少跨核迁移与 Cache 失效 | **不等于别的进程不能用这颗核**；还要核对其他线程和 IRQ 的放置 |
| **内存锁定** | `mlockall(MCL_CURRENT \| MCL_FUTURE)` | 禁止进程内存被换出到 Swap，降低换页带来的延迟；首次触页仍需另行处理 | **不能消除计算本身超时**，也不会让阻塞驱动变快 |

> [!WARNING]
> 先核对生效的 rtprio、memlock 限额和内核实时调度时间配额。热路径预分配堆内存、预触碰栈，并检查锁页调用的返回值。

举个时间预算的例子：500 Hz 的周期只有 2 ms。假如驱动一次同步读取就耗去 30 ms，这一拍已经超期。即使开启 `SCHED_FIFO` 和 `mlockall`，仍要逐段测量 `read()`、`update()` 和 `write()` 才能验证期限。

### 控制线程退出与清理

进程收到 `SIGINT` 退出时，主线程必须等待控制线程通过 `join()` 干净退出。如果底层硬件插件的 `read()` 或 `write()` 是**无限阻塞调用**（例如死等串口/CAN 帧且无超时参数），控制线程会卡在系统调用里无法响应退出标志，导致节点 `Ctrl+C` 卡死直至被强杀。

### 现场 Linux 排查命令速查

```bash
# 先填入目标进程号，在列表中认出控制线程，再用它的 TID 查调度策略
read -r -p "进程 PID: " pid
ps -T -p "$pid" -o tid,comm,cls,rtprio,psr
read -r -p "控制线程 TID: " tid
chrt -p "$tid"  # 核对该线程实际的调度策略与优先级

# 查看线程当前绑定的 CPU 亲和性掩码
taskset -pc "$tid"

# 按线程维度实时观察 CPU 占用与线程名
top -b -H -n 1 -p "$pid"

# 观察系统上下文切换与 Swap 换页活动
vmstat 1 5

# 查看进程内存锁定情况（VmLck 字段应非零）
grep -E "VmLck|VmRSS" "/proc/$pid/status"  # VmLck 是进程已锁页量；结合锁页调用返回值检查
grep ctxt_switches "/proc/$pid/task/$tid/status"  # 连续采样才看得出切换次数的变化
```

服务返回时，管理线程已经处理了请求。要回答开头的另一半问题，还得拿控制线程的实际起点去对照计划起点。调度策略、亲和性和锁页量给出了这次测量的环境。

[固定版本入口 · 线程启动、优先级设置与退出](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp)

<span id="ros2-control-source"></span>

### 沿固定提交读一拍

打开控制线程入口，把三次调用与等待分支放在同一轮循环里看。

#### 版本与阅读路径

<p>本文以 ros2_control 提交 34554753d75fcb7e500da541be7ce2d5f4693234 为基线，按控制线程入口、资源管理器与控制器管理器三个位置定位调用。请用部署版本复核。</p>

<table>
<thead>
<tr>
<th>源文件</th>
<th>阅读问题</th>
</tr>
</thead>
<tbody>
<tr>
<td><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp#L145-L183">ros2_control_node.cpp</a></td>
<td>周期循环在哪里启动，谁在 spin？</td>
</tr>
<tr>
<td><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3442-L3545">controller_manager.cpp</a></td>
<td>哪个 controller 在本轮具备更新条件？</td>
</tr>
<tr>
<td><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/hardware_interface/src/resource_manager.cpp#L2424-L2485">resource_manager.cpp</a></td>
<td>何时实际调用某个组件的 read？</td>
</tr>
</tbody>
</table>

#### 两条执行路径与退出顺序

<p>控制线程按序调用 read、update、write；另一条路径将 ControllerManager 加入 Executor 并 spin。读取 service 回调时先标明执行线程，读取周期链时再标明数据交接点。Executor 的线程数不能直接推出硬件采样频率。</p>

<p>程序退出路径中，spin 返回后调用 cm_thread.join()。若硬件操作长期阻塞，分析退出耗时时须继续追踪控制线程停在哪一步。参见入口与 join <a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp#L145-L184">查看固定版本源码</a>。</p>

#### 目标周期、实测间隔与等待分支

<p>设定周期由 update_rate 换算。循环在本轮起点读取 trigger clock，以本轮与上轮起点之差生成 measured_period，传入三个阶段。三个阶段收到相同的 measured_period，但每次调用前都会重新读取 trigger clock 作为 time 参数。顺着 write 返回后继续读，才会遇到决定下一轮如何等待的分支：启用仿真时间、预期硬件读写阻塞和常规周期等待各有入口。</p>

<table>
<thead>
<tr>
<th>本轮条件</th>
<th>调用路径</th>
</tr>
</thead>
<tbody>
<tr>
<td>启用仿真时间</td>
<td>sleep_for_sim_time</td>
</tr>
<tr>
<td>非仿真时间，预期硬件读写阻塞</td>
<td>sleep_for_blocking_read_write</td>
</tr>
<tr>
<td>其他情况</td>
<td>sleep_for_periodic_cycle</td>
</tr>
</tbody>
</table>

<p>此处是互斥分支，不能把额外固定 sleep 当作所有配置的通用步骤。循环与等待分支 <a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp#L142-L176">查看固定版本源码</a></p>

#### read：区分跳过、失败与数据陈旧

对照两条执行轨迹：第一条在管理器的频率判断处跳过硬件读取；第二条进入插件 read()，但只复制了接收线程上次提交的缓存。两条轨迹中关节位置都可能原样返回。要区分它们，在插件入口记录调用序号，在接收端记录反馈序号。前者证明读路径得到调用，后者才说明设备数据有更新。

<p>ControllerManager 调用资源层读取。ResourceManager 先尝试取得资源锁，再对组件尝试加锁。资源锁不可得时本次提前返回；单个组件锁不可得时跳过该组件继续遍历。只有实际调用组件 read 后，才有该次调用返回的硬件结果。</p>

<p>rw_rate 分支还决定本次是否应读取某个组件。主循环运行、进入资源层和目标组件更新了反馈，是三个不同的观察点。判断数据是否陈旧应结合最近有效测量的时间与状态。管理层入口 <a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3344-L3365">查看固定版本源码</a> · 资源锁与频率判断 <a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/hardware_interface/src/resource_manager.cpp#L2424-L2485">查看固定版本源码</a></p>

#### update：调度机会与控制器实际周期

<p>沿 controller 列表检查活动状态、更新频率及触发条件，再定位 trigger_update 的时间参数。主循环提供触发机会，各控制器的实际更新间隔可与主循环周期不同。分析异步 controller 时，还需区分发起一次触发与后台更新完成。</p>

构造算例：1 kHz 主循环每 1.0 ms 提供一次调度机会。250 Hz 同步控制器标称每四拍更新一次；若两次实际启动分别是 8.0 ms 和 12.2 ms，这次控制器收到的间隔就是 4.2 ms。更新条件见 trigger_update <a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3442-L3550">查看固定版本源码</a>。

#### write：错误处理与硬件反馈

<p>update 产生 command interface 值；write 将命令提交给资源层。资源层报告 ERROR 时，管理层依据失败硬件关联的 controller 收集停用对象，并进入命令模式处理及停用流程。DEACTIVATE 走单独分支，进一步检查活动命令接口与受影响硬件的关系。</p>

<p>软件停用记录不能直接证明驱动器收到了某条命令。模式反馈、设备状态和实际执行仍需独立观测。资源层 write <a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/hardware_interface/src/resource_manager.cpp#L2525-L2558">查看固定版本源码</a> · 管理层错误分支 <a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3680-L3743">查看固定版本源码</a></p>

#### 切换：用失败点判断现有输出

<p>读 switch_controller 时，先定位请求检查的提前返回，再沿通过检查的路径找到实际停用、释放接口和激活的调用。把每个返回点标在这些调用之前或之后，就能列出该路径上已经发生的状态变化。STRICT 与 BEST_EFFORT 的分支要在其所在阶段理解。</p>

<p>源码定位的终点是这条分支执行过哪些调用，以及可由哪些返回值确认。硬件是否实际执行目标，需要设备侧观测。switch_controller 请求检查 <a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L1916-L2070">查看固定版本源码</a>。</p>

读完切换分支，回到现场确认三件事：

<section class="takeaway" aria-labelledby="takeaways" id="takeaway">

#### Takeaways

- 两拍实际起点之差给出 measured_period；要判超期，再找对应的计划截止点。
- 控制器取得调度机会后，核对它实际消费的反馈序号，以及写回的命令。
- 切换报错时分别读原控制器状态、接口归属和驱动反馈，才能判断当前由谁输出。

</section>

#### 参考资料

<ul>
<li><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp">ros2_control_node.cpp</a>　线程入口、周期与等待分支</li>
<li><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp">controller_manager.cpp</a>　更新条件、错误处理与控制器切换</li>
<li><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/hardware_interface/src/resource_manager.cpp#L2424-L2485">resource_manager.cpp</a>　组件资源锁与 read 调用条件</li>
</ul>

<span id="control-loop-realtime"></span><span id="周期耗时与启动延迟"></span>

## 03 · 控制循环与实时性

读懂循环以后，先用两拍时间线检查日志中的“超期”量的是什么。

500 Hz 的控制循环，两拍之间只有 2 ms。某一拍从开始读硬件到写完命令，总共用了 1.6 ms，为什么还是错过了下一拍？

先看它几点开工。周期规定了下一拍应在什么时候开始，当前这一拍能用多少时间，还得扣掉启动时已经花掉的那一段。

### 控制循环的三个阶段

在本文对照的 ros2_control 版本里，管理器每拍依次走三步。

1. **`read(time, period)`** 从硬件插件或异步缓存取反馈，更新状态接口。
2. **`update(time, period)`** 调度本拍应运行的控制器。控制器读取反馈、执行控制律，再写入命令接口。
3. **`write(time, period)`** 把命令交给硬件插件。若插件异步发送，函数返回只表示这一层交接完成，设备收到命令还要看总线反馈。

三个调用的 `period` 形参收到的是同一个 **`measured_period`**。主循环在本拍开始时就已经算好了它，取的是相邻两拍实际起点之差。配置的计划周期另记为 **T = 1 / update_rate**，500 Hz 对应 2 ms。

### 两拍时间线

下面是构造数据。设主循环按固定节拍运行，所有时刻都从同一只单调时钟的同一起点算起；本例把 `write()` 返回当作本拍完成，把下一拍的计划起点当作本拍截止时刻。

| 时刻 | 第一拍 | 第二拍 |
| --- | ---: | ---: |
| 计划起点 pₖ | 0.0 ms | 2.0 ms |
| 实际起点 sₖ | 0.1 ms | 2.5 ms |
| 完成时刻 eₖ | 1.0 ms | 4.1 ms |
| 截止时刻 pₖ₊₁ | 2.0 ms | 4.0 ms |

第一拍晚了 0.1 ms 开工，执行用了 0.9 ms。在 1.0 ms 写完命令后，距下一计划起点还有整整 1 ms。

第二拍到 2.5 ms 才开工，**启动延迟是 0.5 ms**，手里只剩 1.5 ms。读、算、写一共用了 **1.6 ms**，所以在 4.1 ms 收工，越过 4.0 ms 的截止时刻 **0.1 ms**。

与此同时，这一拍收到的 `measured_period` 是 **2.5 − 0.1 = 2.4 ms**。它描述的是两拍开工隔了多久。

![图中三个实际打点从左到右是上轮起点、本轮起点和本轮终点。计划起点与截止时刻见上表。](/figures/period-interval.svg)

| 要查的量 | 从哪里量 | 第二拍 |
| --- | --- | ---: |
| 实际起点间隔 | sₖ − sₖ₋₁ | 2.4 ms |
| 启动延迟 | sₖ − pₖ | 0.5 ms |
| 整轮执行耗时 | eₖ − sₖ | 1.6 ms |
| 截止余量 | pₖ₊₁ − eₖ | −0.1 ms |

在这个固定节拍下，准时的判据是 **eₖ ≤ pₖ₊₁**。也可以把启动延迟与执行耗时相加，再和 T 比较。第二拍算出来是 0.5 + 1.6 = 2.1 ms，超过了 2 ms 的预算。

### 从超期追到慢的那一段

如果日志只有 2.4 ms 的起点间隔，第二拍才刚开工，本拍能否按时写完还未知。上拍工作拖长、等待返回偏晚、线程就绪后没及时得到 CPU，都值得查。加上第一拍的完成时刻，就能排除一种解释：它在 1.0 ms 已经写完，上一轮读、算、写没有占住第二拍的计划起点。剩下的 0.5 ms 启动延迟要沿等待、唤醒和调度路径继续找。

执行阶段也要分开量。在单个控制器的 `update()` 入口和出口打点，只能看到这次调用，覆盖不到硬件读写和同拍其他控制器。低频控制器还可能隔几拍才运行一次，它自己的两次调用间隔也会长于主循环间隔。

- **`read()`、`write()` 慢**　先查控制线程是否在等串口、总线回包或驱动超时。这里若一直等不到返回，运行时会拖住整拍，退出时也可能让等待控制线程的 `join()` 卡住。
- **`update()` 慢**　继续分到具体控制器，检查锁等待、同步日志、动态分配或耗时计算。入口到出口的耗时也包含这段时间里线程被抢占的部分。
- **三段都短，开工却晚**　记录等待返回与线程实际运行的时刻，再看调度跟踪。均值会把一长一短两拍摊平，保留逐拍记录才能看见连续超期。

例如两轮都在进入 read 后立刻请求同一把锁。第一轮等待 0.1 ms、复制 0.2 ms；第二轮等待 1.4 ms、复制仍为 0.2 ms。两轮相差的 1.3 ms 落在取得锁之前。下一步应记录谁持锁、何时释放。若只在 read 的入口和出口打点，这两种成本会合成一个数，容易误以为复制反馈变慢了。

### 计时先选时钟

真机上量耗时和超时，用同一只单调时钟。在所引版本中，管理器关闭 `use_sim_time` 时用 `RCL_STEADY_TIME` 作触发时钟。Linux 的 `CLOCK_MONOTONIC` 避开墙钟的阶跃调整，仍可能受渐进校频影响。

系统墙钟（`RCL_SYSTEM_TIME`）服务于日历时间。ROS 时钟（`RCL_ROS_TIME`）在没有启用仿真时间时也跟随系统时间，因此真机上的 `node->now()` 可能遇到校时跳变。启用仿真时间后，管理器改用节点的 ROS 时钟，跟随 <span class="ros-topic">/clock</span>；仿真暂停时，真实 CPU 上经过的时间仍在增加。

> [!NOTE]
> 算样本年龄前，先把设备采样时戳换到主机的时间基准。两个时钟的起点不同，直接相减会把起点差也算进样本年龄。

### 现场排查顺序

1. 查部署版本与等待分支。上面的截止判据针对常规固定节拍；仿真时间等待和依靠硬件阻塞推进的循环，要按各自的时基与节拍解释日志。
2. 给每拍记序号、计划起点、实际起点和完成时刻。用起点间隔看节拍波动，用完成时刻对截止线计超期次数，再看最长连续超期。
3. 对异常拍分段计时。若启动延迟大，追上拍收尾和调度；若执行耗时大，追具体硬件、控制器或锁。
4. 看超期后的下一计划点如何选。绝对定时若继续等待已经过去的计划点，可能连续几拍立即返回，出现追赶。

### 参考资料

本文按 ros2_control 提交 `34554753d` 对照，部署时可从以下两处核对版本差异。

- [控制循环、三个阶段的实参与等待分支](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp#L145-L176)
- [ControllerManager 选择触发时钟的位置](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L810-L819)

<span id="hardware-interface-rm"></span><span id="硬件接口与-resourcemanager"></span>

## 04 · Hardware Interface 与 ResourceManager

从 read 入口跟到一件硬件：谁拥有状态、什么时候轮到它更新、失败怎样往上传？

看到 `joint1/position` 时，先看它列在状态接口还是命令接口。前者回答关节在哪里，后者存控制器希望它去哪里。同一个名字，读写方向和借用规则都不同。

### 核心角色分工

```mermaid
flowchart LR
    URDF["URDF / ros2_control 标签"] --> RM["ResourceManager"]
    RM --> HW1["System / Actuator / Sensor 插件"]
    HW1 --> SI["StateInterface（只读反馈）"]
    CI["CommandInterface（独占命令）"] --> HW1
    SI --> C["Controllers（可多方共享读）"]
    C1["单个活跃 Controller（独占写）"] --> CI
```

- **Hardware Component / Plugin**：通过 `pluginlib` 加载的硬件适配层，分 `SystemInterface`（整机/机械臂）、`ActuatorInterface`（单执行器）与 `SensorInterface`（纯传感器）。
- **ResourceManager**：统一加载、初始化与管理全部硬件组件，对外暴露所有可用接口并维护生命周期与接口借用权。

### 硬件组件生命周期

下面以可使能的伺服轴说明各回调通常承担的工作。设备实际使能、保持或抱闸，需要插件实现并读取驱动反馈确认。

插件加载后的 `on_init` 先接收硬件信息并准备固定资源。随后才进入可配置、可激活的生命周期。

1. **`Unconfigured` → `Inactive`（`on_configure`）**：解析参数、打开设备句柄、检查通信连接，但不使能电机力矩。
2. **`Inactive` → `Active`（`on_activate`）**：上使能、初始化命令缓冲为当前安全状态（防止上电瞬间跳变）。
3. **`Active` 运行期**：周期性响应 `read()` 与 `write()`。
4. **`Active` → `Inactive`（`on_deactivate`）**：下使能或切入安全保持状态。

**异常分支（`on_error`）**：错误处理返回 SUCCESS 时回到 Unconfigured；返回 FAILURE 或 ERROR 时进入 Finalized。正常清理可经 on_cleanup 回到 Unconfigured。Jazzy 中处于 Inactive 时仍可能进入 write，插件要按自身状态限制物理输出。

> [!TIP]
> 位置模式激活时，先确认同一关节的位置反馈有效且新鲜，再用它初始化位置目标，避免第一拍跳到零位。速度或力矩接口使用不同单位，初值要按相应模式和设备的保持策略确定。

### `StateInterface` 与 `CommandInterface`

| 维度 | `StateInterface` | `CommandInterface` |
| :--- | :--- | :--- |
| **数据流向** | 硬件 `read()` 写入 → 控制器读取 | 控制器 `update()` 写入 → 硬件 `write()` 下发 |
| **借用规则** | 允许多个控制器同时只读共享 | **严格独占（Exclusive Claim）**，同一时刻只能被一个活跃控制器持有 |
| **典型示例** | `joint1/position`、`joint1/velocity`、`joint1/effort` | `joint1/position`、`joint1/velocity`、`joint1/effort` |

旋转关节常用 rad、rad/s 和 N·m 表达位置、速度与力矩。若驱动回传电流，须按电机和传动模型换算，才能用作关节力矩。

### 硬件读写频率 `rw_rate`

按 Jazzy 的 `rw_rate` 配置，假设主循环为 1 kHz，慢传感器为 100 Hz。ResourceManager 按传感器自己的节拍调用其 `read()` / `write()`。

降频减少了调用次数。若同步读一次阻塞 10 ms，执行读取的这一拍仍会超出 1 ms 的预算。排查时对照两份序号：插件调用序号说明本拍是否读过，反馈采样序号说明读到的是否为新样本。

### `read()` / `write()` 返回值与错误处理

硬件插件的 `read()` 和 `write()` 返回 `hardware_interface::return_type`：

- **`OK`**：本轮正常完成。
- **`ERROR`**：硬件发生故障（如驱动器报错、通信彻底断连）。框架进入硬件错误处理路径；排查时核对组件与关联控制器的实际状态。
- **`DEACTIVATE`**：组件请求停用，与 `ERROR` 分开处理。关联控制器的处置还取决于部署版本和管理器配置。

> [!WARNING]
> 不要把“偶发一帧未就绪”和“硬件彻底故障”混用同一个返回值：偶发跳过应配合数据年龄检查处理；持续掉线或伺服 Fault 要沿插件约定的错误路径上报。再读组件状态、控制器状态和驱动反馈，确认故障处置走到了哪一层。

[Jazzy · 硬件读写频率配置](https://control.ros.org/jazzy/doc/ros2_control/hardware_interface/doc/different_update_rates_userdoc.html)

<span id="async-hardware-concurrency"></span><span id="异步硬件与反馈快照"></span>

## 05 · Async Hardware 与并发数据交接

慢设备有了自己的线程，下一拍取得的是哪一批反馈？

控制线程每 2 ms 取一次反馈。采集线程如果卡住 20 ms，控制线程仍可能每次都拿到完整的一包数据。要判断这包数据能不能用，先查是哪次采样，再查距现在有多久。这里的数字用于推演。

### 为什么需要 Async Hardware

在高频控制循环（如 500 Hz / 1 kHz）中，若某个硬件（串口灵巧手、相机、慢速传感器）单次读写耗时 10–30 ms，直接放在主控制线程的同步 `read()` / `write()` 里会导致该拍超出 1–2 ms 的时间预算。

下图画的是通信快于控制的情况，一份中间反馈可能被下一份覆盖。换成开头的慢传感器，就轮到控制侧连续几拍读同一份快照。

![本例中，总线通信和控制循环同时起步。总线每 1 ms 更新一次反馈，控制循环每 2 ms 读取当时最新的合格快照。](/figures/two-rates.svg)

### 谁触发异步硬件读写

按 Jazzy 的硬件组件文档，设定 `is_async="true"` 后，`scheduling_policy` 有两种取值。默认的 `synchronized` 由 ControllerManager 触发工作线程；`detached` 由组件独立安排读写节拍。

源码课还比较了 AsyncFunctionHandler 的工作线程策略：由管理器触发、按独立节拍运行，或由阻塞式设备事件推动下一次处理。最后一种在所读 handler 中称为 `SELF_PACED`。配置机器人前，先核对部署版本实际接受的硬件参数，再判断工作线程由谁唤醒。这里的 RealtimeBuffer 讨论和设备并发时序属于源码阅读与推演，仍待实机测量。

判断慢在哪里时，同时记下主循环触发次数和工作线程实际完成的次数。在同步触发模式下，用序号对齐每次触发与完成；在独立调度模式下，按采样时间对齐控制侧实际取走的快照。两种节拍本来就可能不同，光看累计次数无法定位旧帧。

[Jazzy 硬件组件配置与版本说明](https://control.ros.org/jazzy/doc/ros2_control/hardware_interface/doc/asynchronous_components.html)

### 并发数据交接的三层独立判据

开头那包数据能不能交给控制器，要分别看三个条件。

- **无数据竞争（No Data Race）**：内存访问受同步原语（`std::mutex` / `std::shared_mutex` / `std::atomic` / `RealtimeBuffer`）保护，不出现未定义行为或字节撕裂。
- **批次一致性（Snapshot Consistency）**：同一组相关字段（例如 6 个关节的 `position`、`velocity` 与 `timestamp`）来自**同一次采样快照**，不会出现前 3 个关节是新帧、后 3 个关节是旧帧的混合态。
- **数据新鲜度（Data Freshness / Staleness）**：在可比较的时钟域中，快照采样时刻距当前控制时刻未超过允许上限（`0 <= now - sample_ts <= max_age`）。若只有主机接收时戳，只能量出接收后经过的时间。

> [!TIP]
> 把 `position` 和 `velocity` 各自声明成 `std::atomic<double>` 只能消除**单字段 Data Race**，无法保证**批次一致性**；用 `std::mutex` 做整包拷贝能保证**批次一致性**，但若采集线程已经卡死 200 ms，锁内拷贝到的仍是**过期旧数据（不新鲜）**。

再看多轴反馈。假设两个关节分别在 100 ms 和 104 ms 采样，应用在 105 ms 一次提交两份反馈。此后读者可以一致地取得该批次；两轴的采样时差仍为 4 ms，消费时最老样本已有 5 ms。因此，批次号回答“是否读到同一次提交”，采样时差回答“能否把两个状态近似看作同一瞬间”，最老样本的年龄回答“这组反馈是否还来得及用”。后两个判断各需按控制任务设定容许范围。

### 常见并发交接原语对比

| 手段 | 优点 | 实时控制下的注意边界 |
| :--- | :--- | :--- |
| **`std::mutex` + 快照拷贝** | 实现直观、保证整包一致 | 需把 I/O 移出临界区，实时侧配合 `try_lock` 避免阻塞 |
| **`std::shared_mutex`** | 支持多读单写并发 | 写线程仍需独占，需防写饥饿与锁竞争抖动 |
| **`std::atomic`（标志位）** | 单字段原子访问；是否无锁取决于类型和平台 | 仅适合单字/状态标志或配合 release/acquire 发布，不直接解决多字段一致快照 |
| **`realtime_tools::RealtimeBuffer`** | 面向实时控制设计的双缓冲交接，实时读侧尝试取锁 | 适合非实时线程写入、实时控制线程取锁失败时沿用上一份可读快照 |

回到开头的采集停顿。验收异步交接时，可以让测试工作线程延迟 20 ms，分别记录主循环起点间隔、样本年龄和过期保护触发时刻。这样能同时看见控制线程是否受阻，以及它是否仍在使用过期反馈。

<span id="controller-execution-flow"></span><span id="从控制器调度到设备输出"></span>

## 06 · Controller 执行与控制数据流

拿到状态后，沿 update 和 write 区分目标值、提交和设备响应。

控制器只在每五拍中的一拍写入新目标，硬件却每拍都执行 write。其余四拍发出了什么？沿状态接口和命令接口各走一次，就能找到该查哪一份值。

### 从状态读取到命令写回的数据流

```mermaid
flowchart TB
    RM_R["ResourceManager::read()"] --> SI["StateInterface 内存槽"]
    SI --> CM_U["ControllerManager::update()"]
    CM_U --> C1["活跃 Controller A（按 update_rate 触发）"]
    CM_U --> C2["活跃 Controller B（按 update_rate 触发）"]
    C1 --> LCI["A 借用的命令接口"]
    C2 --> LCB["B 借用的另一命令接口"]
    LCB --> CM_W
    LCI --> CM_W["ControllerManager::write()"]
    CM_W --> HW["硬件插件 write() → 驱动器"]
```

### `ControllerManager::update()` 与 `update_rate`

设主循环为 1 kHz，高层同步控制器配置为 200 Hz。理想稳态下，管理器约每五拍触发它一次。控制器拿到的 period 从自己上一次更新算起，约为 5 ms；首拍初始化与异步执行另看触发结果。同拍运行的同步广播器也占用管理器预算。

中间四拍里，命令槽保留上次写入的值。硬件插件再次执行 `write()` 时可能读到同一数值；若由通信线程独立发送，要用发送序号和设备回报确认哪一拍真正上了总线。

### 同步 Controller 与异步 Controller

管理器对两类控制器都走 trigger_update。区别在于谁执行 update，以及触发返回时结果是否已经完成。

| 类型 | 执行线程 | 特点与适用场景 |
| :--- | :--- | :--- |
| **同步 Controller** | 直接在实时控制线程内执行 `update()` | 执行时间直接计入本拍预算；适合 PID、关节位置/力矩跟踪等轻量控制律 |
| **异步 Controller** | 同一触发入口将计算交给独立工作线程 | 适合计算耗时较长（如复杂优化、在线轨迹重规划）且不能阻塞主控制线程的控制器 |

> [!TIP]
> 异步 Controller 虽然把计算移出了实时控制线程，但命令交接同样需要考虑**结果迟到与过期**：如果上轮计算尚未完成，新的触发可能被跳过。记录本次触发、计算完成和命令提交的序号，才能区分跳过更新和发送旧值。

### `LoanedCommandInterface` 的归属语义

控制器并不直接持有硬件驱动指针，而是向 `ResourceManager` **借用（Loan）** 对应的 `LoanedCommandInterface` 与 `LoanedStateInterface`：

- `LoanedStateInterface`：只读访问当前硬件反馈值。
- `LoanedCommandInterface`：独占写入目标命令值，确保同一时刻不会有两个活跃控制器同时往同一个关节的同一个命令接口写冲突指令。

设切换前 A 的最后目标为 0.80 rad，关节反馈为 0.62 rad。两者不同很正常，设备可能仍在趋近目标。若接管意图是保持切换时的位置，沿用 0.80 rad 会保留 0.18 rad 的偏差；直接填零则会引入反方向的偏差。只有确认 0.62 rad 属于该轴、单位正确、样本足够新，才有依据选它作为首个保持目标。

### `ControllerManager::write()` 阶段的易错边界

停用后，控制器停止正常更新。如果硬件组件仍处于可写状态，插件还会收到周期性写调用。先看控制器在 `on_deactivate()` 留下的值，再看插件会继续发送它、清零还是请求停车。

> 开头那四拍发出了什么，要追到硬件的实际写出记录。只数控制器更新次数，分不出旧目标被重发和插件主动保持。

[固定版本 · 更新条件与 trigger_update](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3442-L3550)

<span id="controller-lifecycle-chaining"></span><span id="控制器切换与串联"></span>

## 07 · Controller Lifecycle 与 Chaining

换控制器时，依次检查旧接口释放、新接口认领和硬件模式。沿 reference interface 继续追踪上下游之间的一次目标更新。

把位置控制器切换成速度控制器，服务返回失败。旧控制器还在发命令吗？先确定失败落在检查请求、停用旧控制器还是激活新控制器，再读状态和接口归属。

### 生命周期与接口 Claim / Release

控制器在 `ControllerManager` 中按生命周期流转：

1. **配置**：控制器的 `command_interface_configuration()` 与 `state_interface_configuration()` 描述所需接口。配置完成时还没有取得命令接口的写权限。
2. **激活**：管理器向 ResourceManager 申领接口，再将借用句柄交给控制器并触发激活。所需命令接口已被占用时，这一步可能失败。
3. **停用**：管理器执行停用并释放接口。控制器在 on_deactivate 中所做的收尾，还要结合硬件下一次实际写出检查。

### 控制器切换：`STRICT` vs `BEST_EFFORT`

对照[固定版本的激活与失败清理](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L2703-L2908)，调用 `switch_controllers` 时，先区分请求检查失败与执行阶段失败，再看所选参数：

| 参数 / 选项 | 语义说明 |
| :--- | :--- |
| **`STRICT`** | 请求含无效项可在预检时被拒绝。若已执行到激活阶段才失败，要核对已停用和本次已激活的控制器；返回失败不能推定旧控制器已恢复 |
| **`BEST_EFFORT`** | 尽力切换：跳过不满足条件或失败的个体，继续完成其余合法控制器的停用与激活 |
| **`activate_asap`** | 待停用控制器完成释放后，尽快在下一可行周期激活目标控制器 |
| **`timeout`** | 显式设置等待时限。本文固定提交把 0 换成默认 1 秒；要按部署版本核对这一特殊值 |

### 硬件命令模式切换（Command Mode Switch）

当旧控制器使用 `position` 接口、新控制器需要切到 `velocity` 或 `effort` 接口时，`ResourceManager` 会依次调用硬件插件的两个钩子：

1. **`prepare_command_mode_switch(start_interfaces, stop_interfaces)`**：**只做合法性预检**（检查驱动器是否支持目标模式组合），不真正改写硬件模式。若预检失败，整次切换在真正动手前即安全中止。
2. **`perform_command_mode_switch(start_interfaces, stop_interfaces)`**：预检全部通过后，插件在控制循环内执行模式切换。以驱动的实际模式反馈确认是否切到目标模式（例如从 CiA 402 的 CSP 切换到 CSV）。

驱动是否允许带载切换，要查模式约束与反馈。执行期报错时，先查旧控制器是否已经停用，再核对目标模式是否生效。

### Controller Chaining 与四概念辨析

当上游控制器（如轨迹/阻抗控制器）的输出作为下游控制器（如关节 PID 控制器）的参考输入时，下游控制器需继承 `ChainableControllerInterface`：

- **`update_reference_from_subscribers()`**：非链式模式（外部直接发 ROS 2 Topic）时，从订阅器更新参考值。
- **`update_and_write_commands()`**：统一读取当前参考值并计算输出，写入下游 `CommandInterface`。

#### Reference Interface 的生命周期流转

```mermaid
flowchart TB
    E["控制器导出参考接口（API 随版本变化）"] --> I["import_controller_reference_interfaces() 导入 RM"]
    I --> U["初始设为 Unavailable"]
    U --> A["管理器在激活流程中开放接口"]
    A --> C["管理器为上游申领接口"]
```

#### 四个极易混淆的概念（必须严格区分）

| 概念 | 归属对象 | 含义 |
| :--- | :--- | :--- |
| **Chainable** | 控制器类（类型能力） | 该控制器是否继承了 `ChainableControllerInterface`，具备被串联的能力 |
| **Chained Mode** | 控制器实例（输入源状态） | 该实例当前是“接收上游引用输入（`true`）”还是“接收外部 Topic 订阅（`false`）” |
| **Available** | `ResourceManager` 中的接口状态 | 该 Reference Interface 当前是否开放给其他控制器申领 |
| **Claim** | 上游控制器的独占所有权 | 某个上游控制器是否已经成功独占并绑定了该 Reference Interface |

回到接口归属。看一条 A → B 的链。A 可从外部订阅，因此 A 自己的 chained mode 可以为 false；与此同时，A 可以申领 B 导出的参考接口，给 B 提供输入。

因此读切换失败的现场记录时，要把三个名字写在一起：停用的是哪个实例，要释放哪个接口，最后是谁持有它。

<span id="fallback-fault-diagnosis"></span>

### 故障传播与后备控制器

沿停用集合区分链路依赖和资源冲突。用一次后备控制器激活失败的课程案例，逐项判断软件状态、接口归属和未确认的硬件状态。需要在工位逐项核对时，可打开[Jazzy 硬件接口速查表](/cheatsheets/#ros2-control-jazzy-cheatsheet)。

主控制器报错后，另一个控制器也停了。它可能和故障控制器在同一条链上，也可能占用了备用控制器要接管的接口。先分清它为什么停，再确认由谁接管。

#### Fallback Controller 的触发链路

当活跃控制器的 `update()` 返回 `controller_interface::return_type::ERROR` 时，若配置了备用控制器，管理器尝试按以下路径切换。接管取决于接口是否可用和激活是否成功：

```mermaid
flowchart TB
    Err["某活跃 Controller 的 update() 返回 ERROR"] --> Deact["停用故障控制器（及受影响的控制器）"]
    Deact --> Rel["释放其占用的 CommandInterface"]
    Rel --> ActFB["激活预设的 Fallback Controller（如安全保持/阻尼停机）"]
    ActFB -->|激活成功| Safe["备用控制器已激活；核对实际输出与驱动反馈"]
    ActFB -->|激活失败| Danger["高危态：需立即核查硬件与物理安全"]
```

图中的切换由控制器 update() 返回 ERROR 触发。若报错的是硬件 read() 或 write()，管理器会处理硬件错误并停用关联控制器。此时还需单独核查备用控制器是否已激活。

#### Chain + Fallback：两类必须区分的停用原因

当故障发生在一条串联控制器链（Controller Chain）中时，`ControllerManager` 停用其他控制器存在**两种截然不同的原因**：

| 停用原因 | 触发机制 | 典型例子 |
| :--- | :--- | :--- |
| **A. 链式故障传播（Chain Fault Propagation）** | 管理器将同一故障链的关联控制器加入停用列表 | 上游 `TrajectoryController` 即使**并不直接持有** Fallback 所需的底层硬件 `CommandInterface`，也会因为下游链断裂/上游参考失效而被停用，防止下游继续消费过期参考值 |
| **B. 资源冲突（Resource Conflict）** | 管理器按备用控制器的接口需求查找当前占用者 | 与故障链无关的 `HandMonitorController` 若占用了 Fallback 要接管的接口，会因资源冲突被强制停用并让出接口 |

> [!TIP]
> 读切换日志时，不要看到某个控制器被停用就一律归结为“接口冲突”——先核对它是不是落在 `controllers_chain_group` 故障链里，再查它有没有持有 Fallback 需要的 `CommandInterface`。

<span id="fallback-激活失败的典型排障案例"></span>

#### 故障后五层安全核查清单

下面是一条构造的日志，用来说明检查顺序。设备用控制器在激活回调中发现反馈无效，记录 `HandSafeController on_activate ERROR: invalid position feedback`。

> [!WARNING]
> 备用控制器未接管时，先按现场安全方案处置运动风险。安全状态要由驱动与机械反馈确认。

第 35 课给了另一组模拟日志。三个原控制器记录为 INACTIVE；备用控制器先取得 command 和 state 接口，随后进入 `on_activate`，打印 CAN-FD 初始化失败，返回 ERROR 并释放接口。沿这个顺序能把失败点缩小到激活回调。初始化失败的具体原因、硬件组件最终状态和电机是否停住，还需要通信错误、生命周期和驱动反馈分别作证。

现场稳定后，取这段故障窗口内的记录，逐层确认谁在输出、设备是否已经停稳。

- **Controller Lifecycle**：故障控制器、同链控制器与 Fallback 控制器当前分别处于 `ACTIVE`、`INACTIVE` 还是 `FINALIZED`？
- **Command Interface 归属**：每个关键关节的 `CommandInterface` 当前被谁 Claim？有没有残留非零速度/力矩缓冲值？
- **Hardware Lifecycle 与工作模式**：底层 `HardwareComponent` 是仍处于 `ACTIVE` 还是已转入 `INACTIVE` 或其他状态？伺服模式是否停留在预期状态？
- **底层通信健康（CAN-FD / EtherCAT）**：CAN 接口是否进入 bus-off？若走 EtherCAT，检查从站链路状态、工作计数器 WKC 和有效反馈是否还在更新？
- **电机物理安全**：按现场安全方案分别确认实际运动、抱闸反馈和驱动安全状态。STO 切断产生转矩的能力，垂直轴仍需防坠；Quick Stop 的减速及后续状态取决于驱动配置。

[固定版本 · 同链控制器与接口冲突的处理](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3560-L3648)
