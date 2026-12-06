---
title: "EtherCAT 与 SocketCAN 命令行速查"
summary: "汇集 EtherCAT 主站、ip link、can-utils 等现场联调一线高频命令行操作。"
category: "现场总线与驱动"
date: "2026-12-04"
order: 12
readingTime: 5
shortTitle: "现场总线命令行工具"
spineColor: "#4a6b82"
---

<p class="muted">现场总线命令行速查 · IgH/EtherLab 1.6 · Linux SocketCAN/can-utils</p>

## 现场总线工具的适用层次

<p class="goal">遇到多台主站或重复型号的驱动器，先用 <code>ethercat master</code>、<code>ethercat slaves -m 0</code> 确认目标主站与环位置，再把所选主站和位置带入后续的只读查询。这里的 0 是示例主站编号。任何会改变从站状态、对象字典、寄存器、SII 或向 CAN 总线发帧的命令，都先确认设备、轴号和安全条件。</p>

## IgH / EtherLab ethercat

<table>
<thead><tr><th>目的</th><th>命令</th><th>风险</th></tr></thead>
<tbody>
<tr><td>主站与网卡概况</td><td><code>ethercat master</code></td><td>只读</td></tr>
<tr><td>实际扫描到的从站</td><td><code>ethercat slaves [-v]</code></td><td>只读</td></tr>
<tr><td>应用配置的从站</td><td><code>ethercat config [-v]</code></td><td>只读</td></tr>
<tr><td>Domain、过程数据与 WKC</td><td><code>ethercat domains [-v]</code></td><td>只读</td></tr>
<tr><td>SM、PDO assignment/mapping</td><td><code>ethercat pdos -p N</code></td><td>只读</td></tr>
<tr><td>对象字典列表</td><td><code>ethercat sdos -p N</code></td><td>只读请求</td></tr>
<tr><td>读取一个 CoE SDO</td><td><code>ethercat upload -p N -t uint16 0x6041 0</code></td><td>只读请求</td></tr>
<tr><td>读取 ESC 寄存器</td><td><code>ethercat reg_read -p N ADDRESS SIZE</code></td><td>低层只读</td></tr>
<tr><td>读取 SII</td><td><code>ethercat sii_read -p N [-v]</code></td><td>低层只读</td></tr>
<tr><td>CRC/PHY 错误计数</td><td><code>ethercat crc</code></td><td>只读；<code>crc reset</code> 会清计数</td></tr>
<tr><td>写 CoE SDO</td><td><code>ethercat download -p N -t TYPE INDEX SUB VALUE</code></td><td><strong>写设备</strong></td></tr>
<tr><td>请求 ESM 状态</td><td><code>ethercat states -p N OP</code></td><td><strong>改状态</strong></td></tr>
<tr><td>重新扫描总线</td><td><code>ethercat rescan</code></td><td><strong>改主站运行状态</strong></td></tr>
<tr><td>写寄存器/SII</td><td><code>reg_write</code> / <code>sii_write</code></td><td><strong>高风险</strong></td></tr>
</tbody>
</table>

<p>未写 <code>-m</code> 时默认选择所有 master；多主站现场应显式指定。对 <code>slaves/upload/pdos</code> 等从站选择，单独 <code>-p N</code> 是绝对环位置，<code>-a/-p</code> 合用时是 alias 后的相对位置；但 <code>config -p N</code> 特别表示 alias 0 下的配置相对位置。具体以对应子命令的 <code>--help</code> 为准。</p>

## SocketCAN 接口与 can-utils

<table>
<thead><tr><th>目的</th><th>命令</th><th>风险</th></tr></thead>
<tbody>
<tr><td>查看接口、状态与计数</td><td><code>ip -details -statistics link show can0</code></td><td>只读</td></tr>
<tr><td>配置并启动 500 kbit/s</td><td><code>ip link set can0 up type can bitrate 500000</code></td><td>改接口</td></tr>
<tr><td>停止接口</td><td><code>ip link set can0 down</code></td><td>改接口</td></tr>
<tr><td>观察普通 CAN 流量并显示丢帧计数</td><td><code>candump -ta -e -d can0</code></td><td>只读</td></tr>
<tr><td>只看 11 位标识符为 0x703 的数据帧</td><td><code>candump can0,703:C00007FF</code></td><td>只读</td></tr>
<tr><td>记录 candump 日志</td><td><code>candump -l can0</code></td><td>只读/写文件</td></tr>
<tr><td>观察变化字节</td><td><code>cansniffer can0</code></td><td>只读</td></tr>
<tr><td>估算总线负载</td><td><code>canbusload can0@500000</code></td><td>只读</td></tr>
<tr><td>发送一帧</td><td><code>cansend can0 603#4041600000000000</code></td><td><strong>向总线发帧</strong></td></tr>
<tr><td>回放日志</td><td><code>canplayer -I candump.log</code></td><td><strong>批量发帧</strong></td></tr>
<tr><td>生成测试流量</td><td><code>cangen ...</code></td><td><strong>高风险压测</strong></td></tr>
</tbody>
</table>

<p>过滤器 703:C00007FF 同时比对 11 位标识符、扩展帧标志和远程帧标志。要判断它是不是节点 3 的 heartbeat，还要看数据长度、状态字节和到达间隔。</p>

<p><code>ip</code> 属于 iproute2，用来配置 SocketCAN 网络接口；<code>candump/cansend/...</code> 才属于 can-utils。can-utils 只处理原始 CAN 帧，不会自动知道某帧是 CANopen heartbeat、PDO 还是 SDO。</p>

## 工具选择与核查顺序

面对“轴状态不更新”，先明确承载这条反馈的总线。SocketCAN 上观察到某个 CAN-ID 后，要结合节点配置与 PDO 映射解释载荷；在 IgH 系统上则核对从站位置、过程数据映射和 domain 状态。两条路径最终都要落到同一问题：应用读到的字段，是否来自预期轴的本次有效反馈？

<ol>
<li>IgH 工具边界：<code>master</code>、<code>slaves</code>、从站选择。</li>
<li>过程数据诊断：<code>config</code>、<code>domains</code>、<code>pdos</code>、WKC。</li>
<li>CoE 访问：<code>sdos</code>、<code>upload</code>、<code>download</code> 与数据类型。</li>
<li>低层与危险命令：CRC、register、SII、states、rescan。</li>
<li>SocketCAN 接口配置与统计。</li>
<li><code>candump</code> 时间戳、过滤、错误帧与日志。</li>
<li><code>cansend</code>、<code>canplayer</code>、<code>cangen</code>，先在 <code>vcan</code> 练习。</li>
<li>把原始 CAN 帧重新解释为 CANopen NMT、heartbeat、PDO 和 SDO。</li>
</ol>

<p>依据：IgH EtherCAT Master 1.6 文档 [1]；linux-can/can-utils [3]；Linux Kernel SocketCAN 文档 [2]。</p>

<p class="muted">具体选项以目标机器上的 <code>ethercat COMMAND --help</code> 和工具版本为准。</p>

## 参考资料

<ol><li><a href="https://docs.etherlab.org/ethercat/1.6/pdf/ethercat_doc.pdf">IgH EtherCAT Master 1.6 · Manual</a>　过程数据域、主站工具与诊断</li><li><a href="https://docs.kernel.org/networking/can.html">Linux kernel · SocketCAN</a>　CAN 网络设备接口与 CAN 帧</li><li><a href="https://github.com/linux-can/can-utils">linux-can/can-utils</a></li></ol>
