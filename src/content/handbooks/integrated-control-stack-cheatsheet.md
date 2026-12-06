---
title: "ros2_control + CANopen + EtherCAT 综合速查"
summary: "把上层控制周期、双速率快照交接与底层现场总线驱动状态机串成端到端排障视图。"
category: "控制与实时"
date: "2026-12-04"
order: 7
readingTime: 11
shortTitle: "通信与控制栈综合速查"
spineColor: "#c15f3c"
---

<p class="muted">高密度总图 · ROS2 Jazzy ros2_control × CANopen/can-utils × EtherCAT/IgH</p>

## 三个模块放在一起：从正常启动到正常停机

<p class="goal">总原则：总线决定证据如何运输，CiA 402 决定驱动器功率/运动状态，ros2_control 决定软件生命周期和 read/update/write；三层必须同时健康，但不能互相替代。</p>

## 一张端到端图

```
实际世界
  编码器/驱动器实际值 + Statusword
       │
       ├─ CANopen: TPDO ─────────────┐
       └─ EtherCAT: Inputs/domain ───┤
                                     ↓
通信线程：校验身份/mapping/WKC或帧/sequence/time → 完整 StateSnapshot
                                     ↓
hardware_interface::read()：valid/full/fresh/skew/fault → state interfaces
                                     ↓
controller::update(time, actual_period)：状态 + reference → command interfaces
                                     ↓
hardware_interface::write()：CommandSnapshot → 非阻塞 handoff
                                     ↓
通信线程：编码并实际发送
       ├─ CANopen: RPDO ─────────────┐
       └─ EtherCAT: Outputs/domain ──┤
                                     ↓
驱动器：Controlword + target → CiA 402 / 内部控制环 → 电机
```

## 五条状态线可以同时存在

<table>
<thead><tr><th>状态线</th><th>主要状态</th><th>改变它的动作</th><th>确认证据</th></tr></thead>
<tbody>
<tr><td>CANopen NMT</td><td>Initialization / Pre-operational / Operational / Stopped</td><td>NMT command <code>01/02/80/81/82</code></td><td>Boot-up/heartbeat data 与时间</td></tr>
<tr><td>EtherCAT ESM</td><td>INIT / PRE-OP / SAFE-OP / OP（另有可选 BOOT）</td><td>MainDevice AL state request</td><td>AL Status/Code、<code>ethercat slaves</code></td></tr>
<tr><td>CiA 402 drive</td><td>Switch on disabled / Ready / Switched on / Operation enabled / Quick stop / Fault…</td><td>Controlword + 驱动内部事件</td><td>新鲜 Statusword 掩码与故障信息</td></tr>
<tr><td>ros2_control hardware</td><td>UNCONFIGURED / INACTIVE / ACTIVE / FINALIZED</td><td>configure/activate/deactivate/cleanup/error</td><td>回调结果 + hardware component 状态</td></tr>
<tr><td>ros2_control controller</td><td>UNCONFIGURED / INACTIVE / ACTIVE / FINALIZED</td><td>configure/switch/deactivate/cleanup</td><td>controller 状态 + claimed interfaces</td></tr>
</tbody>
</table>

### 同一时刻的正常状态向量

<table>
<thead><tr><th>阶段</th><th>CANopen</th><th>EtherCAT</th><th>CiA 402</th><th>Hardware</th><th>Controller</th></tr></thead>
<tbody>
<tr><td>配置设备</td><td>Pre-operational</td><td>PRE-OP</td><td>通常 Switch on disabled</td><td>配置中/INACTIVE</td><td>UNCONFIGURED/INACTIVE</td></tr>
<tr><td>验证周期输入</td><td>Operational，TPDO 到达</td><td>SAFE-OP，Inputs 可用</td><td>安全初始状态</td><td>INACTIVE</td><td>INACTIVE</td></tr>
<tr><td>正常运动</td><td>Operational</td><td>OP</td><td>Operation enabled</td><td>ACTIVE</td><td>ACTIVE</td></tr>
<tr><td>正常停机中</td><td>通常仍 Operational</td><td>通常仍 OP</td><td>Operation enabled → Switched on → Ready → Disabled</td><td>deactivating</td><td>先 INACTIVE</td></tr>
<tr><td>安全待机</td><td>按项目保持 Operational/转 Pre-op</td><td>按项目保持 SAFE-OP/OP</td><td>Switch on disabled</td><td>INACTIVE</td><td>INACTIVE</td></tr>
</tbody>
</table>

<p>这不是要求同一设备同时跑 CANopen 和 EtherCAT，而是横向比较两种项目。正常停机时通常先保留通信，完成 Controlword/Statusword 交互和停止确认，再降低网络状态；过早切断 PDO/Outputs 会失去软件停止与确认通道。</p>

### 最短状态机轮廓

```
CANopen NMT:  Init → Pre-op；之后由 80/01/02 选择 Pre-op/Operational/Stopped
EtherCAT ESM: INIT ⇄ PRE-OP ⇄ SAFE-OP ⇄ OP
CiA 402:      Disabled → Ready → Switched on → Operation enabled
Hardware:     UNCONFIGURED ⇄ INACTIVE ⇄ ACTIVE ; error失败 → FINALIZED
Controller:   UNCONFIGURED ⇄ INACTIVE ⇄ ACTIVE
```

## 健康启动：三层证据逐步建立

<table>
<thead><tr><th>阶段</th><th>ros2_control</th><th>CANopen 路径</th><th>EtherCAT 路径</th><th>完成门槛</th></tr></thead>
<tbody>
<tr><td>1. 初始化</td><td><code>on_init()</code></td><td>解析 Node-ID/bit rate/DCF</td><td>解析 master/位置/ESI/配置</td><td>配置合法，结构预分配</td></tr>
<tr><td>2. 建通信</td><td><code>on_configure()</code></td><td>接口 UP；Boot-up；Pre-op；核对 0x1018；SDO 配置</td><td>Link UP；扫描/身份；INIT→PREOP；CoE 配置</td><td>身份、mapping、通信参数匹配，可安全读状态</td></tr>
<tr><td>3. 周期通道</td><td>仍 INACTIVE</td><td>NMT Operational；RPDO/TPDO 允许</td><td>SAFEOP→OP；domain WKC 达期望</td><td>完整新鲜 Inputs/TPDO，时间与 skew 合格</td></tr>
<tr><td>4. 安全准备</td><td>进入 <code>on_activate()</code></td><td>初始化安全命令，核对 PDO 反馈中的速度、故障和模式</td><td>初始化安全命令，核对过程映像中的速度、故障和模式</td><td>独立安全条件满足，没有突跳目标或阻塞故障</td></tr>
<tr><td>5. 使能</td><td><code>on_activate()</code></td><td>RPDO/SDO 写 Controlword</td><td>Output/CoE 写 Controlword</td><td><code>06→07→0F</code>，每步新鲜 Statusword 确认，本例的六个必需轴均达到目标状态</td></tr>
<tr><td>6. ACTIVE</td><td>SUCCESS → controllers 可运行</td><td>TPDO + heartbeat 正常</td><td>Inputs + WKC/ESM 正常</td><td>ACTIVE 承诺真实成立</td></tr>
</tbody>
</table>

## 健康控制周期：不同频率也能正常协作

下图设通信为 1 kHz、控制为 500 Hz，两条时间线同相位。若在同一时刻触发，控制侧能否取到这一拍，还取决于通信线程是否已提交快照。沿控制侧的两次 read() 往回找最近一次完成的总线交换，中间可能出现一批从未被控制器取用的反馈。再沿总线侧相邻两次发送往回找 write()，同一目标可能被发送两次。举个构造例子，若 0、1、2 ms 分别提交反馈 100、101、102，控制侧在 0 和 2 ms 的提交之后读，就会读到 100、102。控制日志里少了 101，可以由采样节拍解释。若要判断通信本身是否掉帧，还要去发送和接收两端核对序号。

![在同相位的构造示例中，通信每毫秒运行一次，控制每两毫秒读取最新合格快照。](/figures/two-rates.svg)

```
示例：EtherCAT/CANopen 通信 1000 Hz，controller_manager 500 Hz

通信每 1 ms：收反馈 → 完整快照 seq 1000,1001,...；取最新 command → 发 Output/RPDO
控制每 2 ms：read 最新完整快照 → update(actual period≈2 ms) → write 最新 command

正常现象：
• 控制器不会消费每一个通信样本，只取当时最新合格快照。
• 同一个 controller command 可能被发送两个通信周期。
• 若控制快于通信，一份合格 state snapshot 可被重复读取数次。
• “重复”本身不是错误；关键是 age、sequence、完整性和项目 timeout。
```

<table>
<thead><tr><th>层</th><th>健康输入</th><th>健康输出</th><th>关键证据</th></tr></thead>
<tbody>
<tr><td>总线</td><td>TPDO / EtherCAT Input</td><td>RPDO / EtherCAT Output</td><td>CAN-ID/mapping/age 或 ESM/WKC/domain/age</td></tr>
<tr><td>通信线程</td><td>完整 StateSnapshot</td><td>实际 bus_send</td><td>valid mask、seq、timestamps、last_tx_at、fault</td></tr>
<tr><td><code>read()</code></td><td>当前合格快照</td><td>state interfaces</td><td>state_timeout、max_skew、drive fault</td></tr>
<tr><td>controller</td><td>state + reference + period</td><td>command interfaces</td><td>reference_timeout、execution time、deadline</td></tr>
<tr><td><code>write()</code></td><td>command interfaces</td><td>CommandSnapshot handoff</td><td>handoff_timeout、tx_timeout、comm fault</td></tr>
<tr><td>驱动器</td><td>Controlword + target</td><td>Statusword + actual</td><td>CiA 402、mode、watchdog、实际运动</td></tr>
</tbody>
</table>

## 健康停机与错误停机

### 正常停机

```
停止/保持 reference
→ controller 产生安全命令
→ 确认实际运动满足停止条件
→ on_deactivate()
→ 按项目次序逐轴回滚
   Disable operation 07
   Shutdown          06
   Disable voltage   00
→ 每步等待新鲜 Statusword
→ 抱闸/安全条件确认
→ 全部成功后返回 SUCCESS → INACTIVE
```

### 故障停机

```
read()/write() ERROR 或 drive fault
→ controller_manager 按约定停止相关 controllers
→ 独立安全反应立即执行（必要时 STO）
→ 软件尽力停止/回滚并保留证据
→ 无确认：不能谎报 SUCCESS
→ on_error 清理
→ 仍失败：ERROR → FINALIZED

FINALIZED ≠ 零速 ≠ 抱闸 ≠ 电源隔离
```

## 同一问题，两套总线去哪找

<table>
<thead><tr><th>诊断问题</th><th>CANopen / can-utils</th><th>EtherCAT / IgH</th><th>ros2_control 消费点</th></tr></thead>
<tbody>
<tr><td>物理/接口在线？</td><td><code>ip -d -s link show can0</code>、ERROR-ACTIVE/bus-off</td><td><code>ethercat master -m 0</code>、Link</td><td>通信线程 health</td></tr>
<tr><td>是哪台设备？</td><td>Node-ID/LSS + <code>0x1018</code></td><td>master/position/alias + identity</td><td><code>on_configure()</code></td></tr>
<tr><td>网络状态？</td><td>heartbeat / NMT</td><td><code>slaves</code> / ESM</td><td>configure/activate 门槛</td></tr>
<tr><td>周期输入？</td><td>TPDO + mapping + age</td><td>Input/domain + PDO mapping + age</td><td>StateSnapshot → <code>read()</code></td></tr>
<tr><td>周期输出？</td><td>RPDO + tx sequence</td><td>Output/domain + tx sequence</td><td><code>write()</code> → comm</td></tr>
<tr><td>对象访问？</td><td>SDO request/response</td><td>CoE SDO <code>upload/download</code></td><td>configure/诊断，非实时</td></tr>
<tr><td>总线健康？</td><td>heartbeat、CAN errors、bus-off、PDO age</td><td>ESM、WKC、CRC/PHY、deadline/DC/age</td><td>comm fault / snapshot validity</td></tr>
<tr><td>驱动状态？</td><td>核对节点与 PDO 映射，查新鲜的 <code>0x6041</code>、故障、模式和实际值</td><td>核对从站与域偏移，查新鲜的 <code>0x6041</code>、故障、模式和实际值</td><td>read/activate/deactivate</td></tr>
</tbody>
</table>

## 现象 → 最小安全定位

<table>
<thead><tr><th>现象</th><th>先判断</th><th>ros2_control 边界</th><th>下一步证据</th></tr></thead>
<tbody>
<tr><td>heartbeat/ESM 正常，反馈 age 超时</td><td>网络状态在，周期状态不新鲜</td><td><code>read() ERROR</code></td><td>TPDO/Input mapping、触发、WKC、seq、时间戳</td></tr>
<tr><td>CAN bus-off</td><td>CAN 通信层退出总线</td><td>comm fault → read/write ERROR</td><td>bit rate、ACK、接线、终端、供电、错误计数</td></tr>
<tr><td>EtherCAT WKC 17/18</td><td>至少部分预期访问失败</td><td>候选快照不提交；按契约 read/write ERROR</td><td>domains -v、slaves、config、pdos、CRC</td></tr>
<tr><td>通信健康，Statusword Fault</td><td>驱动器故障，不是通信 timeout</td><td>通常 <code>read() ERROR</code> + 安全策略</td><td>EMCY/错误对象/AL 与厂商诊断</td></tr>
<tr><td>handoff 成功，last_tx 超时</td><td>实时交接正常，通信发送路径卡住</td><td><code>write() ERROR</code></td><td>通信线程状态、bus_send、queue/watchdog</td></tr>
<tr><td>Output/RPDO 发送成功，电机不动</td><td>发送只是中间证据</td><td>检查 feedback/drive state</td><td>新鲜 Statusword、模式、target/actual、限位、抱闸、STO</td></tr>
<tr><td>五轴新、一轴旧</td><td>撕裂快照</td><td>不发布；完整快照过期则 <code>read() ERROR</code></td><td>valid mask、batch/seq、age、skew</td></tr>
<tr><td><code>on_activate</code> 一轴无确认</td><td>部分使能失败</td><td>不可 SUCCESS；回滚并报告</td><td>每轴 Controlword/Statusword/时间与安全反应</td></tr>
</tbody>
</table>

## 现场观察顺序：先正常基线，再找差异

```
1. 软件：hardware/controller lifecycle、claimed interfaces、update rate
2. 主站/接口：Link、CAN state、响应设备数量、错误计数
3. 身份：实际设备是否匹配项目清单
4. 网络状态：NMT/heartbeat 或 ESM/AL
5. 周期交换：RPDO/TPDO 或 domain/WKC/Inputs/Outputs
6. 快照：完整性、sequence、age、skew
7. 驱动：Statusword、mode、fault、actual
8. 命令链：reference → command → handoff → bus_send → drive response
9. 安全链：stop/rollback/STO/抱闸/零速/电源隔离分别确认
```

## 基本原则与查表参数

<table>
<thead><tr><th>建议真正记住</th><th>需要时查表</th></tr></thead>
<tbody>
<tr><td>完整 read → state → update → command → write 主链</td><td>全部 CLI 选项和过滤 mask</td></tr>
<tr><td>NMT/ESM/CiA402/ros2_control 是不同状态机</td><td>每个默认 CAN-ID 与 SDO command specifier</td></tr>
<tr><td>RPDO/Output 出，TPDO/Input 进</td><td>所有对象 index、模式编号、厂商位</td></tr>
<tr><td>完整、新鲜、同批快照才可发布</td><td>具体 timeout 数值、单位和缩放</td></tr>
<tr><td>read 管反馈，write 管命令交接/发送故障</td><td>IgH 每个低层 register/SII 命令</td></tr>
<tr><td>发送、接收、应用、运动是四级证据</td><td>厂商错误码与 abort code 表</td></tr>
<tr><td>软件状态不等于 STO/零速/抱闸/断电</td><td>设备专用安全时序</td></tr>
</tbody>
</table>

<details>

<summary>从五个方面复盘本次排障</summary>

<ol>
<li><strong>正常主线：</strong>哪一步不知道为什么需要？</li>
<li><strong>名词：</strong>哪个词仍然无法形成物理画面？</li>
<li><strong>状态机：</strong>哪些状态仍会混淆？</li>
<li><strong>工具：</strong>哪条命令不知道输出怎么读？</li>
<li><strong>项目落地：</strong>依驱动器、主站与实现版本核对的参数</li>
</ol>

</details>

## 参考资料

<ol><li><a href="https://docs.etherlab.org/ethercat/1.6/pdf/ethercat_doc.pdf">IgH EtherCAT Master 1.6 · Manual</a>　过程数据域、主站工具与诊断</li><li><a href="https://www.can-cia.org/can-knowledge/canopen">CAN in Automation · CANopen</a>　CANopen 对象字典、通信服务与设备规范</li><li><a href="https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp">ros2_control · ros2_control_node.cpp</a>　周期起点、measured_period 与 read/update/write 调用顺序</li></ol>
