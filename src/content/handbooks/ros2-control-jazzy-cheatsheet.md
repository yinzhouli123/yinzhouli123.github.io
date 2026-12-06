---
title: "ROS2 Jazzy ros2_control 高密度速查"
summary: "Jazzy 版本的硬件插件、State/Command Interface、URDF 标签与控制器配置速查。"
category: "控制与实时"
date: "2026-12-04"
order: 6
readingTime: 17
shortTitle: "ros2_control 硬件接口"
spineColor: "#c15f3c"
---

<p class="muted">高密度速查 · ROS2 Jazzy · ros2_control 真机 SystemInterface</p>

## ros2_control：生命周期、周期链与实时边界

<p class="goal">正常基线：硬件被正确配置和激活，通信线程持续提供完整新鲜状态，controller 使用实际 period 更新，write 有界交接命令，发送结果与故障按层传播。</p>

## 所有权与数据流

```
驱动器/传感器 → fieldbus Inputs → 通信线程 → StateSnapshot
→ hardware_interface::read()
→ state interfaces
→ controller::update(time, period)
→ command interfaces
→ hardware_interface::write()
→ CommandSnapshot → 通信线程 → fieldbus Outputs → 驱动器/执行器
```

<table>
<thead><tr><th>组件</th><th>职责</th><th>不应代替谁</th></tr></thead>
<tbody>
<tr><td>Controller Manager</td><td>管理控制循环、controller/hardware、接口 claim 与切换</td><td>不直接解释厂商总线协议</td></tr>
<tr><td>Resource Manager</td><td>加载 hardware plugin，管理 state/command interfaces</td><td>不实现控制算法</td></tr>
<tr><td>SystemInterface</td><td>生命周期、状态发布、命令接收、故障传播</td><td>不应在实时 read/write 中阻塞总线</td></tr>
<tr><td>Controller</td><td>读取 state、使用 period 计算、写 command</td><td>不应把过期硬件状态当新状态</td></tr>
<tr><td>通信线程/栈</td><td>实际收发、解码、快照与发送证据</td><td>不应隐藏持续通信故障</td></tr>
</tbody>
</table>

### 工程速查 · 接口导出与控制器链

<p>接口命名 <code>{component}/{interface}</code>。joint 对应关节，sensor 主要提供状态，gpio 表达非关节控制量。标准 effort 为关节力矩 Nm 或移动关节力 N，电流需在硬件层换算。</p>

<p>旧式 <code>export_*_interfaces()</code> + double* 与 Jazzy 新式框架创建接口的所有权不同，按目标版本示例实现，不混用。GPIO 控制器参数格式由具体实现决定。</p>

<p>非链式按加载顺序更新，链式按接口依赖由上游先更新。限幅层可导出 reference interfaces 供上游 claim，但链式结构本身不代表功能安全认证。</p>

<p>STRICT 不是事务回滚保证，SwitchController 没有 atomic 参数。切换后同时检查返回结果、实际状态和接口 claim，设计部分切换失败时的动作。项目里的 SafetyController、realtime_controller_manager 与 phase timestamp 方案不等同上游标准组件。</p>

<p>依据：硬件接口开发 [3]、控制链 [4]、SwitchController 固定源码 [5]。</p>

### 补充判据 · ros2_control的核心结构

<h4>5. 位置命令与力矩命令</h4>

<ul>
<li>下发位置时，驱动器通常承担位置跟踪，ROS 侧可能负责轨迹生成。</li>
<li>ROS 根据位置、速度误差计算力矩时，位置外环主要在 ROS 侧。</li>
<li>驱动器通常通过电流控制实现力矩输出，不一定直接闭环控制真实关节输出力矩。</li>
<li>旋转关节 <code>effort</code> 通常表示 N·m，不能把电流值直接当力矩。</li>
</ul>

<hr/>

## Hardware lifecycle：SUCCESS 是可验证承诺

```
Hardware component（主路径）

UNCONFIGURED ──configure/on_configure──→ INACTIVE
     ↑                                      │
     └────────cleanup/on_cleanup────────────┘
                                            │ activate/on_activate
                                            ↓
                                         ACTIVE
                                            │ deactivate/on_deactivate
                                            └──────────────→ INACTIVE

任一主状态 ──shutdown──→ FINALIZED
转换回调返回 ERROR/抛异常 → on_error
on_error SUCCESS → UNCONFIGURED；on_error FAILURE/ERROR → FINALIZED
```

<table>
<thead><tr><th>Hardware 主状态</th><th>System/Actuator 接口能力</th><th>此状态代表</th></tr></thead>
<tbody>
<tr><td>UNCONFIGURED</td><td>state/command 不供控制器使用</td><td>配置已解析，但通信与硬件尚未准备完成</td></tr>
<tr><td>INACTIVE</td><td>state 可读；语义上不得应用运动 command</td><td>通信/状态读取已准备，可执行安全检查</td></tr>
<tr><td>ACTIVE</td><td>state + command 可用于控制</td><td>插件承诺功率/运动与周期控制条件已满足</td></tr>
<tr><td>FINALIZED</td><td>不可继续使用</td><td>软件生命周期终态；不代表物理安全</td></tr>
</tbody>
</table>

<p class="warning"><strong>Jazzy 实现注意：</strong>官方生命周期语义说 INACTIVE 下 System/Actuator command interfaces 不可用于运动；但 Jazzy 文档同时注明当前实现仍可能让所有 command interfaces 可见并调用 write。因此插件必须自行按 lifecycle gate 抑制运动命令，只发送项目定义的安全保活/安全输出，输出门控应在插件中明确实现。</p>

<p><code>FAILURE</code> 表示转换未完成，通常回到/停留在该转换定义的稳定状态；<code>ERROR</code> 进入错误处理。具体服务返回与组件状态应通过 Controller Manager 再观察，不假设自动重试。</p>

<table>
<thead><tr><th>回调/结果</th><th>正常职责</th><th>失败要点</th></tr></thead>
<tbody>
<tr><td><code>on_init()</code><br/>UNCONFIGURED</td><td>解析/验证 HardwareInfo；预分配固定结构</td><td>配置无效则失败；不建立运动承诺</td></tr>
<tr><td><code>on_configure()</code><br/>→ INACTIVE</td><td>建立通信、核对身份/接口/PDO；安全读取状态</td><td>设备少轴/身份错/配置不完整不能成功</td></tr>
<tr><td><code>on_activate()</code><br/>→ ACTIVE</td><td>安全初始化命令，逐轴使能并等待新鲜确认</td><td>只发 enable 不够；部分成功要回滚</td></tr>
<tr><td><code>read()/write()</code></td><td>有界交换状态/命令，检查契约</td><td>返回 <code>return_type::ERROR</code> 传播运行故障</td></tr>
<tr><td><code>on_deactivate()</code><br/>→ INACTIVE</td><td>安全停止/撤销使能/抱闸并确认</td><td>无确认不能谎报 SUCCESS</td></tr>
<tr><td><code>on_cleanup()</code><br/>→ UNCONFIGURED</td><td>停止线程、释放通信和部分资源</td><td>不能留下仍可写的后台路径</td></tr>
<tr><td><code>on_error()</code></td><td>尽力进入安全、可诊断状态</td><td>SUCCESS → UNCONFIGURED；FAILURE/ERROR → FINALIZED</td></tr>
</tbody>
</table>

<p><strong>两类返回值：</strong>生命周期回调使用 <code>CallbackReturn::{SUCCESS,FAILURE,ERROR}</code>；周期 <code>read/write</code> 使用 <code>hardware_interface::return_type::{OK,ERROR}</code>。转换失败不会自动无限重试，恢复由上层明确触发。</p>

### Controller lifecycle 与接口 claim

```
UNCONFIGURED ──configure──→ INACTIVE ──activate/switch──→ ACTIVE
     ↑                         ↑                            │
     └──── cleanup ────────────┘──────── deactivate ───────┘

shutdown → FINALIZED；unload 由 Controller Manager 移除实例
```

<table>
<thead><tr><th>Controller 状态</th><th>典型行为</th><th>观察</th></tr></thead>
<tbody>
<tr><td>UNCONFIGURED</td><td>插件已加载，尚未建立运行配置</td><td><code>list_controllers</code></td></tr>
<tr><td>INACTIVE</td><td>已配置但不执行控制 update；不占用运行所需 command interfaces</td><td>接口声明、配置参数</td></tr>
<tr><td>ACTIVE</td><td>参与 update，认领所需接口并生成命令</td><td>claimed interfaces、update/diagnostics</td></tr>
<tr><td>FINALIZED</td><td>终态，不再参与控制</td><td>生命周期状态</td></tr>
</tbody>
</table>

<p>hardware ACTIVE 与 controller ACTIVE 是两项独立条件：硬件可运动不代表某 controller 正在运行；controller 想激活也必须先成功取得所需接口。</p>

### Activate 最小门槛

<ul class="compact">
<li>总线允许安全输出；通信健康。</li>
<li>六轴完整新鲜快照、初始速度/状态可接受。</li>
<li>命令初始化为安全值，避免跳变。</li>
<li>逐步写 Controlword；每步等待新鲜 Statusword。</li>
<li>全部必需轴 Operation enabled 后才 SUCCESS。</li>
</ul>

### Error / FINALIZED

<ul class="compact">
<li>安全反应不能等待软件回滚；STO 等由独立系统保障。</li>
<li>部分停止未确认：如项目约定，回调返回 ERROR。</li>
<li><code>on_error()</code> 仍失败 → FINALIZED。</li>
<li>FINALIZED 只证明软件终态；不证明零速、抱闸、断电。</li>
<li>恢复通常需修复原因并重启承载进程，再重建全部证据链。</li>
</ul>

### 工程速查 · 生命周期与启动命令

<table>
<thead>
<tr>
<th>回调/阶段</th>
<th>检查点</th>
</tr>
</thead>
<tbody>
<tr>
<td>on_init</td>
<td>参数、结构与缓冲分配，调用所用版本要求的父类初始化</td>
</tr>
<tr>
<td>on_configure</td>
<td>通信配置、身份/模式校验、超时与资源清理路径</td>
</tr>
<tr>
<td>on_activate</td>
<td>确认反馈有效、初始化本模式命令、验证驱动使能结果</td>
</tr>
<tr>
<td>on_deactivate</td>
<td>按设备/负载方案完成停止、制动与输出门控</td>
</tr>
<tr>
<td>on_cleanup / on_shutdown</td>
<td>清理通信和线程，不能由回调名称推断已物理断电</td>
</tr>
</tbody>
</table>

<p>位置模式首帧使用有效实测位置，不盲目清零；检查 NaN、单位/符号、状态年龄和命令变化率。Inactive 可读状态，Jazzy 硬件 write/命令输出仍需要插件门控，不能当作 EtherCAT Safe-Op 的自动映射。</p>

<p>回调 SUCCESS/FAILURE/ERROR 分开处理。硬件 read/write 返回 ERROR 进入硬件 on_error；on_error SUCCESS 后回 Unconfigured，FAILURE/ERROR 后到 Finalized。控制器 update 错误另查对应控制器/管理器行为。</p>

<p>依据：硬件生命周期 [6]、I/O 错误 [7]。</p>

## 一个正常控制周期

```
t_k 开始
1. read(time, period)
   取得已原子发布的 StateSnapshot
   检查 valid/full/fault/WKC/age/skew → 发布 state interfaces → OK
2. controller.update(time, period)
   使用 state interfaces + 实际 period 计算 command
3. write(time, period)
   读取 command interfaces → 形成 CommandSnapshot → 非阻塞交接 → OK
4. 通信线程
   获取最新 command → 编码/发送 → 成功后更新 last_tx_at / tx_seq
下一通信周期产生新 Inputs → 新 StateSnapshot
```

<p><code>period</code> 是相邻 update 起始时间差，不是 update 函数执行耗时。积分/差分使用实际 period，不要硬编码 <code>0.002</code>。</p>

## 状态快照契约

落实到硬件插件接口时，先约定 read() 可以提交什么：轴的名称和顺序、批次标识、采样时刻，以及缺轴或超时如何返回。这样 controller 取得一组 state interfaces 时，才知道这组数满足哪些使用条件。下列字段可用于逐项核查。

```
通信线程：
  在 next_snapshot 中收齐六轴 → 解码/校验 → 记录 received_at/sequence
  → 检查 valid_axes_mask、batch、WKC/valid、age、skew、drive fault
  → 一次性原子发布整份快照

read()：
  一次取得整份已发布快照 → 检查 → 一次发布全部 state interfaces
```

<table>
<thead><tr><th>字段/检查</th><th>正常条件</th><th>失败</th></tr></thead>
<tbody>
<tr><td><code>valid_axes_mask</code></td><td>全部必需轴有效</td><td>缺少必需轴时拒绝本批</td></tr>
<tr><td><code>sequence/batch</code></td><td>属于同一采集批次/周期定义</td><td>撕裂快照</td></tr>
<tr><td><code>received_at</code></td><td><code>now - received_at ≤ state_timeout</code></td><td><code>read() ERROR</code></td></tr>
<tr><td><code>max_skew</code></td><td>同一时基下最晚与最早采样的差值 ≤ 允许时差</td><td>不提交候选快照</td></tr>
<tr><td><code>comm_fault/WKC</code></td><td>总线数据有效</td><td>不把看似齐全的数据发布</td></tr>
<tr><td>CiA 402/fault</td><td>满足当前生命周期契约</td><td>记录具体 drive fault</td></tr>
</tbody>
</table>

<p>设主机在 100 ms 收到一批反馈，在 102 ms 读取，能算出的是收到后经过了 2 ms。即使这一项合格，也可能读到总线之前已滞留的样本。若控制器还要求限制测量年龄，应保留可比较的采样时戳，另行检查最老样本。只有接收时戳时，应将可观测量标为接收间隔或接收后经过时间。</p>

## 命令交接与发送证据

```
controller command interfaces
→ write() 构造 command_seq=N
→ try_set()/handoff 成功          = 实时侧交接成功
→ comm thread try_get()
→ bus_send 成功                   = 主机侧总线发送成功
→ 驱动新鲜 Statusword/actual 响应 = 接收/应用/运动的后续证据
```

<p>最新值控制目标通常使用单槽 latest-value box；如果每条离散命令都不可丢，改用有界队列，并定义容量、满队列策略和时限。通信线程只有实际发送成功后才能更新 <code>last_tx_at</code>。</p>

## 四个 timeout，各有主人

<table>
<thead><tr><th>超时</th><th>测量</th><th>责任层</th><th>典型处理</th></tr></thead>
<tbody>
<tr><td><code>reference_timeout</code></td><td>上层最后有效目标 age</td><td>controller</td><td>保持位置、零速、安全停止或报错，按项目定义</td></tr>
<tr><td><code>handoff_timeout</code></td><td>command 无法交给通信线程多久</td><td><code>write()</code></td><td>有界容忍；持续失败 → ERROR</td></tr>
<tr><td><code>tx_timeout</code></td><td>最后一次主机侧实际发送成功 age</td><td>hardware/通信层</td><td><code>write() ERROR</code>；不能等反馈也坏</td></tr>
<tr><td><code>state_timeout</code></td><td>最后有效完整反馈 age</td><td><code>read()</code></td><td><code>read() ERROR</code></td></tr>
<tr><td>drive watchdog</td><td>驱动多久没收到约定过程数据</td><td>驱动/从站</td><td>设备侧安全响应；主机软件失效后的后盾</td></tr>
</tbody>
</table>

<p>阈值按实际生产周期、允许丢帧、抖动和安全反应时间配置，不由 controller update_rate 自动推导。使用 <code>steady_clock</code> 做 duration/age。</p>

### 工程速查 · 常见问题先查

<table>
<thead>
<tr>
<th>现象</th>
<th>先查</th>
</tr>
</thead>
<tbody>
<tr>
<td>激活失败</td>
<td>硬件状态、接口 claim、驱动握手、命令初值</td>
</tr>
<tr>
<td>关节启动跳变</td>
<td>实际位置有效性、模式、零值/旧命令、单位和变化率</td>
</tr>
<tr>
<td>RT 抖动</td>
<td>日志/分配/等待、快照年龄、总线阻塞与整周期耗时</td>
</tr>
<tr>
<td>停用后仍输出</td>
<td>HWI 输出门控与驱动器实际状态，不只看 controller inactive</td>
</tr>
<tr>
<td>组切换部分成功</td>
<td>各控制器实际状态、接口资源与应用恢复策略</td>
</tr>
</tbody>
</table>

<p>停止、抱闸、失联和恢复需要驱动器与机械负载证据，不能统一套用零力矩、保持最后命令或碰撞后退。分别检查心跳周期、超时阈值和设备端的实际故障响应。</p>

## 实时线程硬边界

<table>
<thead><tr><th>实时 read/update/write 中避免</th><th>放在哪里</th></tr></thead>
<tbody>
<tr><td>阻塞 socket/CAN/EtherCAT I/O、无界等待、sleep</td><td>专用通信线程；实时侧看 timeout/fault</td></tr>
<tr><td>动态分配、容器扩容、字符串拼接、格式化</td><td>init/configure 预分配；故障只写固定结构</td></tr>
<tr><td>普通日志洪泛、文件/网络/参数服务、ROS service</td><td>非实时诊断线程；实时侧计数/错误码/时间戳</td></tr>
<tr><td>可能无限阻塞的 mutex/condition_variable</td><td>RealtimeBuffer/ThreadSafeBox/原子量；有界尝试</td></tr>
<tr><td>进程创建、插件加载、设备发现、生命周期长等待</td><td>非实时生命周期/管理线程</td></tr>
<tr><td>异常穿过周期边界、页错误、未锁内存</td><td>启动前准备；捕获并转固定错误状态</td></tr>
</tbody>
</table>

<p>实时性要求最坏情况有上界，不是平均很快。观测：execution time、period/jitter、deadline miss、连续超期、通信 age。</p>

### 工程速查 · 实时数据路径

<p>默认同步路径是 read → active controllers update → write。异步组件需另核线程与同步。循环中避免分配、阻塞锁、日志和无界 I/O，整个链路共同满足周期预算。</p>

<ul>
<li>Non-RT → RT 最新快照：<code>RealtimeBuffer::writeFromNonRT()</code> / <code>readFromRT()</code>；RT 侧 try-lock 失败沿用旧快照，不是完全无锁。检查时间戳，类型赋值必须有界，不能长时间持有读指针。</li>
<li>RT → Non-RT 诊断：固定大小数据的 RealtimePublisher 或经验证的有界队列，队满/锁竞争有明确策略；没有 <code>writeFromRT()</code> API。</li>
<li>原子标量需核对目标类型的平台 lock-free 能力；多个原子不会自动组成一致快照。</li>
<li>参数、SDO 与重配置由非实时路径处理，不能靠“用了 Service”断言无阻塞。</li>
</ul>

<p>依据：RealtimeBuffer 源码 [8]、realtime_tools [9]。</p>

## 三只时钟

<table>
<thead><tr><th>频率</th><th>谁配置/决定</th><th>关系</th></tr></thead>
<tbody>
<tr><td>Controller Manager update rate</td><td>controller_manager 参数</td><td>主 read/update/write 调度基准</td></tr>
<tr><td>Controller update rate</td><td>controller/异步 controller 配置</td><td>可低于或独立于 manager，按 Jazzy 能力/配置</td></tr>
<tr><td>Hardware rw/通信周期</td><td>hardware info、插件、fieldbus master/线程</td><td>不会由 controller update_rate 自动设置</td></tr>
</tbody>
</table>

```
通信 100 Hz，控制 500 Hz：每个新状态通常被控制器使用约 5 次
控制 100 Hz，通信 500 Hz：控制周期通常只取当前最新状态；中间状态不必逐个消费
命令是否每个通信周期改变，取决于 controller/插值/驱动模式
```

### 补充判据 · 控制频率、广播器与实时性

<h4>2. <code>joint_state_broadcaster</code></h4>

<p>它在自己的 <code>update()</code> 阶段读取状态、准备发布交接；实际 ROS 发布可由实时发布工具的非实时线程完成。</p>

<ul>
<li>它也消耗控制循环时间。</li>
<li>运动控制器不会因“更重要”而自动获得执行优先级。</li>
<li>发布少一次，不等于控制少执行一次。</li>
<li>状态话题频率不直接代表控制频率。</li>
</ul>

## Jazzy 常用观察命令

<table>
<thead><tr><th>目的</th><th>命令</th></tr></thead>
<tbody>
<tr><td>列 controller</td><td><code>ros2 control list_controllers</code></td></tr>
<tr><td>列硬件组件</td><td><code>ros2 control list_hardware_components -v</code></td></tr>
<tr><td>列 hardware interfaces</td><td><code>ros2 control list_hardware_interfaces</code></td></tr>
<tr><td>切换 controller</td><td><code>ros2 control switch_controllers --activate ... --deactivate ...</code></td></tr>
<tr><td>查看参数</td><td><code>ros2 param get /controller_manager update_rate</code></td></tr>
<tr><td>节点/话题/服务</td><td><code>ros2 node info /controller_manager</code><br/><code>ros2 topic hz ...</code></td></tr>
</tbody>
</table>

<p>控制器 claim 的接口、hardware lifecycle、总线状态、CiA 402 状态必须分别观察。命令选项随安装版本变化时先运行 <code>ros2 control COMMAND --help</code>。</p>

<details>

<summary>自查：这里如果说不清，就提问</summary>

<ul>
<li>为什么通信线程、read、state interfaces、update、command interfaces、write 不能省略任何一层？</li>
<li>一份完整快照可以重复读，为什么五新一旧不能发布？</li>
<li>handoff success、bus_send success、驱动应用分别需要什么证据？</li>
<li>reference/state/tx/drive-watchdog timeout 的主人是谁？</li>
<li>on_activate SUCCESS 到底承诺了什么？</li>
</ul>

</details>

<p>主读：ros2_control Jazzy Getting Started [10] · Controller Manager [11] · Hardware Components [12]。</p>

### 工程速查 · 状态与接口占用

<p>基线为 Jazzy 文档与 ros2_control 固定提交 <code>b558c3ab693fbf9aa472392cafc0c0f14f9fc549</code>。使用时须核对安装版本，使用时核对包版本与 <code>--help</code>；文档核对不等于已通过编译或真机验证。</p>

```bash
ros2 control list_controllers
ros2 control list_hardware_components
ros2 control list_hardware_interfaces
ros2 run controller_manager spawner <controller_name> --inactive
ros2 control set_controller_state <controller_name> active
ros2 control set_controller_state <controller_name> inactive
ros2 control set_hardware_component_state <hardware_name> active
```

<p>管理入口是 controller_manager，不把硬件组件假设成独立 lifecycle node。接口名、被谁 claim、硬件状态与控制器状态分别核对。</p>

<p>依据：CLI [13]。</p>

## 参考资料

<ol><li><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp">ros2_control · controller_manager.cpp</a>　控制器更新条件、接口释放与切换流程</li><li><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp">ros2_control · ros2_control_node.cpp</a>　周期起点、measured_period 与 read/update/write 调用顺序</li><li><a href="https://control.ros.org/jazzy/doc/ros2_control/hardware_interface/doc/writing_new_hardware_component.html">硬件接口开发</a></li><li><a href="https://control.ros.org/jazzy/doc/ros2_control/controller_manager/doc/controller_chaining.html">控制链</a></li><li><a href="https://github.com/ros-controls/ros2_control/blob/b558c3ab693fbf9aa472392cafc0c0f14f9fc549/controller_manager_msgs/srv/SwitchController.srv">SwitchController 固定源码</a></li><li><a href="https://control.ros.org/jazzy/doc/ros2_control/hardware_interface/doc/lifecycle_of_a_hardware_component.html">硬件生命周期</a></li><li><a href="https://control.ros.org/jazzy/doc/ros2_control/hardware_interface/doc/handling_errors_during_read_write.html">I/O 错误</a></li><li><a href="https://control.ros.org/jazzy/doc/api/realtime__buffer_8hpp_source.html">RealtimeBuffer 源码</a></li><li><a href="https://control.ros.org/jazzy/doc/realtime_tools/doc/index.html">realtime_tools</a></li><li><a href="https://control.ros.org/jazzy/doc/getting_started/getting_started.html">ros2_control Jazzy Getting Started</a></li><li><a href="https://control.ros.org/jazzy/doc/ros2_control/controller_manager/doc/userdoc.html">Controller Manager</a></li><li><a href="https://control.ros.org/jazzy/doc/ros2_control/hardware_interface/doc/hardware_components_userdoc.html">Hardware Components</a></li><li><a href="https://control.ros.org/jazzy/doc/ros2_control/ros2controlcli/doc/userdoc.html">CLI</a></li></ol>
