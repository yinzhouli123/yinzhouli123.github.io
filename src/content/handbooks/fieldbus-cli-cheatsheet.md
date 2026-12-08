---
title: "EtherCAT 与 SocketCAN 命令行速查"
summary: "按设备位置查 IgH 1.6 的主站、从站与对象，或用 Linux SocketCAN 按帧标识符过滤反馈，并区分只读观察与会改变设备状态的操作。"
category: "现场总线与驱动"
date: "2026-12-04"
order: 12
readingTime: 5
search: {"keywords": "ip link candump can-utils ethercat slaves can0"}
printSheet: {"task": "按总线选择命令，区分只读查询与设备写入", "format": "A4 横向双栏 · 1 页"}
shortTitle: "现场总线命令行工具"
spineColor: "#4a6b82"
lookup: {"task": "只看 can0 上的 0x703 标准数据帧", "section": "SocketCAN 接口与 can-utils", "checks": [{"key": "candump can0,703:C00007FF", "reading": "掩码同时检查 11 位标识符、扩展帧和远程帧标志。过滤后只能看到匹配的数据帧。"}, {"key": "DLC / data", "reading": "要确认节点 3 的 heartbeat，再核对长度、状态字节和到达间隔。"}]}
---

## 现场总线工具的适用层次

多台主站可能挂着相同型号的驱动器。先固定主站和环位置，再把同一组选址带进只读查询。

```bash
ethercat master             # 盘点主站
ethercat slaves -m 0        # 示例主站 0，核对实际环位置
ethercat pdos -m 0 -p 2     # 示例环位置 2，核对反馈字段的索引、顺序和位长
```

> 改从站状态、写对象或向 CAN 发帧前，按现场方案确认目标设备、轴号与安全条件。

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
<tr><td>写寄存器/SII</td><td><code>ethercat reg_write</code> / <code>ethercat sii_write</code></td><td><strong>高风险</strong></td></tr>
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

<p><code>candump can0,703:C00007FF</code> 持续监听，按 Ctrl+C 结束。过滤器 703:C00007FF 同时比对 11 位标识符、扩展帧标志和远程帧标志。要判断它是不是节点 3 的 heartbeat，还要看数据长度、状态字节和到达间隔。</p>

<p><code>ip</code> 属于 iproute2，用来配置 SocketCAN 网络接口；<code>candump/cansend/...</code> 才属于 can-utils。can-utils 只处理原始 CAN 帧，不会自动知道某帧是 CANopen heartbeat、PDO 还是 SDO。</p>

## 工具选择与核查顺序

轴状态不更新时，先确认这根轴走哪条总线，再判断应用读到的字段是否来自该轴的本次有效反馈。

<ol>
<li>确认轴的身份与物理位置，记录对应的 SocketCAN 接口与 Node-ID，或 IgH 主站与环位置。</li>
<li>在 SocketCAN 上核对接口状态、错误计数与反馈 CAN-ID；在 IgH 上核对从站状态、映射与 domain 的实际及期望 WKC。</li>
<li>用该轴的当前映射解码一次反馈，检查采样或接收时刻，再和应用读到的值对照。由此确定从哪一层开始没有新数据。</li>
</ol>

<p>要练习发帧或回放，先把工具指向虚拟接口 vcan；以上线上诊断从只读观察开始。</p>

<p>依据：IgH EtherCAT Master 1.6 文档 [1]；linux-can/can-utils [3]；Linux Kernel SocketCAN 文档 [2]。</p>

<p class="muted">具体选项以目标机器上的 <code>ethercat COMMAND --help</code> 和工具版本为准。</p>

## 参考资料

<ol><li><a href="https://docs.etherlab.org/ethercat/1.6/pdf/ethercat_doc.pdf">IgH EtherCAT Master 1.6 · Manual</a>　过程数据域、主站工具与诊断</li><li><a href="https://docs.kernel.org/networking/can.html">Linux kernel · SocketCAN</a>　CAN 网络设备接口与 CAN 帧</li><li><a href="https://github.com/linux-can/can-utils">linux-can/can-utils</a></li></ol>
