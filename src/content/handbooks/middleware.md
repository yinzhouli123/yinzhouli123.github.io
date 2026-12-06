---
title: "ROS 2 中间件与底盘通信排查"
summary: "整理 DDS 发现机制、QoS 兼容性匹配、域隔离与底盘通信断连的逐层诊断顺序。"
category: "通信与调度"
date: "2026-12-04"
order: 2
readingTime: 18
shortTitle: "DDS 与 ROS 2 中间件"
spineColor: "#2b7a6c"
---

## 一、通信与控制的分层

<p>ROS 2 中间件学习最重要的不是背诵某个 API，而是理解：<strong>发现到对方、建立兼容通信、传递数据、执行控制，是不同的环节。一个环节成功，不代表后面的环节也成功。</strong></p>

<p><strong>应用层：ROS 2 Node</strong>
Publisher / Subscriber / Topic / Message / QoS</p>

<p>rclcpp → rcl</p>

<p><strong>RMW：ROS Middleware Interface</strong>
把 ROS 2 的通信接口映射到具体中间件实现</p>

<p>具体中间件实现</p>

<p><strong>DDS 路径</strong>
Fast DDS / Cyclone DDS
常见情况下使用 DDSI-RTPS 进行网络通信</p>

<p><strong>Zenoh 路径</strong>
rmw_zenoh_cpp
使用 Zenoh 的通信机制与配置</p>

<p><strong>网络 / 对端 / 数据接收</strong>
发现、端点匹配、数据传输、QoS 兼容</p>

<p>注意：上图是帮助理解的逻辑分层，并不表示每条消息都必须经过一个独立的网络跳点。具体通信可能走本机共享内存、进程内优化或网络传输等路径，取决于实现和配置。</p>

## 通信实体与职责

<table>
<thead>
<tr>
<th>概念</th>
<th>它是什么</th>
<th>不要把它理解成</th>
</tr>
</thead>
<tbody>
<tr>
<td>ROS 2</td>
<td>机器人软件通信与运行框架</td>
<td>某一种 DDS 实现</td>
</tr>
<tr>
<td><code>rclcpp</code> / <code>rcl</code></td>
<td>C++ / 通用 ROS 客户端库</td>
<td>DDS 本身</td>
</tr>
<tr>
<td>RMW</td>
<td>ROS 中间件接口层</td>
<td>一种具体的网络协议</td>
</tr>
<tr>
<td>DDS</td>
<td>数据分发中间件标准</td>
<td>Fast DDS 这个单独的软件</td>
</tr>
<tr>
<td>Fast DDS / Cyclone DDS</td>
<td>DDS 的具体实现</td>
<td>两个 ROS 2 节点之间必然直接使用的应用 API</td>
</tr>
<tr>
<td>RTPS</td>
<td>DDS 常用的线上互操作协议</td>
<td>QoS 或 ROS Topic</td>
</tr>
<tr>
<td>Zenoh</td>
<td>另一种通信技术与生态</td>
<td>DDS 的另一个名字</td>
</tr>
</tbody>
</table>

<p><strong>核心记忆：</strong> ROS 2 的 Topic 是应用层抽象；RMW 是适配接口；DDS/Zenoh 才是更靠近底层的通信技术路径。</p>

## 二、ROS 2 通信链路

<p>假设机器人 A 上的相机节点发布 <code>/camera/image</code>，机器人 B 上的感知节点订阅它。</p>

<p>整个过程可以分为四个阶段。</p>

<p><strong>发现（Discovery）</strong></p>

<p>节点所在的中间件发现对端的通信实体，了解对方有哪些发布者、订阅者及相关信息。</p>

<p>重点：网络发现机制、ROS_DOMAIN_ID、Participant、网络接口和多播等。</p>

<p><strong>端点匹配（Matching）</strong></p>

<p>发布者和订阅者需要在话题、消息类型及 QoS 等方面满足匹配要求。</p>

<p>重点：Topic 名称、类型、Reliability、Durability 等。</p>

<p><strong>数据传输（Data Delivery）</strong></p>

<p>发布者产生样本，中间件根据通信实现和配置，把数据传递给匹配的订阅者。</p>

<p>重点：网络数据路径、传输可靠性、历史样本、队列、资源限制。</p>

<p><strong>应用处理（Application Processing）</strong></p>

<p>订阅回调执行，应用解析消息、更新状态，之后可能再向控制器或硬件下发命令。</p>

<p>重点：Executor 调度、回调耗时、应用逻辑、控制器状态和硬件反馈。</p>

<p>这四个阶段并不是所有实现内部严格分离的四个步骤，但很适合用于排障。</p>

<p>例如：</p>

<ul>
<li><code>ros2 topic list</code> 能看到话题：只能说明工具发现了相关图结构信息，<strong>不能证明消息正在到达</strong>。</li>
<li><code>ros2 topic echo</code> 能收到消息：证明这个 CLI 订阅者收到了样本，<strong>不证明目标业务节点处理成功</strong>。</li>
<li>控制器输出有非零值：不证明硬件驱动已经将命令执行到电机。</li>
<li>电机驱动通信正常：也不证明驱动使能、安全条件和机械执行都正常。</li>
</ul>

## 三、DDS、Participant、RTPS 与发现机制

## 1. DDS 的几个核心对象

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

## 2. 为什么节点能发现，却收不到消息？

<p><strong>模拟排障：控制器输入话题</strong>　在此模拟场景中，遥控端发布 /cmd_vel，已激活的控制器订阅 /diff_drive_controller/cmd_vel。后一个话题有一个订阅端、零个发布端。先核对完整名称、重映射和类型，再查看 offered/requested QoS。另一个终端能 echo 到 /cmd_vel，只证明那个终端收到了样本。</p>

<p>至少有四类可能性：</p>

<ol>
<li><strong>端点不匹配：</strong> 例如 QoS 不兼容，或者消息类型、话题配置有问题。</li>
<li><strong>数据路径有问题：</strong> 发现流量可达，但实际数据流量被防火墙、网络配置或其他因素阻断。</li>
<li><strong>发布端没有正常发数据：</strong> 发布频率为零、回调没有执行，或者发布逻辑未触发。</li>
<li><strong>接收端没有正常处理：</strong> Subscriber、Executor、应用回调或下游逻辑有问题。</li>
</ol>

<p>Discovery 与数据传输有关联，但不应该简单地认为它们是同一条数据流、使用完全相同的网络路径。</p>

### 补充判据 · 消息传输、QoS 与数据时间

<h4>3. 三种时间不要混淆</h4>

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

<p><strong>结果刚算完，不代表它描述的是当前状态。</strong></p>

<p>比较时间必须注意时间基准；跨设备采样时间还涉及同步。超时测量通常应使用合适的单调时钟。</p>

<hr/>

## 3. 多机通信要检查什么？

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
ros2 multicast receive
```

<p><code>ros2 multicast receive</code> 需要和另一端配合测试发送；具体命令支持与网络行为取决于当前 ROS 2 安装。<code>ros2 doctor --report</code> 可以帮助检查环境，但它不是 DDS 网络可达性的完整证明。</p>

## 四、QoS 策略与端点兼容性

<p>QoS（Quality of Service）决定通信的某些交付、历史数据和状态约束。选型时分别核对策略含义、端点兼容性与缓存或时延代价。</p>

## 1. 五项核心策略

<p><strong>Reliability：可靠性</strong></p>

<ul>
<li><code>RELIABLE</code>：中间件尝试可靠交付样本，通常涉及确认和重传机制。</li>
<li><code>BEST_EFFORT</code>：不保证每个样本都成功交付，适合某些更重视新鲜度的流。</li>
</ul>

<p>典型场景：高频相机数据可能使用 BEST_EFFORT；关键状态数据可能考虑 RELIABLE，但应根据实际需求决定。</p>

<p><strong>Durability：持久性</strong></p>

<ul>
<li><code>VOLATILE</code>：不要求为晚加入的订阅者提供此前的历史样本。</li>
<li><code>TRANSIENT_LOCAL</code>：发布者在存活期间保留历史样本，供兼容的订阅者获取。</li>
</ul>

<p>典型场景：晚启动的节点仍需获取最新地图、配置或状态快照。</p>

<p><strong>History：历史策略</strong></p>

<ul>
<li><code>KEEP_LAST(N)</code>：保留最近 N 个样本。</li>
<li><code>KEEP_ALL</code>：请求保留全部历史样本，但仍受实现和资源限制约束。</li>
</ul>

<p>注意：KEEP_ALL 不意味着内存无限，也不代表不会丢数据。</p>

<p><strong>Depth：队列深度</strong></p>

<p>通常与 <code>KEEP_LAST</code> 配合使用。Depth=1 表示只保留最近一个历史样本。</p>

<p>适合“最新状态优先”的部分场景，但不能单独保证低延迟或实时性。</p>

<p><strong>Deadline / Liveliness：时间与存活状态</strong></p>

<ul>
<li>Deadline：对预期的数据更新间隔进行约束和监测。</li>
<li>Liveliness：监测发布实体是否被认为仍然存活。</li>
</ul>

<p>它们可以提供状态信息，停车与业务恢复由应用逻辑负责。</p>

## 2. QoS 兼容性：必须会判断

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

<p>记忆方式：<strong>发布端提供的 QoS 必须满足订阅端的要求。</strong> 对 Reliability 来说，REL​​IABLE 提供的保证更强，而 BEST_EFFORT 订阅者接受这两种发布端。</p>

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

## 3. Deadline、Liveliness 与安全停车

<p>假设 <code>/cmd_vel</code> 在 0.5 秒内没有新消息：</p>

<ul>
<li>Deadline 可以帮助检测更新间隔是否违反预期。</li>
<li>Liveliness 可以帮助监测发布实体的存活状态。</li>
<li>电机停机动作由控制与驱动层实现。</li>
</ul>

<p>安全停车通常需要应用、控制器、驱动或安全系统实现相应逻辑，例如 command timeout、watchdog、保护性停止及明确的复位流程。</p>

<p><strong>工程原则：通信 QoS 是机制，安全策略是系统行为。不要把前者当作后者。</strong></p>

## 五、RMW、Fast DDS、Cyclone DDS 与 Zenoh

<p>这一部分的目标是：看到配置项时，能判断它改变的是哪一层。</p>

## 1. 常见通信路径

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

## 2. 什么情况下考虑 Zenoh？

<p>当机器人部署涉及跨网段、多站点、复杂网络拓扑或需要集中管理通信路径时，可以评估 Zenoh 的路由能力和部署方式。</p>

<p>但要避免两个误区：</p>

<ul>
<li><strong>误区一：</strong> 换成 Zenoh 就一定能解决所有多机通信问题。</li>
<li><strong>误区二：</strong> 一端用 DDS、另一端用 Zenoh，只要 Topic 名称相同就会自动互通。</li>
</ul>

<p>实际部署需要考虑双方 RMW、路由配置、端口、防火墙、网络拓扑和必要的桥接方案。更换中间件也会带来部署与维护成本，应该由问题和需求驱动，而不是把它当作排障万能开关。</p>

## 六、从 /cmd_vel 到电机：完整工程链路

<p>这是之前模拟排障最有价值的一部分，因为它把中间件知识连接到了机器人系统。</p>

<p>假设遥控节点发布非零速度，但机器人没有移动：</p>

<p>{#each [
["1. 发布端", "确认消息是否真的发布，话题名、类型与频率是否正确"],
["2. ROS 通信", "确认订阅关系、QoS 兼容性、数据是否到达目标节点"],
["3. 控制器", "确认控制器 active，输入接口与命令格式匹配"],
["4. 控制器输出", "确认计算出的轮速或关节命令符合预期"],
["5. 硬件接口", "确认 command interfaces、claimed 状态以及 write() 中的命令"],
["6. 驱动与安全", "检查电机使能反馈、通信状态、保护性停止和复位条件"],
["7. 实际运动", "比较目标轮速与实测轮速，并验证底盘运动结果"]
] as stage}</p>

<p><strong>{stage[0]}</strong>
{stage[1]}</p>

<p>{#if stage[0] !== "7. 实际运动"}</p>

<p>{/if}
{/each}</p>

## 分层证据与诊断边界

以速度指令为例，在命令行观察到 /cmd_vel 有非零样本，只证明观察工具的订阅收到了该消息。下一步要查目标订阅解析后的名称、类型、QoS，以及控制器是否接受该条指令。如果控制器已据此更新目标，再向下追踪硬件写出；若其订阅根本未匹配，则应先停在通信层。

<ul>
<li>话题可见，不代表数据到达。</li>
<li><code>ros2 topic echo</code> 收到消息，不代表目标业务节点处理成功。</li>
<li>控制器 <code>active</code>，不代表硬件执行正常。</li>
<li>command interface 被 <code>claimed</code>，不代表电机已经使能。</li>
<li><code>write()</code> 写入非零值，不代表驱动器已执行。</li>
<li><code>estop_active=false</code>，不代表所有其他安全保护都已解除。</li>
</ul>

<p>之前的模拟案例中，最终发现了两个独立问题：</p>

<ol>
<li>遥控节点与控制器输入在话题名和消息类型上不匹配。</li>
<li>驱动使能反馈超时触发了保护性停止。</li>
</ol>

<p>第一个问题修复后，仍然不能绕过第二个问题。必须按照设备规定检查原因、满足复位条件，再进行低速验证。</p>

<p>这就是系统级排障和只盯着 Topic 的区别。</p>

## 七、常用命令速查表

## 1. ROS 2 通信观察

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

## 2. 环境和网络

```bash
echo "$ROS_DISTRO"
echo "$ROS_DOMAIN_ID"
echo "$RMW_IMPLEMENTATION"
ip addr
ip route
ping <对端IP>
```

<p><code>ping</code> 主要测试 IP 层的 ICMP 可达性，不等于 ROS 2 通信成功。</p>

## 3. ros2_control 排查

```bash
ros2 control list_controllers
ros2 control list_hardware_components
ros2 control list_hardware_interfaces
```

<p>主要检查：</p>

<ul>
<li>控制器是否处于 <code>active</code>。</li>
<li>硬件组件是否处于预期状态。</li>
<li>命令接口和状态接口是否存在。</li>
<li>命令接口是否被预期控制器 claim。</li>
<li>驱动器是否使能，以及目标值与实测值是否一致。</li>
</ul>

<p>这些命令的可用性、参数和输出格式会因 ROS 2 发行版、<code>ros2_control</code> 版本及硬件插件而异。</p>

## 八、分层诊断流程

<p>遇到 ROS 2 通信故障时，不要一开始就改 QoS、换 DDS 或重启所有节点。先确定故障在哪一层。</p>

<p><strong>问题：订阅端没有收到预期数据</strong></p>

<p><strong>第一步：话题和端点是否存在？</strong></p>

<p>使用 <code>ros2 node list</code>、<code>ros2 topic list</code>、<code>ros2 topic info -v</code>。</p>

<p>如果端点没有出现：检查环境、Domain、RMW、发现机制和网络。</p>

<p><strong>第二步：类型和 QoS 是否兼容？</strong></p>

<p>检查消息类型、Reliability、Durability 等配置。</p>

<p>如果不兼容：修正配置，避免在没有证据时盲目切换实现。</p>

<p><strong>第三步：数据是否真的在流动？</strong></p>

<p>使用 <code>ros2 topic echo</code>、<code>ros2 topic hz</code>，并检查发布端的发布逻辑。</p>

<p>如果本机正常、跨机失败：重点检查实际数据路径、UDP、防火墙、容器网络和发现配置。</p>

<p><strong>第四步：业务节点是否正确处理？</strong></p>

<p>检查订阅回调、执行状态、控制器输入输出和应用逻辑。</p>

<p>收到消息但没有预期行为，不一定是中间件问题。</p>

<p><strong>第五步：下游硬件是否执行？</strong></p>

<p>检查硬件接口、驱动状态、使能反馈、安全状态和实测数据。</p>

<p>命令已发出但设备不动，应继续沿执行链路向下检查。</p>

<p>这套流程最重要的思想是：<strong>每一步都要用证据排除一个假设，再进入下一步。</strong> 如果证据不足，就保留多个可能原因，而不是直接下结论。</p>

## 九、概念对照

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

## 参考资料

<ol><li><a href="https://github.com/ros2/ros2_documentation/blob/jazzy/source/Concepts/Intermediate/About-Quality-of-Service-Settings.rst">ROS 2 Jazzy · Quality of Service settings</a>　history、depth 及端点兼容性</li><li><a href="https://github.com/ros2/rmw_zenoh/blob/rolling/docs/design.md">rmw_zenoh · Design</a>　基于 Zenoh 的 RMW 实现与发现机制</li></ol>
