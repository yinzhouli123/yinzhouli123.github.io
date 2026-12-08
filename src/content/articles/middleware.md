---
title: "ROS 2 中间件与底盘通信排查"
summary: "能收到 /cmd_vel，底盘却不动？从目标订阅的完整名称、类型和 QoS 开始，沿控制器输出追到驱动反馈。"
category: "通信与调度"
date: "2026-12-07"
order: 4
readingTime: 17
search: {"sections": [{"heading": "底盘不动时，下一步查哪里？", "aliases": ["话题收不到", "收不到速度指令", "订阅没有消息", "/cmd_vel", "QoS"]}], "referenceTerms": ["/cmd_vel", "QoS"]}
lookup: {"task": "终端收到速度指令，底盘订阅能收到吗？", "section": "底盘不动时，下一步查哪里？", "checks": [{"key": "ros2 topic info /cmd_vel --verbose", "reading": "找到实际发布端与底盘订阅端，核对完整话题名、消息类型与 QoS。"}, {"key": "BEST_EFFORT → RELIABLE", "reading": "发布者只提供尽力传输时，要求可靠传输的订阅者无法匹配。另一个 echo 进程收到样本，只能证明它自己的接收链路。"}]}
---

## 一、通信与控制的分层

同一条速度消息可以送到多个订阅者。终端的 echo 进程和底盘控制器各有自己的端点，排查时要先找到控制器的订阅，再沿着它的输出查驱动反馈。

## 通信实体与职责

| 通信实体 | 在速度指令链路中做什么 |
| --- | --- |
| ROS 2 节点 | 发布者在话题上发送速度消息，订阅者按配置的 QoS 接收。底盘控制器负责把收到的指令转成控制输出。 |
| `rclcpp` / `rcl` | C++ 节点用 `rclcpp` 创建发布者和订阅者。它通过通用的 C 客户端库 `rcl` 调用中间件接口。 |
| RMW | 定义 ROS 2 使用中间件的统一接口。选用的 RMW 实现把发布、订阅等操作交给具体中间件。 |
| DDS | 规定数据发布、订阅及 QoS 等行为。Fast DDS 和 Cyclone DDS 都实现了这套标准。 |
| DDSI-RTPS | DDS 实现常用的网络互操作协议，约定通信双方如何在网上交换发现信息和数据。 |
| Zenoh | `rmw_zenoh_cpp` 是这个分支的 RMW 实现，使用 Zenoh 发现对端、传递数据，无需经过 DDS 或 RTPS。 |

表中列的是逻辑职责。样本实际可能在进程内直接交付，也可能在同机进程间走共享内存，或通过网络传输，取决于节点部署、实现和配置。

<span id="二ros2-通信链路"></span>

## 二、ROS 2 通信链路

机器人 A 上的相机节点发布 <span class="ros-topic">/camera/image</span>，机器人 B 上的感知节点订阅它。要查一帧图像停在哪里，可以沿这四步取证。各中间件实现内部的处理过程可能交叠。

### 1. 发现（Discovery）

- **做什么**　两端通过中间件发现对方，获知相机的发布端和感知节点的订阅端。
- **怎么查**　先核对两端的发现配置。走 DDS 时，查 `ROS_DOMAIN_ID` 和 Participant 使用的网络接口；配置依赖多播时，再查多播能否跨机到达。

### 2. 端点匹配（Matching）

- **做什么**　感知节点要收到图像，订阅端必须与相机发布端匹配。
- **怎么查**　用 `ros2 topic info /camera/image --verbose` 找到这两个端点，核对完整话题名、消息类型，再比较双方的 Reliability 和 Durability 是否兼容。

### 3. 数据传输（Data Delivery）

- **做什么**　相机发布一帧图像，中间件把样本传给已匹配的订阅端。
- **怎么查**　先确认相机持续发布，再查看两机间的数据路径和目标订阅端的接收情况。若图像缺帧，结合可靠性策略、历史深度、队列和资源限制排查。

### 4. 应用处理（Application Processing）

- **做什么**　机器人 B 的 Executor 调度订阅回调，感知节点读取图像并更新结果。
- **怎么查**　沿同一帧核对回调是否开始、耗时多久、结果是否更新。若后续还要驱动底盘，再分别核对控制器状态和硬件反馈。

> [!NOTE]
> **排障示例：底盘不动，手上的证据能说明什么？**
>
> - `ros2 topic list` 列出话题，只能确认工具发现了相关图信息。消息是否到达，要到订阅端查。
> - `ros2 topic echo /cmd_vel` 打印速度，说明这个命令行订阅者收到过样本。业务节点是否处理了指令，还要查它的回调。
> - 控制器输出非零值，说明它算出了命令。电机是否执行，要核对驱动反馈。
> - 电机驱动通信正常，仍需核对使能反馈、安全条件和实际运动。

## 三、DDS、Participant、RTPS 与发现机制

### 1. DDS 的几个核心对象

<table>
<thead>
<tr>
<th>对象</th>
<th>可以怎样理解</th>
</tr>
</thead>
<tbody>
<tr>
<td>Domain</td>
<td>通信逻辑隔离域；不同 <code>ROS_DOMAIN_ID</code> 通常不会在普通 DDS 配置下互相发现</td>
</tr>
<tr>
<td>DomainParticipant</td>
<td>节点进程或通信上下文参与 DDS Domain 的实体；一个进程不一定只对应一个 Participant</td>
</tr>
<tr>
<td>DataWriter</td>
<td>发布数据的一端，对应 ROS 2 Publisher 背后的写入实体</td>
</tr>
<tr>
<td>DataReader</td>
<td>接收数据的一端，对应 ROS 2 Subscriber 背后的读取实体</td>
</tr>
<tr>
<td>Discovery</td>
<td>让通信实体发现对方并了解对方的相关信息</td>
</tr>
<tr>
<td>RTPS</td>
<td>DDS 常见的线上互操作协议，用于发现和数据通信</td>
</tr>
</tbody>
</table>

<p><strong>ROS 2 Node 和 DDS Participant 不是一对一的固定关系。</strong> 具体如何映射取决于 ROS 2、RMW 实现和配置。</p>

### 2. 为什么节点能发现，却收不到消息？

<p id="controller-input-case"><strong>模拟排障：控制器已激活，却收不到遥控指令。</strong></p>

- **发布方**　遥控端发布 <span class="ros-topic">/cmd_vel</span>。
- **订阅方**　控制器订阅 <span class="ros-topic">/diff_drive_controller/cmd_vel</span>。

**观测**

- 控制器订阅的话题上有 1 个订阅端、0 个发布端。
- 另一个终端能用 `ros2 topic echo` 看到 <span class="ros-topic">/cmd_vel</span> 的样本。它只证明这个终端收到了消息。

**判读顺序**

1. 先核对重映射规则、两端解析后的完整话题名及消息类型。题中两个全名不同，遥控端的发布没有匹配到控制器的订阅。
2. 名称和类型匹配后，再比较发布端提供的 QoS（offered）与订阅端请求的 QoS（requested）。

<p>至少有四类可能性：</p>

<ul>
<li><strong>端点不匹配：</strong> 例如 QoS 不兼容，或者消息类型、话题配置有问题。</li>
<li><strong>数据路径有问题：</strong> 发现流量可达，但实际数据流量被防火墙、网络配置或其他因素阻断。</li>
<li><strong>发布端没有正常发数据：</strong> 发布频率为零、回调没有执行，或者发布逻辑未触发。</li>
<li><strong>接收端没有正常处理：</strong> Subscriber、Executor、应用回调或下游逻辑有问题。</li>
</ul>

<p>Discovery 与数据传输有关联，但不应该简单地认为它们是同一条数据流、使用完全相同的网络路径。</p>

### 补充判据 · 消息传输、QoS 与数据时间

#### 三种时间不要混淆

<table>
<thead>
<tr>
<th>时间</th>
<th>用途</th>
</tr>
</thead>
<tbody>
<tr>
<td>采样／产生时间</td>
<td>观测本身有多旧</td>
</tr>
<tr>
<td>本地接收时间</td>
<td>多久没收到新反馈</td>
</tr>
<tr>
<td>计算完成时间</td>
<td>结果是什么时候算出来的</td>
</tr>
</tbody>
</table>

![本例使用模拟数据。计算完成时，距传感器采样已过 10 ms，距本机收到这条反馈才过了 2 ms。](/figures/feedback-time-reference.svg)

要算本轮计算耗时，还需记录计算开始时刻。仅凭接收和完成时刻，只能算出两者相隔 2 ms。

<p>比较时间必须注意时间基准；跨设备采样时间还涉及同步。超时测量通常应使用合适的单调时钟。</p>

<hr/>

### 3. 多机通信要检查什么？

<table>
<thead>
<tr>
<th>检查项</th>
<th>作用</th>
<th>常见误区</th>
</tr>
</thead>
<tbody>
<tr>
<td><code>ROS_DOMAIN_ID</code></td>
<td>确认节点是否在预期的 Domain 中</td>
<td>IP 相通就以为 Domain 无关紧要</td>
</tr>
<tr>
<td>网络接口与路由</td>
<td>确认流量是否走了正确的网卡和路径</td>
<td>机器有多个网卡，却没有确认实际选路</td>
</tr>
<tr>
<td>UDP 与防火墙</td>
<td>检查发现和数据通信所需的流量</td>
<td>只检查 ICMP 的 <code>ping</code></td>
</tr>
<tr>
<td>多播</td>
<td>检查当前 DDS 发现配置是否依赖多播，以及多播能否通过网络</td>
<td>认为跨网段多播一定能正常工作</td>
</tr>
<tr>
<td>容器网络</td>
<td>检查 Docker 网络模式、UDP、接口和多播行为</td>
<td>容器能访问宿主机，就认为 DDS 一定正常</td>
</tr>
<tr>
<td>RMW 实现与配置</td>
<td>确认两端使用的实现、发现配置和兼容性</td>
<td>认为只要话题名相同就必然互通</td>
</tr>
</tbody>
</table>

<p>常用命令：</p>

```bash
echo "$ROS_DOMAIN_ID"
echo "$RMW_IMPLEMENTATION"
ros2 doctor --report
ros2 node list
ros2 topic list
ros2 multicast receive  # 本机等待；在对端另一终端执行 ros2 multicast send
```

<p><code>ros2 multicast receive</code> 需要和另一端配合测试发送；具体命令支持与网络行为取决于当前 ROS 2 安装。<code>ros2 doctor --report</code> 可以帮助检查环境，但它不是 DDS 网络可达性的完整证明。</p>

## 四、QoS 策略与端点兼容性

<p>QoS（Quality of Service）决定通信的某些交付、历史数据和状态约束。选型时分别核对策略含义、端点兼容性与缓存或时延代价。</p>

### 1. 五项核心策略

<section class="qos-policy">
<h4>Reliability：可靠性</h4>
<ul>
<li><code>RELIABLE</code>：中间件尝试可靠交付样本，通常涉及确认和重传机制。</li>
<li><code>BEST_EFFORT</code>：不保证每个样本都成功交付，适合某些更重视新鲜度的流。</li>
</ul>

<p>典型场景：高频相机数据可能使用 BEST_EFFORT；关键状态数据可能考虑 RELIABLE，但应根据实际需求决定。</p>
</section>

<section class="qos-policy">
<h4>Durability：持久性</h4>
<ul>
<li><code>VOLATILE</code>：不要求为晚加入的订阅者提供此前的历史样本。</li>
<li><code>TRANSIENT_LOCAL</code>：发布者在存活期间保留历史样本，供兼容的订阅者获取。</li>
</ul>

<p>典型场景：晚启动的节点仍需获取最新地图、配置或状态快照。</p>
</section>

<section class="qos-policy">
<h4>History：历史策略</h4>
<ul>
<li><code>KEEP_LAST(N)</code>：保留最近 N 个样本。</li>
<li><code>KEEP_ALL</code>：请求保留全部历史样本，但仍受实现和资源限制约束。</li>
</ul>

<p>注意：KEEP_ALL 不意味着内存无限，也不代表不会丢数据。</p>
</section>

<section class="qos-policy">
<h4>Depth：队列深度</h4>
<p>通常与 <code>KEEP_LAST</code> 配合使用。Depth=1 表示只保留最近一个历史样本。</p>

<p>适合“最新状态优先”的部分场景，但不能单独保证低延迟或实时性。</p>
</section>

<section class="qos-policy">
<h4>Deadline / Liveliness：时间与存活状态</h4>
<ul>
<li>Deadline：对预期的数据更新间隔进行约束和监测。</li>
<li>Liveliness：监测发布实体是否被认为仍然存活。</li>
</ul>

<p>它们可以提供状态信息，停车与业务恢复由应用逻辑负责。</p>
</section>

### 2. QoS 兼容性：必须会判断

<p>判断兼容性要从订阅者提出的要求出发：写端提供的服务必须满足读端所要求的保证。读者允许丢包时，可以接收可靠写端提供的数据；读者要求可靠传输时，best effort 写端无法提供这一保证。因此两个方向互换，结果可能不同。以下表格只判断所列策略。</p>

<table>
<thead>
<tr>
<th>Publisher offered</th>
<th>Subscriber requested</th>
<th>结果</th>
</tr>
</thead>
<tbody>
<tr>
<td>RELIABLE</td>
<td>RELIABLE</td>
<td>兼容</td>
</tr>
<tr>
<td>RELIABLE</td>
<td>BEST_EFFORT</td>
<td>兼容</td>
</tr>
<tr>
<td>BEST_EFFORT</td>
<td>BEST_EFFORT</td>
<td>兼容</td>
</tr>
<tr>
<td>BEST_EFFORT</td>
<td>RELIABLE</td>
<td><strong>不兼容</strong></td>
</tr>
</tbody>
</table>

> [!TIP]
> **速记 · 发布端提供，订阅端要求。**
>
> 只看 Reliability，`BEST_EFFORT` 订阅端可匹配 `BEST_EFFORT` 或 `RELIABLE` 发布端；`RELIABLE` 订阅端要求 `RELIABLE` 发布端。

<p>Durability 的常见情况：</p>

<table>
<thead>
<tr>
<th>Publisher offered</th>
<th>Subscriber requested</th>
<th>结果</th>
</tr>
</thead>
<tbody>
<tr>
<td>VOLATILE</td>
<td>VOLATILE</td>
<td>兼容</td>
</tr>
<tr>
<td>TRANSIENT_LOCAL</td>
<td>VOLATILE</td>
<td>兼容</td>
</tr>
<tr>
<td>VOLATILE</td>
<td>TRANSIENT_LOCAL</td>
<td>不兼容</td>
</tr>
<tr>
<td>TRANSIENT_LOCAL</td>
<td>TRANSIENT_LOCAL</td>
<td>兼容</td>
</tr>
</tbody>
</table>

<p>实际判断应以 ROS 2 当前版本支持的 QoS 兼容规则为准；其他策略也可能影响端点是否匹配。</p>

### 3. Deadline、Liveliness 与安全停车

<p>假设 <span class="ros-topic">/cmd_vel</span> 在 0.5 秒内没有新消息：</p>

<ul>
<li>Deadline 可以帮助检测更新间隔是否违反预期。</li>
<li>Liveliness 可以帮助监测发布实体的存活状态。</li>
<li>电机停机动作由控制与驱动层实现。</li>
</ul>

<p>安全停车通常需要应用、控制器、驱动或安全系统实现相应逻辑，例如 command timeout、watchdog、保护性停止及明确的复位流程。</p>

> **工程原则**　通信 QoS 是机制，安全策略是系统行为。

## 五、RMW、Fast DDS、Cyclone DDS 与 Zenoh

<p>这一部分的目标是：看到配置项时，能判断它改变的是哪一层。</p>

### 1. 常见通信路径

<table>
<thead>
<tr>
<th>名称</th>
<th>定位</th>
<th>你应该记住什么</th>
</tr>
</thead>
<tbody>
<tr>
<td><code>rmw_fastrtps_cpp</code></td>
<td>使用 Fast DDS 的 ROS 2 RMW 实现</td>
<td>ROS 2 应用通过 RMW 使用 Fast DDS</td>
</tr>
<tr>
<td><code>rmw_cyclonedds_cpp</code></td>
<td>使用 Cyclone DDS 的 ROS 2 RMW 实现</td>
<td>也是 DDS 路径，但实现和配置可能不同</td>
</tr>
<tr>
<td><code>rmw_zenoh_cpp</code></td>
<td>使用 Zenoh 的 ROS 2 RMW 实现</td>
<td>不是 DDS 实现；发现和数据通信采用 Zenoh 机制</td>
</tr>
</tbody>
</table>

<p><code>RMW_IMPLEMENTATION</code> 用于选择当前环境要使用的 RMW 实现，例如：</p>

```bash
echo "$RMW_IMPLEMENTATION"
```

<p>如果环境变量没有显式设置，ROS 2 也可能使用安装环境中的默认实现。切换 RMW 通常需要确保对应实现已经安装，并在启动节点前设置好环境。</p>

### 2. 什么情况下考虑 Zenoh？

跨网段、多站点部署需要集中管理通信路径时，可以评估 Zenoh 的路由能力。先核对两端的 RMW、路由、端口、防火墙及网络拓扑；一端用 DDS、另一端用 Zenoh 时，同名话题仍需相应桥接。再根据现有故障与部署维护成本决定是否切换。

## 六、从 <span class="ros-topic">/cmd_vel</span> 到电机：完整工程链路

假设遥控节点发出了非零速度，底盘仍停在原地。沿指令传递的方向，找出最后一个有证据的环节。

1. **发布端**　确认消息是否真的发布，话题名、类型与频率是否正确。
2. **ROS 通信**　确认订阅关系、QoS 兼容性、数据是否到达目标节点。
3. **控制器**　确认控制器 active，输入接口与命令格式匹配。
4. **控制器输出**　确认计算出的轮速或关节命令符合预期。
5. **硬件接口**　确认 command interfaces、claimed 状态以及 write() 中的命令。
6. **驱动与安全**　检查电机使能反馈、通信状态、保护性停止和复位条件。
7. **实际运动**　比较目标轮速与实测轮速，并验证底盘运动结果。

### 底盘不动时，下一步查哪里？<span id="分层证据与诊断边界"></span><span id="八分层诊断流程"></span>

发了 <span class="ros-topic">/cmd_vel</span>，底盘仍不动。沿图从上往下查，每个“是”都要有对应端点的记录支撑。终端里的 `ros2 topic echo` 只证明观察端收到样本；第三个判断要看底盘订阅端自己的接收记录。

![底盘不动时的五个判断。证据成立就向下，异常时向右核查本层；缺少记录时先补证据。](/figures/cmd-vel-diagnostic-flow.svg)

<details>
<summary>流程图文字版</summary>
<ol>
<li>两端能否发现彼此的端点？若看不到，核对发现配置、通信域和网络接口。</li>
<li>话题名、类型与 QoS 是否匹配？逐项比较发布端和目标订阅端的实际配置。</li>
<li>目标订阅端收到新样本了吗？查发布与接收记录；本机正常而跨机失败时，检查实际传输路径、防火墙和容器网络。</li>
<li>控制器按新指令更新目标了吗？若没有，查订阅回调、控制器状态和输出。</li>
<li>实测运动是否跟上目标？若有偏差，核对硬件写出、使能反馈和保护状态。</li>
</ol>
</details>

假设底盘同时有两处故障：控制器订阅错了话题，驱动也因使能反馈超时进入保护性停止。

1. 先对照遥控端与控制器的完整话题名。修正订阅后，检查控制器是否已按新指令更新目标轮速。
2. 目标已更新而底盘仍不动，再沿硬件写出追到驱动。查清使能反馈超时的原因，满足设备规定的复位条件后，再复位并低速验证。

## RViz 重开后收不到旧地图

地图服务保持运行，重开 RViz 后看不到地图，重发地图又能显示。先在故障仍在时运行 `ros2 topic info /map --verbose`，核对发布者和 RViz 的实际端点、Reliability 与 Durability。发布者提供 Transient Local，晚到读者请求 Volatile 时，双方可以交换新样本，读者却取不到先前的地图。

一次助手运行的本机对照使用 macOS arm64、Python 3.13.5 和 cyclonedds 11.1.0，用整数代表地图。发布者保持存活，两个晚到读者都已匹配；重发前，Volatile 读者为空，Transient Local 读者取到 1。发布者发 2 后，两者都收到 2。这次观测覆盖原生 Cyclone DDS。Jazzy 的地图节点、RViz 渲染与现场故障仍需分别取证。

## 七、常用命令速查表

<span id="1-ros2-通信观察"></span>

### 1. ROS 2 通信观察

<table>
<thead>
<tr>
<th>命令</th>
<th>主要用途</th>
<th>注意事项</th>
</tr>
</thead>
<tbody>
<tr>
<td><code>ros2 node list</code></td>
<td>查看可发现的节点</td>
<td>不证明节点业务正常</td>
</tr>
<tr>
<td><code>ros2 topic list</code></td>
<td>查看可发现的话题</td>
<td>不证明正在发布数据</td>
</tr>
<tr>
<td><code>ros2 topic info -v /topic</code></td>
<td>查看类型、端点及 QoS 信息</td>
<td>是排查 QoS 不匹配的关键命令</td>
</tr>
<tr>
<td><code>ros2 topic echo /topic</code></td>
<td>观察样本</td>
<td>CLI 自己也是订阅者，可能受其 QoS 影响</td>
</tr>
<tr>
<td><code>ros2 topic hz /topic</code></td>
<td>估计收到消息的频率</td>
<td>结果受采样、调度和接收路径影响</td>
</tr>
<tr>
<td><code>ros2 doctor --report</code></td>
<td>检查 ROS 环境信息</td>
<td>不是完整的网络诊断工具</td>
</tr>
<tr>
<td><code>ros2 multicast receive</code></td>
<td>辅助检查多播可达性</td>
<td>需要对端配合，不能证明所有 DDS 流量都正常</td>
</tr>
</tbody>
</table>

### 2. 环境和网络

```bash
echo "$ROS_DISTRO"
echo "$ROS_DOMAIN_ID"
echo "$RMW_IMPLEMENTATION"
ip addr
ip route
read -r -p "对端 IP: " peer
ping -c 4 "$peer"  # 比较丢包和往返时间，再检查 DDS 端点发现
```

<p><code>ping</code> 主要测试 IP 层的 ICMP 可达性，不等于 ROS 2 通信成功。</p>

### 3. ros2_control 排查

```bash
# 目标控制器是否 active？
ros2 control list_controllers

# 硬件组件处于哪个生命周期状态？
ros2 control list_hardware_components

# 所需命令接口、状态接口是否列出？
# 命令接口是否显示 claimed？
ros2 control list_hardware_interfaces
```

要确认哪个控制器占用了接口，还需交叉核对控制器侧的接口信息。驱动是否使能、实际运动是否跟上目标，要看设备反馈。

<p>这些命令的可用性、参数和输出格式会因 ROS 2 发行版、<code>ros2_control</code> 版本及硬件插件而异。</p>

## 八、概念对照<span id="九概念对照"></span>

<table>
<thead>
<tr>
<th>容易混淆的概念</th>
<th>正确理解</th>
</tr>
</thead>
<tbody>
<tr>
<td>话题存在 vs. 有消息</td>
<td>话题存在不代表正在发布数据</td>
</tr>
<tr>
<td>发现成功 vs. 数据可达</td>
<td>发现和数据传输可能遇到不同的问题</td>
</tr>
<tr>
<td><code>ping</code> 通 vs. ROS 2 正常</td>
<td>ICMP 通不代表多播、UDP 和 DDS 路径正常</td>
</tr>
<tr>
<td>RELIABLE vs. 一定不丢</td>
<td>RELIABLE 是中间件交付保证，不等于应用端绝对不丢、不延迟</td>
</tr>
<tr>
<td>TRANSIENT_LOCAL vs. 磁盘持久化</td>
<td>它是发布者存活期间的本地历史样本保留机制</td>
</tr>
<tr>
<td>Depth 1 vs. BEST_EFFORT</td>
<td>一个是历史深度，一个是可靠性策略</td>
</tr>
<tr>
<td>Deadline vs. 自动停车</td>
<td>Deadline 能检测时间约束，安全动作需要其他逻辑实现</td>
</tr>
<tr>
<td>DDS vs. Fast DDS</td>
<td>DDS 是标准，Fast DDS 是实现</td>
</tr>
<tr>
<td>DDS vs. Zenoh</td>
<td>两者是不同的通信技术路径</td>
</tr>
<tr>
<td>控制器 active vs. 机器人可运动</td>
<td>下游驱动、安全条件和硬件执行仍需正常</td>
</tr>
</tbody>
</table>

<section class="takeaway" aria-labelledby="takeaways" id="带走三点">
<div id="takeaway"></div>

## Takeaways

- 话题出现在 `ros2 topic list` 里，只能确认它已被工具发现。要判断业务节点是否处理了样本，查目标订阅端的接收记录和回调。
- 判断反馈有多旧，先把采样时刻和观察时刻换算到同一时间基准，再取两者之差。从上次本地接收算起，得到的是多久没收到新反馈。
- 收到 Deadline 或 Liveliness 事件后，查应用如何处理该事件，再核对控制器输出和驱动反馈，才能判断底盘是否按预期停车。

</section>

## 参考资料

<ol><li><a href="https://github.com/ros2/ros2_documentation/blob/jazzy/source/Concepts/Intermediate/About-Quality-of-Service-Settings.rst">ROS 2 Jazzy · Quality of Service settings</a>　history、depth 及端点兼容性</li><li><a href="https://github.com/ros2/rmw_zenoh/blob/rolling/docs/design.md">rmw_zenoh · Design</a>　基于 Zenoh 的 RMW 实现与发现机制</li></ol>
