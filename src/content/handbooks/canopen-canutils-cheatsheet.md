---
title: "CANopen + can-utils 高密度速查"
summary: "SocketCAN 接口配置、NMT/PDO/SDO 报文结构与 candump/cansend 现场抓包速查。"
category: "现场总线与驱动"
date: "2026-12-04"
order: 10
readingTime: 17
shortTitle: "CANopen 与 can-utils"
spineColor: "#4a6b82"
---

<p class="muted">高密度速查 · CAN / CANopen / CiA 402 / SocketCAN / can-utils</p>

## CANopen + can-utils：从正常运行看整张图

<p class="goal">先认出健康主线，再定位偏离。常量和命令用于查阅，不要求一次背完；具体 COB-ID、PDO mapping、bit rate 与对象权限以项目 DCF/EDS/驱动手册为准。</p>

## 正常启动与运行

```
上电 → Boot-up (0x700 + node-ID, data 00)
→ NMT Pre-operational：SDO 可用，PDO 不运行
→ 核对 0x1018 身份；SDO 配置模式、PDO mapping/通信参数、heartbeat 等
→ NMT Start Remote Node：CAN-ID 000，data 01 NN
→ heartbeat 报 NMT Operational：0x700+NN，data 05
→ CiA 402：Controlword 06 → 07 → 0F；每步等待新鲜 Statusword
→ RPDO 周期下发 Controlword + target
→ TPDO 周期反馈 Statusword + actual
→ 通信层组装完整新鲜快照 → hw.read()
```

### 四层不要混

<table><tbody>
<tr><th>CAN</th><td>帧、仲裁、ACK、错误状态、bus-off</td></tr>
<tr><th>CANopen</th><td>Node-ID、NMT、PDO、SDO、heartbeat、EMCY</td></tr>
<tr><th>CiA 402</th><td>驱动功率/运动状态、Controlword、Statusword</td></tr>
<tr><th>ros2_control</th><td>hardware/controller lifecycle、read/update/write</td></tr>
</tbody></table>

### 健康运行应看到

<ul class="compact">
<li>接口 UP 且通常为 ERROR-ACTIVE；错误计数稳定。</li>
<li>预期节点 heartbeat 按期到达，NMT Operational。</li>
<li>RPDO/TPDO CAN-ID、DLC、mapping 与周期符合项目配置。</li>
<li>TPDO 构成完整、新鲜、skew 合格的反馈快照。</li>
<li>Statusword 为项目期望状态；实际值随系统行为合理变化。</li>
<li>没有未处理 EMCY、SDO abort、bus-off 或 watchdog。</li>
</ul>

## CANopen NMT 状态机

同一节点可以已经报告 Operational，而电机尚未使能。前者回答 CANopen 节点处于哪种通信状态；要判断轴是否进入 Operation enabled，还需查看该轴有效的 CiA 402 Statusword。把心跳与轴状态标到同一时间线上，就能区分节点上线和驱动状态转移。

```
上电/Reset → Initialization → 发 Boot-up 00 → Pre-operational

对已经完成初始化的目标节点：
Start 01               → Operational
Stop 02                → Stopped
Enter Pre-op 80        → Pre-operational
Reset node 81          → 重置整个节点并重新初始化
Reset communication 82 → 重置通信部分并重新初始化

命令帧：CAN-ID 000，DATA = command node-ID；node-ID 00 表示全部节点
```

<table>
<thead><tr><th>NMT 状态</th><th>Heartbeat data</th><th>SDO</th><th>PDO</th><th>正常用途</th></tr></thead>
<tbody>
<tr><td>Initialization</td><td>结束时 Boot-up <code>00</code></td><td>不可用于普通访问</td><td>否</td><td>初始化应用与通信；完成后通常自动进入 Pre-op</td></tr>
<tr><td>Pre-operational</td><td><code>7F</code></td><td>是</td><td>否</td><td>身份核对、SDO 配置、PDO mapping</td></tr>
<tr><td>Operational</td><td><code>05</code></td><td>是</td><td>是</td><td>正常周期控制与诊断</td></tr>
<tr><td>Stopped</td><td><code>04</code></td><td>否</td><td>否</td><td>仅保留 NMT 与 error-control 行为</td></tr>
</tbody>
</table>

<p>Pre-operational、Operational、Stopped 可由相应 NMT 命令直接选择，不像 CiA 402 使能那样必须走 06→07→0F。NMT 管理 CANopen 通信行为，不管理驱动器功率级；节点可以 NMT Operational，同时 CiA 402 为 Switch on disabled、Operation enabled 或 Fault。</p>

## 对象字典与通信对象

<table>
<thead><tr><th>机制</th><th>用途</th><th>地址/内容</th><th>时间特征</th></tr></thead>
<tbody>
<tr><td>对象字典</td><td>设备参数的统一地址空间</td><td><code>index:sub-index = value</code></td><td>数据模型，不是传输本身</td></tr>
<tr><td>SDO</td><td>配置、诊断、读写单个对象</td><td>帧中携带 index/sub-index</td><td>请求/回复，非周期</td></tr>
<tr><td>RPDO</td><td>控制器 → 驱动器</td><td>常见 Controlword + target</td><td>同步、事件或项目周期</td></tr>
<tr><td>TPDO</td><td>驱动器 → 控制器</td><td>常见 Statusword + actual</td><td>同步、事件或项目周期</td></tr>
<tr><td>Heartbeat</td><td>节点存活 + NMT 状态</td><td><code>0x700 + node-ID</code></td><td><code>0x1017</code> 配置周期</td></tr>
<tr><td>EMCY</td><td>设备主动报告错误事件</td><td>错误码、错误寄存器、厂商数据</td><td>事件触发</td></tr>
<tr><td>SYNC</td><td>多节点共同节拍</td><td>默认 CAN-ID <code>0x080</code></td><td><code>0x1005/0x1006</code> 配置</td></tr>
</tbody>
</table>

<p><strong>PDO mapping</strong>决定一帧装哪些对象、顺序和 bit 长度；<strong>communication parameter</strong>决定 CAN-ID 与发送条件。PDO 不携带 index/sub-index，接收方按预先配置解释。</p>

## 默认 connection set（Node-ID = N）

<p><code>11-bit CAN-ID = 4-bit function code + 7-bit Node-ID</code>，即<code>CAN-ID = (function_code &lt;&lt; 7) | N</code>。7 bit给出0～127；普通节点使用1～127，0不分给普通节点。功能码是CANopen对默认CAN-ID高4 bit的解释，不是CAN帧中另一个字段。</p>

<table>
<thead><tr><th>功能</th><th>默认 CAN-ID</th><th>N=3</th><th>典型数据</th></tr></thead>
<tbody>
<tr><td>NMT command</td><td><code>0x000</code></td><td><code>000</code></td><td><code>01 03</code> 启动 node 3</td></tr>
<tr><td>SYNC</td><td><code>0x080</code></td><td><code>080</code></td><td>通常 DLC 0</td></tr>
<tr><td>EMCY</td><td><code>0x080 + N</code></td><td><code>083</code></td><td>错误事件</td></tr>
<tr><td>TIME</td><td><code>0x100</code></td><td><code>100</code></td><td>全网共用时间消息，不加Node-ID</td></tr>
<tr><td>TPDO1</td><td><code>0x180 + N</code></td><td><code>183</code></td><td>如 Statusword + actual</td></tr>
<tr><td>RPDO1</td><td><code>0x200 + N</code></td><td><code>203</code></td><td>如 Controlword + target</td></tr>
<tr><td>SDO response</td><td><code>0x580 + N</code></td><td><code>583</code></td><td>从节点回复</td></tr>
<tr><td>SDO request</td><td><code>0x600 + N</code></td><td><code>603</code></td><td>向节点请求</td></tr>
<tr><td>Heartbeat</td><td><code>0x700 + N</code></td><td><code>703</code></td><td><code>00/04/05/7F</code></td></tr>
</tbody>
</table>

<p><code>0x100</code>是固定TIME COB-ID，不存在默认的<code>0x100 + N</code>逐节点TIME组；<code>0x101～0x17F</code>没有被预定义连接集分配为这类默认服务。</p>

<p class="warning">这是默认规则，PDO 的 COB-ID 可随配置变化。CANopen CC 的 heartbeat 使用 0x700 + Node-ID，0x1017 配置发送周期。相同 CAN-ID 上的单字节 00 表示 boot-up。Node-ID 只是逻辑地址；实体身份用 <code>0x1018</code> 的 Vendor/Product/Revision/Serial 核对。</p>

<details>

<summary>常用对象字典速查</summary>

<table>
<thead><tr><th>分组</th><th>对象</th><th>用途</th></tr></thead>
<tbody>
<tr><td>基础/错误</td><td><code>1000 / 1001 / 1003</code></td><td>设备类型 / 错误寄存器 / 错误历史</td></tr>
<tr><td>SYNC</td><td><code>1005 / 1006</code></td><td>SYNC COB-ID / 周期</td></tr>
<tr><td>保存恢复</td><td><code>1010 / 1011</code></td><td>保存参数 / 恢复默认</td></tr>
<tr><td>错误/在线</td><td><code>1014 / 1016 / 1017</code></td><td>EMCY COB-ID / 消费heartbeat / 生产heartbeat</td></tr>
<tr><td>身份</td><td><code>1018</code></td><td>Vendor / Product / Revision / Serial</td></tr>
<tr><td>PDO通信</td><td><code>1400... / 1800...</code></td><td>RPDO / TPDO通信参数</td></tr>
<tr><td>PDO内容</td><td><code>1600... / 1A00...</code></td><td>RPDO / TPDO mapping</td></tr>
<tr><td>驱动状态</td><td><code>603F / 6040 / 6041</code></td><td>错误码 / Controlword / Statusword</td></tr>
<tr><td>模式</td><td><code>6060 / 6061 / 6502</code></td><td>请求模式 / 实际模式 / 支持模式</td></tr>
<tr><td>位置</td><td><code>6064 / 607A / 607D</code></td><td>实际位置 / 目标位置 / 软件限位</td></tr>
<tr><td>速度</td><td><code>606C / 6081 / 60FF</code></td><td>实际速度 / 轮廓速度 / 目标速度</td></tr>
<tr><td>转矩</td><td><code>6071 / 6077</code></td><td>目标转矩 / 实际转矩</td></tr>
<tr><td>轮廓/回零</td><td><code>6083 / 6084 / 6098...609A</code></td><td>加减速度 / 回零配置</td></tr>
</tbody>
</table>

</details>

### 工程速查 · 通信对象与常用 COB-ID

<p>CANopen CiA 301 管通信与对象字典；CiA 402 管驱动器状态与运行模式。NMT Operational 不等于电机 Operation Enabled。</p>

<p>以下是经典 CANopen 预定义连接集，n 为 Node-ID；设备可能重配 PDO/SDO 的 COB-ID，实际查 EDS 与对象字典。</p>

<table>
<thead>
<tr>
<th>功能</th>
<th>CAN-ID</th>
</tr>
</thead>
<tbody>
<tr>
<td>NMT</td>
<td>0x000</td>
</tr>
<tr>
<td>SYNC</td>
<td>0x080</td>
</tr>
<tr>
<td>Emergency</td>
<td>0x080+n</td>
</tr>
<tr>
<td>TPDO1 / RPDO1</td>
<td>0x180+n / 0x200+n</td>
</tr>
<tr>
<td>TPDO2 / RPDO2</td>
<td>0x280+n / 0x300+n</td>
</tr>
<tr>
<td>TPDO3 / RPDO3</td>
<td>0x380+n / 0x400+n</td>
</tr>
<tr>
<td>TPDO4 / RPDO4</td>
<td>0x480+n / 0x500+n</td>
</tr>
<tr>
<td>SDO 服务端响应 / 客户端请求</td>
<td>0x580+n / 0x600+n</td>
</tr>
<tr>
<td>Heartbeat</td>
<td>0x700+n</td>
</tr>
</tbody>
</table>

<p>对象以 Index/Sub-index 寻址。常查：0x1001 错误寄存器、0x1017 心跳周期、0x1018 身份；0x1400/0x1600 起为 RPDO 通信/映射，0x1800/0x1A00 起为 TPDO 通信/映射。具体访问权限、映射能力与可改状态以设备手册为准。</p>

<p>SDO 用于参数访问与诊断，PDO 用于交换周期数据。超时先检查响应是否到达；收到 abort 响应时，按设备手册解释返回的错误码。</p>

## Heartbeat / NMT 值

<table><tbody>
<tr><th><code>00</code></th><td>Boot-up，随后进入 Pre-operational</td></tr>
<tr><th><code>04</code></th><td>NMT Stopped</td></tr>
<tr><th><code>05</code></th><td>NMT Operational</td></tr>
<tr><th><code>7F</code></th><td>NMT Pre-operational</td></tr>
</tbody></table>

<p>NMT Operational 允许 PDO，不等于 PDO 正常到达，也不等于驱动 Operation enabled。</p>

## SDO expedited 命令字节

<table><tbody>
<tr><th>请求</th><td><code>40</code>读；<code>2F/2B/27/23</code>写1/2/3/4 byte</td></tr>
<tr><th>成功回复</th><td><code>60</code>写成功；<code>4F/4B/47/43</code>读回1/2/3/4 byte</td></tr>
<tr><th>失败回复</th><td><code>80</code> abort；后4 byte为abort code</td></tr>
</tbody></table>

```
603  40 41 60 00 00 00 00 00
     ↑  index  sub
读取 0x6041:00

583  4B 41 60 00 A7 00 00 00
     ↑ 成功，2-byte data
值 = 0x00A7（小端），末尾两字节为填充

583  80 41 60 00 xx xx xx xx
     ↑ abort，后四字节为 abort code
```

<p>上面的请求与两个候选回复均为构造报文。4B 表示返回两个有效数据字节，80 表示失败；收到其中一种就按该分支解释。CANopen 从客户端视角命名：upload是读，download是写。命令字节已经编码传输方向和有效长度；数据不超过4 byte时可用expedited传输。timeout表示未按时完成；abort表示收到明确失败回复。</p>

## CiA 402 常用对象与状态

```
Not ready to switch on
          ↓ 驱动初始化完成
Switch on disabled
          │ Shutdown 06
          ↓
Ready to switch on
          │ Switch on 07
          ↓
Switched on
          │ Enable operation 0F
          ↓
Operation enabled

回退：07 → Switched on；06 → Ready to switch on；00 → Switch on disabled
异常：任意运行状态 → Fault reaction active → Fault
Quick stop 请求/条件可进入 Quick stop active；路径以设备与选项码为准
```

<table>
<thead><tr><th>CiA 402 状态</th><th>驱动器含义</th><th>Statusword 识别</th></tr></thead>
<tbody>
<tr><td>Not ready to switch on</td><td>驱动仍在初始化</td><td><code>(sw &amp; 004F) == 0000</code></td></tr>
<tr><td>Switch on disabled</td><td>功率级未使能；可开始标准使能序列</td><td><code>(sw &amp; 004F) == 0040</code></td></tr>
<tr><td>Ready to switch on</td><td>准备合闸</td><td><code>(sw &amp; 006F) == 0021</code></td></tr>
<tr><td>Switched on</td><td>已合闸但尚未允许运动操作</td><td><code>(sw &amp; 006F) == 0023</code></td></tr>
<tr><td>Operation enabled</td><td>功率与运动操作已允许</td><td><code>(sw &amp; 006F) == 0027</code></td></tr>
<tr><td>Quick stop active</td><td>按配置执行快速停止</td><td><code>(sw &amp; 006F) == 0007</code></td></tr>
<tr><td>Fault reaction active</td><td>正在执行故障反应</td><td><code>(sw &amp; 004F) == 000F</code></td></tr>
<tr><td>Fault</td><td>故障锁存，等待诊断/允许的 reset</td><td><code>(sw &amp; 004F) == 0008</code></td></tr>
</tbody>
</table>

<p>Fault reset 通常通过 Controlword bit 7 的规定边沿请求，具体前置条件和时序查驱动器手册。状态转换只以<strong>正确轴的新鲜 Statusword</strong>确认，不能用已发送的 Controlword 代替。</p>

<table>
<thead><tr><th>对象</th><th>方向/作用</th><th>常用值或检查</th></tr></thead>
<tbody>
<tr><td><code>0x6040</code> Controlword</td><td>主机请求状态转换</td><td>使能 <code>06 → 07 → 0F</code>；回滚 <code>07 → 06 → 00</code></td></tr>
<tr><td><code>0x6041</code> Statusword</td><td>驱动报告当前状态</td><td>Operation enabled：<code>(sw &amp; 0x006F) == 0x0027</code></td></tr>
<tr><td><code>0x6060/0x6061</code></td><td>请求模式 / 实际模式</td><td>写 6060 后等待新鲜 6061</td></tr>
<tr><td><code>0x607A</code></td><td>Target position</td><td>通常 int32；以 mapping/手册为准</td></tr>
<tr><td><code>0x6064</code></td><td>Position actual value</td><td>通常 int32；检查单位与缩放</td></tr>
</tbody>
</table>

<p>用适用于该状态的掩码解析 Statusword；每次转换都应等待正确轴返回新鲜状态字。仅发送 Controlword 不足以确认状态已转换。</p>

### 工程速查 · CiA 402 状态确认

<p>0x6040 为 Controlword，0x6041 为 Statusword，均为 16 位。下面是常用握手序列，不是全设备统一的停机/复位策略。</p>

<table>
<thead>
<tr>
<th>步骤</th>
<th>Controlword 示例</th>
<th>反馈确认</th>
</tr>
</thead>
<tbody>
<tr>
<td>Shutdown</td>
<td>0x0006</td>
<td><code>(sw &amp; 0x006F) == 0x0021</code></td>
</tr>
<tr>
<td>Switch On</td>
<td>0x0007</td>
<td><code>(sw &amp; 0x006F) == 0x0023</code></td>
</tr>
<tr>
<td>Enable Operation</td>
<td>0x000F</td>
<td><code>(sw &amp; 0x006F) == 0x0027</code></td>
</tr>
</tbody>
</table>

<p>每步由状态反馈推进，设置超时并记录原始状态字；不要 sleep 后假设完成。Fault、Fault Reaction Active、Quick Stop 等状态按设备手册的完整掩码解析，不能仅用 bit3 把反应中状态当成可复位状态。</p>

<p>Controlword bit2 与 Quick Stop、bit7 与 Fault Reset 有关。动作效果受状态、模式、option code 与制动配置影响，Quick Stop 不是独立安全急停。先解决故障原因，确认复位与重新使能条件，不自动反复复位和恢复运动。</p>

## SocketCAN / can-utils 命令

<table>
<thead><tr><th>目的</th><th>命令</th><th>边界</th></tr></thead>
<tbody>
<tr><td>加载虚拟 CAN 支持</td><td><code>sudo modprobe vcan</code></td><td>加载内核模块</td></tr>
<tr><td>创建/启用 vcan</td><td><code>sudo ip link add dev vcan0 type vcan</code><br/><code>sudo ip link set vcan0 up</code></td><td>仅本机；不测电缆、ACK、bit rate、bus-off</td></tr>
<tr><td>查看真实接口</td><td><code>ip -details -statistics link show can0</code></td><td>看 UP、ERROR-ACTIVE、计数、drops</td></tr>
<tr><td>观察帧</td><td><code>candump -ta -e -d can0</code></td><td><span class="tag">观察</span></td></tr>
<tr><td>过滤 0x703</td><td><code>candump can0,703:C00007FF</code></td><td>过滤可能遮住相关帧</td></tr>
<tr><td>记录日志</td><td><code>candump -l can0</code></td><td>保留原始证据</td></tr>
<tr><td>变化/负载</td><td><code>cansniffer can0</code><br/><code>canbusload can0@500000</code></td><td><span class="tag">观察</span></td></tr>
<tr><td>发送一帧</td><td><code>cansend can0 603#4041600000000000</code></td><td><span class="tag danger">改总线</span></td></tr>
<tr><td>回放</td><td><code>canplayer -I capture.log</code></td><td><span class="tag danger">批量发帧</span>；先映射到 vcan</td></tr>
<tr><td>生成流量</td><td><code>cangen can0 ...</code></td><td><span class="tag danger">高风险压测</span></td></tr>
</tbody>
</table>

## 正常基线与诊断顺序

```
1. ip -details -statistics：接口/控制器/错误计数
2. candump 全量短抓包：先不窄过滤
3. 核对 Node-ID 与 0x1018 实体身份
4. heartbeat/NMT：节点是否在线、网络状态是否允许 PDO
5. RPDO/TPDO：CAN-ID、DLC、mapping、周期、age、sequence
6. Statusword/实际值：CiA 402 与运动状态
7. EMCY/SDO：设备错误与主动诊断
8. 把 state/tx/reference/drive-watchdog 超时带回 hw.read()/write()
```

<table>
<thead><tr><th>现象</th><th>优先层</th><th>不要马上下结论</th></tr></thead>
<tbody>
<tr><td>heartbeat 新鲜，TPDO 过期</td><td>PDO 反馈路径 / mapping / 触发</td><td>不能说状态新鲜</td></tr>
<tr><td>EMCY + 新鲜 Fault Statusword</td><td>驱动器故障</td><td>不等于 CAN bus-off</td></tr>
<tr><td>bus-off</td><td>CAN 通信层</td><td>不能单凭它锁定接线、bit rate 或 ACK 中哪一个</td></tr>
<tr><td>SDO timeout</td><td>非周期请求未按时完成</td><td>不能直接断言对象不存在</td></tr>
<tr><td>SDO abort</td><td>从站明确拒绝</td><td>查 abort code、地址和权限</td></tr>
</tbody>
</table>

<details>

<summary>自查：这里如果说不清，就提问</summary>

<ul>
<li>为什么 NMT Operational 与 CiA 402 Operation enabled 是两套状态？</li>
<li>为什么 heartbeat age 不能替代 TPDO age？</li>
<li>能否从一段 PDO 字节反推出对象，而不看 mapping？</li>
<li>SDO timeout 与 abort 的证据差别是什么？</li>
<li>ERROR-ACTIVE、bus-off、EMCY 分别属于哪一层？</li>
</ul>

</details>

<p>主读：CiA CANopen [1] · CiA NMT [3] · CiA error control [4] · CiA SDO [5] · CiA 402 [6] · Linux SocketCAN [2] · can-utils [7]。</p>

### 工程速查 · 模式与常见对象

<table>
<thead>
<tr>
<th>模式值</th>
<th>名称</th>
<th>主要目标对象</th>
</tr>
</thead>
<tbody>
<tr>
<td>8</td>
<td>CSP</td>
<td>0x607A 目标位置</td>
</tr>
<tr>
<td>9</td>
<td>CSV</td>
<td>0x60FF 目标速度</td>
</tr>
<tr>
<td>10</td>
<td>CST</td>
<td>0x6071 目标力矩</td>
</tr>
<tr>
<td>6</td>
<td>Homing</td>
<td>按设备回零参数</td>
</tr>
</tbody>
</table>

<p>0x6060 为请求模式，0x6061 为实际模式；0x6064/0x606C/0x6077 为位置/速度/力矩反馈。单位、缩放、符号、限值和模式支持查驱动器手册。</p>

<p>Following Error 排查：比对目标与实际位置、首帧初始化、跳变、负载/卡滞、编码器和控制响应。0x6065 是常见误差窗口对象，启用条件和故障动作由设备决定，不能套用“单关节快停→全身快停”作为全部机器人的流程。</p>

## 参考资料

<ol><li><a href="https://www.can-cia.org/can-knowledge/canopen">CAN in Automation · CANopen</a>　CANopen 对象字典、通信服务与设备规范</li><li><a href="https://docs.kernel.org/networking/can.html">Linux kernel · SocketCAN</a>　CAN 网络设备接口与 CAN 帧</li><li><a href="https://www.can-cia.org/can-knowledge/network-management">CiA NMT</a></li><li><a href="https://www.can-cia.org/can-knowledge/error-control-protocols">CiA error control</a></li><li><a href="https://www.can-cia.org/can-knowledge/sdo-protocol">CiA SDO</a></li><li><a href="https://www.can-cia.org/can-knowledge/cia-402-series-canopen-device-profile-for-drives-and-motion-control">CiA 402</a></li><li><a href="https://github.com/linux-can/can-utils">can-utils</a></li></ol>
