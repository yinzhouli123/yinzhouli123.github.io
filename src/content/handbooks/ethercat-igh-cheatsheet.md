---
title: "EtherCAT + IgH CLI 高密度速查"
summary: "EtherCAT 状态机（INIT/PREOP/SAFEOP/OP）、PDO/SDO 映射与 IgH 主站命令行诊断。"
category: "现场总线与驱动"
date: "2026-12-04"
order: 9
readingTime: 14
shortTitle: "EtherCAT 与 IgH"
spineColor: "#4a6b82"
---

<p class="muted">高密度速查 · EtherCAT / CoE / CiA 402 / IgH EtherLab 1.6</p>

## EtherCAT + IgH CLI：从健康总线到过程数据

<p class="goal">正常基线：身份与配置匹配，ESM 按序进入 OP，domain WKC 达到期望，Inputs/Outputs 映射正确且按期交换，DC/周期/freshness 合格，驱动状态由新鲜 Statusword 确认。</p>

## 正常启动与运行

```
MainDevice link UP → 扫描拓扑/环位置 → 核对 Vendor/Product/Revision/Serial
→ INIT：基础初始化、读取 SII、配置地址
→ PRE-OP：Mailbox 可用；CoE SDO 配置 PDO/参数
→ SAFE-OP：Inputs 可用，Outputs 保持安全
→ OP：Inputs + Outputs 可周期交换
→ CiA 402：06 → 07 → 0F，每步等待新鲜 Statusword
→ 周期：MainDevice 写 Outputs、读 Inputs；WKC/周期/DC/freshness 合格
→ 通信线程提交完整快照 → hw.read()；hw.write() 交接命令 → 下一周期 Outputs
```

### 健康基线

<ul class="compact">
<li>Link UP；响应从站数量、顺序和身份符合项目清单。</li>
<li>全部必需从站 ESM 为项目期望，运动时通常为 OP。</li>
<li>slave configuration 与附着设备匹配；PDO/SDO 配置正确。</li>
<li>domain Size 与 mapping 一致，WKC 当前值等于期望值。</li>
<li>周期 deadline、DC deviation、Input age/skew 均在阈值内。</li>
<li>Statusword/actual 合理；Output command sequence 按期发送。</li>
</ul>

### 三套状态不要混

<table><tbody>
<tr><th>EtherCAT ESM</th><td>Mailbox/过程数据通信能力</td></tr>
<tr><th>CiA 402</th><td>驱动功率与运动状态</td></tr>
<tr><th>ros2_control</th><td>hardware/controller 生命周期</td></tr>
</tbody></table>

<p><code>ESM OP</code> 不等于 <code>Operation enabled</code>；两者也不等于 hardware <code>ACTIVE</code>。</p>

## 从网线到应用数据

<table>
<thead><tr><th>部件/文件</th><th>在哪里</th><th>作用</th><th>不要混成</th></tr></thead>
<tbody>
<tr><td>PHY</td><td>端口物理层</td><td>电/光信号收发</td><td>不是 PDO 解码</td></tr>
<tr><td>ESC</td><td>SubDevice 通信控制器</td><td>在途处理 EtherCAT、管理本地通信资源</td><td>不是伺服功率级</td></tr>
<tr><td>DPRAM</td><td>ESC 内/旁</td><td>总线侧与本地应用交换运行时数据</td><td>不是 MainDevice process image</td></tr>
<tr><td>PDI</td><td>ESC ↔ 本地 CPU/FPGA</td><td>本地应用访问 ESC</td><td>不是以太网端口</td></tr>
<tr><td>SII</td><td>设备 EEPROM</td><td>身份和启动/通信资料</td><td>不是 ESI XML</td></tr>
<tr><td>ESI</td><td>MainDevice 侧文件</td><td>设备描述、能力、默认 PDO 等</td><td>文件不证明运行配置已生效</td></tr>
<tr><td>process image</td><td>MainDevice 内存</td><td>全网逻辑 Inputs/Outputs</td><td>不是单个从站 DPRAM</td></tr>
</tbody>
</table>

## EtherCAT State Machine

```
正常控制路径：INIT ⇄ PRE-OP ⇄ SAFE-OP ⇄ OP

INIT：    建立基础通信与配置
PRE-OP：  Mailbox/CoE 配置
SAFE-OP： 验证 Inputs、同步与安全输出
OP：      完整 Inputs + Outputs 周期运行

可选 BOOT：通常从 INIT 进入，用于固件下载等，不在普通运动启动路径
发生状态/配置错误：从站可拒绝升迁或退到较低状态，并设置 AL error/code
```

<table>
<thead><tr><th>状态</th><th>值</th><th>Mailbox</th><th>Inputs</th><th>Outputs</th><th>典型工作</th></tr></thead>
<tbody>
<tr><td>INIT</td><td><code>0x01</code></td><td>否</td><td>否</td><td>否</td><td>基础初始化、SII/寄存器配置</td></tr>
<tr><td>BOOT（可选）</td><td><code>0x03</code></td><td>Boot mailbox</td><td>否</td><td>否</td><td>常用于 FoE 固件下载；不是正常控制状态</td></tr>
<tr><td>PRE-OP</td><td><code>0x02</code></td><td>是</td><td>否</td><td>否</td><td>CoE SDO 配置</td></tr>
<tr><td>SAFE-OP</td><td><code>0x04</code></td><td>是</td><td>是</td><td>不正常应用运动输出</td><td>验证输入和同步</td></tr>
<tr><td>OP</td><td><code>0x08</code></td><td>是</td><td>是</td><td>是</td><td>完整周期交换</td></tr>
</tbody>
</table>

<p><strong>AL Control</strong>承载 MainDevice 的状态请求；<strong>AL Status</strong>给实际 ESM 与错误标志；<strong>AL Status Code</strong>补充失败原因。命令请求成功返回不能替实际状态确认；它们也都不是 CiA 402 Statusword。</p>

<table>
<thead><tr><th>典型转换</th><th>MainDevice/从站正在完成</th><th>完成检查</th></tr></thead>
<tbody>
<tr><td>INIT → PRE-OP</td><td>配置/启用 mailbox 通道</td><td>实际 AL Status = PRE-OP，无阻塞 AL code</td></tr>
<tr><td>PRE-OP → SAFE-OP</td><td>配置 SM/FMMU/PDO/DC，开始安全输入交换</td><td>Inputs、同步和配置可用</td></tr>
<tr><td>SAFE-OP → OP</td><td>允许正常应用 Outputs</td><td>实际 OP、WKC/周期数据符合预期</td></tr>
<tr><td>OP → SAFE-OP</td><td>停止正常应用运动 Outputs，保留 Inputs</td><td>实际 SAFE-OP；设备输出进入定义的安全行为</td></tr>
<tr><td>任意降级/ERROR</td><td>配置、同步、watchdog 或应用层条件失败</td><td>AL Status/Code + master 日志；不要只重发 OP</td></tr>
</tbody>
</table>

## 周期过程数据：内容、内存、通道

追踪一个位置反馈时，先从 PDO mapping 确定对象、位宽与顺序，再核对应用从 domain process image 中读取的偏移和类型。即使 Working Counter 符合期望，应用从相邻偏移取数仍可能得到一个看似合理的位置。报文被处理和字段被正确解释，要用两种证据确认。

<table>
<thead><tr><th>概念</th><th>回答的问题</th></tr></thead>
<tbody>
<tr><td>PDO mapping</td><td>周期数据里有哪些对象、顺序和 bit 长度？</td></tr>
<tr><td>FMMU</td><td>全网逻辑地址怎样映射到从站本地内存？</td></tr>
<tr><td>SyncManager</td><td>ESC 总线侧与本地应用如何安全协调一段 buffer？</td></tr>
<tr><td>Domain（IgH）</td><td>应用把哪些周期数据组织成一段 process image？</td></tr>
</tbody>
</table>

```
常见伺服（以实际配置为准）
SM0：Mailbox MainDevice → SubDevice
SM1：Mailbox SubDevice → MainDevice
SM2：Output / RxPDO     MainDevice → SubDevice
SM3：Input  / TxPDO     SubDevice → MainDevice

LRD：逻辑读   LWR：逻辑写   LRW：逻辑读写
```

<p>CoE 的 RxPDO/TxPDO 从从站视角命名；EtherCAT Output/Input 从 MainDevice 视角命名：RxPDO ≈ Output，TxPDO ≈ Input。</p>

### 示例：mapping + 原始字节

```
RxPDO 0x1600: 6040:00/16 Controlword + 607A:00/32 Target position
Output bytes: 0F 00 E8 03 00 00 → Controlword=0x000F, target=1000

TxPDO 0x1A00: 6041:00/16 Statusword + 6064:00/32 Position actual
Input bytes:  27 00 20 03 00 00 → Statusword=0x0027, actual=800
```

<p>示例里的 1000 和 800 是映射对象解码出的原始位置值，不能直接读作角度。以反馈帧为例，27 00 解出状态字 0x0027，20 03 00 00 解出原始位置 0x00000320，即十进制 800。该偏移只适用于图示映射；换一台设备时先看其实际 PDO 布局。先看 mapping 再解释字节；CoE 多字节过程数据通常低字节在前。对象单位、符号和缩放以驱动手册/配置为准。</p>

### 工程速查 · 状态与映射

<table>
<thead>
<tr>
<th>状态</th>
<th>工作中检查什么</th>
</tr>
</thead>
<tbody>
<tr>
<td>INIT</td>
<td>基础寄存器、SII 身份与拓扑；邮箱未就绪</td>
</tr>
<tr>
<td>PRE-OP</td>
<td>邮箱通信；按设备允许项配置 CoE 对象与 PDO</td>
</tr>
<tr>
<td>SAFE-OP</td>
<td>输入过程数据可用，输出行为由设备配置决定</td>
</tr>
<tr>
<td>OP</td>
<td>正常过程数据输出；不等于驱动器已使能</td>
</tr>
</tbody>
</table>

<p>FMMU 管逻辑地址映射；SyncManager 管 EtherCAT 与设备应用侧的数据交接。CoE 常见 0x1600/0x1A00 为 PDO mapping，0x1C12/0x1C13 为 PDO assignment。是否支持动态修改、修改顺序和允许状态，查 ESI 与设备手册。</p>

<p>依据：Beckhoff 从站状态机 [2]。</p>

## 一个健康周期的五个信号

<table>
<thead><tr><th>信号</th><th>检查什么</th><th>典型异常</th></tr></thead>
<tbody>
<tr><td>Frame deadline / period</td><td>周期帧是否按时完成</td><td>超期、jitter</td></tr>
<tr><td>WKC</td><td>预期 datagram 访问是否贡献计数</td><td><code>17/18</code>：至少部分访问未成功</td></tr>
<tr><td>ESM / AL status</td><td>从站当前通信状态</td><td>SAFEOP + ERROR、拒绝 OP</td></tr>
<tr><td>DC deviation</td><td>多设备时钟偏差</td><td>同步误差超限</td></tr>
<tr><td>Input age / skew</td><td>应用状态是否新鲜、完整、同批次</td><td>撕裂快照、过期反馈</td></tr>
</tbody>
</table>

<p>WKC 匹配说明当次访问计数符合配置预期，不解释对象业务值；CRC/PHY 计数上涨提示物理链路迹象，但不能替代 WKC、ESM、DC 或 freshness。</p>

### 工程速查 · WKC

<p>每个 datagram 按实际命令计算期望值。读/写命令成功通常各 +1；读写命令仅读成功 +1、仅写成功 +2、两者成功 +3。不能只按从站数量统一估计。</p>

<ul>
<li>0 或偏小：地址、映射、SM/FMMU、设备状态、链路/掉电。</li>
<li>波动：结合错误计数、帧时间、线缆与主站周期排查。</li>
<li>正常但数据错：继续核对映射语义、长度、字节序与设备数据有效位。</li>
</ul>

<p>依据：Beckhoff 命令与 WKC [3]。</p>

### 工程速查 · DC 与时序

<p>核对参考时钟是否支持 DC，SYNC0/SYNC1 周期、相位和输出数据到达窗口是否与驱动配置一致。硬件时间分辨率不等于整机同步误差；控制更新率与 SYNC0 可存在设备支持的多速率关系，不强制一比一。</p>

<p>周期抖动、DC 时钟误差、命令年龄分别测量。cyclictest 只覆盖主机唤醒延迟，不代替 DC 诊断。SM watchdog 报警时先查帧到达与负载，不直接延长 timeout 掩盖问题。</p>

<p>依据： Beckhoff DC [4] 。</p>

## IgH / EtherLab CLI 1.6

<p><strong>全局：</strong><code>-m N</code> 选 master；默认所有 master。多主站现场显式指定。</p>

<table>
<thead><tr><th>目的</th><th>命令模板</th><th>读法/风险</th></tr></thead>
<tbody>
<tr><td>主站概况</td><td><code>ethercat master -m 0</code></td><td>Link、响应从站数、设备</td></tr>
<tr><td>实际从站</td><td><code>ethercat slaves -m 0 [-v]</code></td><td>绝对环位置、alias:relative、ESM、名称</td></tr>
<tr><td>应用配置</td><td><code>ethercat config -m 0 [-v]</code></td><td>期望身份、附着位置、PDO/启动 SDO</td></tr>
<tr><td>周期 domain</td><td><code>ethercat domains -m 0 [-d 0] [-v]</code></td><td>LogBaseAddr、Size、WKC；<code>-v</code> 展开 FMMU/字节</td></tr>
<tr><td>SM/PDO mapping</td><td><code>ethercat pdos -m 0 -p 4</code></td><td>单从站；SM、PDO assignment、entry</td></tr>
<tr><td>对象字典说明</td><td><code>ethercat sdos -m 0 -p 4</code></td><td>地址、权限、类型；不是当前值</td></tr>
<tr><td>读 CoE 对象</td><td><code>ethercat upload -m 0 -p 4 -t uint16 0x6041 0</code></td><td>单从站；只读请求</td></tr>
<tr><td>CRC/PHY</td><td><code>ethercat crc -m 0</code></td><td>观察；<code>crc reset</code> 会清证据</td></tr>
<tr><td>读寄存器/SII</td><td><code>reg_read</code> / <code>sii_read</code></td><td>低层只读请求</td></tr>
<tr><td>写 SDO</td><td><code>ethercat download ...</code></td><td><span class="tag danger">写设备</span></td></tr>
<tr><td>请求 ESM</td><td><code>ethercat states ... OP</code></td><td><span class="tag danger">改状态</span></td></tr>
<tr><td>重新扫描</td><td><code>ethercat rescan -m 0</code></td><td><span class="tag danger">扰动主站</span></td></tr>
<tr><td>写寄存器/SII/alias</td><td><code>reg_write</code>/<code>sii_write</code>/<code>alias</code></td><td><span class="tag danger">高风险</span></td></tr>
</tbody>
</table>

### 选择器语义

<table><tbody>
<tr><th><code>slaves/pdos/upload -p 2</code></th><td>绝对环位置 2</td></tr>
<tr><th><code>-a 100 -p 1</code></th><td>alias 100 后相对位置 1</td></tr>
<tr><th><code>-a 100</code></th><td>可能选择 alias 组内多台；遇到新 alias 停止</td></tr>
<tr><th><code>config -p 2</code></th><td>特别：假定 alias 0，配置相对位置 2</td></tr>
</tbody></table>

<p><code>upload</code> 要求唯一从站。位置不是永久身份；执行对象访问前核对 Vendor/Product/Revision/Serial。</p>

### SDO 读取结果

<table><tbody>
<tr><th>成功</th><td>本次对象读取完成；只说明本次返回值</td></tr>
<tr><th>protocol timeout</th><td>未按时完成有效应答；根因待查</td></tr>
<tr><th>SDO abort</th><td>收到从站明确拒绝；查 abort code、地址、权限</td></tr>
<tr><th>requires a single slave</th><td>本地选择失败，请求尚未发给某台从站</td></tr>
</tbody></table>

### 工程速查 · SDO 错误码

<table>
<thead>
<tr>
<th>代码</th>
<th>含义</th>
</tr>
</thead>
<tbody>
<tr>
<td>0x05030000</td>
<td>Toggle bit 未交替</td>
</tr>
<tr>
<td>0x05040000</td>
<td>协议超时</td>
</tr>
<tr>
<td>0x05040001</td>
<td>命令说明符无效或未知</td>
</tr>
<tr>
<td>0x06010000 / 0x06010002</td>
<td>不支持访问 / 写只读对象</td>
</tr>
<tr>
<td>0x06020000 / 0x06090011</td>
<td>对象 / 子索引不存在</td>
</tr>
<tr>
<td>0x06040041 / 0x06040042</td>
<td>不可映射 / 映射长度超限</td>
</tr>
<tr>
<td>0x06090030</td>
<td>参数超范围</td>
</tr>
<tr>
<td>0x08000022</td>
<td>当前设备状态不允许</td>
</tr>
</tbody>
</table>

<p>SDO 参数流程放在非实时配置路径，遵守主站库的通道串行与超时约束。不同从站是否可并行取决于实现。</p>

<p>依据：TI SDO Abort Codes [5]。</p>

## 现场只读排查

```
1. ethercat master  -m 0      # 链路、响应数
2. ethercat slaves -m 0      # 拓扑、身份线索、ESM
3. ethercat domains -m 0     # Size、WKC
4. ethercat config -m 0 -v   # 应用配置意图与附着设备
5. ethercat domains -m 0 -d 0 -v  # 参与者、方向、原始字节
6. ethercat pdos -m 0 -p N         # mapping
7. ethercat upload -m 0 -p N -t TYPE INDEX SUB  # 单对象确认
8. ethercat crc -m 0          # 物理错误迹象
```

<p>先保存证据，不先执行 <code>states</code>、<code>rescan</code>、<code>download</code>。出现 SAFEOP 与 WKC 不匹配时可优先调查该从站，但不能仅凭同时发生就确定唯一因果。</p>

<details>

<summary>自查：这里如果说不清，就提问</summary>

<ul>
<li>ESM OP、CiA 402 Operation enabled、hardware ACTIVE 的差别？</li>
<li>PDO mapping、FMMU、SyncManager、domain 分别回答什么？</li>
<li>WKC 18/18 能说明什么，Input age 又补充什么？</li>
<li><code>config -p</code> 为什么和 <code>slaves -p</code> 不同？</li>
<li>ESI、SII、ESC DPRAM、process image 各在哪里？</li>
</ul>

</details>

### 工程速查 · 排查顺序

<p>适用范围：以下判据用于核对主站与从站的协议状态。实际驱动器的映射与同步参数应对照 ESI 和设备手册确认。</p>

<ol>
<li>物理链路：供电、网口 link、线缆、从站顺序，核对 Vendor ID / Product Code / Revision 与 ESI。</li>
<li>主站帧收发：Wireshark 用 <code>ecat</code> 或 <code>eth.type == 0x88a4</code>；IgH 可用 <code>ethercat slaves</code>（其他主站用自身工具）。</li>
<li>从站状态与 AL Status Code：定位卡在什么转换，再查 SM、FMMU、PDO 和 DC 配置。</li>
<li>比对预期/实际 WKC，检查过程映像的长度、偏移、字节序、单位和数据新鲜度。</li>
<li>总线 OP 后仍需确认驱动 CiA 402 状态、模式反馈与初始目标。</li>
</ol>

## 参考资料

<ol><li><a href="https://docs.etherlab.org/ethercat/1.6/pdf/ethercat_doc.pdf">IgH EtherCAT Master 1.6 · Manual</a>　过程数据域、主站工具与诊断</li><li><a href="https://infosys.beckhoff.com/content/1033/el2535/1036980875.html">Beckhoff 从站状态机</a></li><li><a href="https://infosys.beckhoff.com/content/1033/tc3_io_intro/1446515467.html">Beckhoff 命令与 WKC</a></li><li><a href="https://infosys.beckhoff.com/content/1033/ethercatsystem/2469102219.html">Beckhoff DC</a></li><li><a href="https://software-dl.ti.com/processor-industrial-sw/esd/ind_comms_sdk/am243x/09_00_00_03/docs/am243x/ethercat_slave/group___s_d_o_abort.html">TI SDO Abort Codes</a></li></ol>
