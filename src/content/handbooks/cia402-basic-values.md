---
title: "CiA 402 基本值速查"
summary: "对照 CANopen 或 EtherCAT CoE 驱动的 0x6040 请求与 0x6041 状态字，查使能、回滚与故障。下例判读状态字 0x0427。"
category: "现场总线与驱动"
date: "2026-12-04"
order: 11
readingTime: 3
search: {"sections": [{"heading": "Statusword 状态解码", "aliases": ["轴不动", "电机不转", "驱动使能状态", "0x6041"]}], "referenceTerms": ["0x6041"], "keywords": "Controlword Statusword 使能失败 Operation enabled"}
printSheet: {"task": "逐步核对 Controlword 请求与 Statusword 掩码", "format": "A4 纵向 · 1 页"}
shortTitle: "CiA 402 状态字速查"
spineColor: "#4a6b82"
lookup: {"task": "轴是否已使能？", "answer": "0x0427 & 0x006F = 0x0027→Operation enabled", "section": "Statusword 状态解码", "checks": [{"key": "Statusword & 0x006F", "reading": "读取 0x6041 的值再取掩码。示例读数 0x0427 与 0x006F 按位与得到 0x0027，对应 Operation enabled。"}, {"key": "bit 10", "reading": "保存原始状态字。0x0427 比 0x0027 多置的这一位，要结合工作模式与驱动手册解释。"}]}
---

<span id="cia-402-常用基本值"></span>

## 两个相邻对象

把每次状态请求与随后读到的驱动反馈配对。

<table>
<thead><tr><th>对象</th><th>方向</th><th>用途</th></tr></thead>
<tbody>
<tr><td><code>0x6040</code> Controlword</td><td>主机 → 驱动器</td><td>请求状态转换</td></tr>
<tr><td><code>0x6041</code> Statusword</td><td>驱动器 → 主机</td><td>报告当前状态</td></tr>
</tbody>
</table>

## 正向使能：6 → 7 → F

每行是一个请求和一个反馈条件。读回同一轴的新 0x6041，按下文掩码解出本行的等待状态，再判断能否进入下一行。

<table>
<thead><tr><th>请求</th><th>基本值</th><th>等待状态</th></tr></thead>
<tbody>
<tr><td>Shutdown</td><td><code>0x0006</code></td><td>Ready to switch on</td></tr>
<tr><td>Switch on</td><td><code>0x0007</code></td><td>Switched on</td></tr>
<tr><td>Enable operation</td><td><code>0x000F</code></td><td>Operation enabled</td></tr>
</tbody>
</table>

## 逐步回滚：7 → 6 → 0

<table>
<thead><tr><th>请求</th><th>基本值</th><th>等待状态</th></tr></thead>
<tbody>
<tr><td>Disable operation</td><td><code>0x0007</code></td><td>Switched on</td></tr>
<tr><td>Shutdown</td><td><code>0x0006</code></td><td>Ready to switch on</td></tr>
<tr><td>Disable voltage</td><td><code>0x0000</code></td><td>Switch on disabled</td></tr>
</tbody>
</table>

<p><code>0x0007</code> 的名称依赖当前状态：从 Ready to switch on 出发是 Switch on；从 Operation enabled 出发是 Disable operation。</p>

## Statusword 状态解码

构造例中，同一轴有两个候选状态字：0x0027 和 0x0427。按下表 Operation enabled 行的掩码 0x006F 筛选，两者都得到 0x0027。

保留原始字。后者多出的 0x0400 是 bit 10，位于状态掩码之外，要结合设备和当前模式解释。

<table>
<thead><tr><th>状态</th><th>用于筛选的掩码</th><th>筛选结果应等于</th></tr></thead>
<tbody>
<tr><td>Not ready to switch on</td><td><code>0x004F</code></td><td><code>0x0000</code></td></tr>
<tr><td>Switch on disabled</td><td><code>0x004F</code></td><td><code>0x0040</code></td></tr>
<tr><td>Ready to switch on</td><td><code>0x006F</code></td><td><code>0x0021</code></td></tr>
<tr><td>Switched on</td><td><code>0x006F</code></td><td><code>0x0023</code></td></tr>
<tr><td>Operation enabled</td><td><code>0x006F</code></td><td><code>0x0027</code></td></tr>
<tr><td>Quick stop active</td><td><code>0x006F</code></td><td><code>0x0007</code></td></tr>
<tr><td>Fault reaction active</td><td><code>0x004F</code></td><td><code>0x000F</code></td></tr>
<tr><td>Fault</td><td><code>0x004F</code></td><td><code>0x0008</code></td></tr>
</tbody>
</table>

<p>判断方式：先计算 <code>filtered = statusword &amp; mask</code>，再检查 <code>filtered == 表中结果</code>。表中最后一列不是要发送的命令，也不是完整 statusword，只是筛选后用于识别状态的图案。这不替代帧有效性、新鲜度、轴号、warning 或机械安全检查。</p>

<p>来源：CiA 402 官方简介 [1]；公开位表对照 Synapticon Controlword [2] 与 Synapticon Statusword [3]。</p>

## 参考资料

<ol><li><a href="https://www.can-cia.org/can-knowledge/cia-402-series-canopen-device-profile-for-drives-and-motion-control">CiA 402 官方简介</a></li><li><a href="https://doc.synapticon.com/circulo/system_integration/status_and_controlword.html">Synapticon Controlword</a></li><li><a href="https://doc.synapticon.com/circulo/sw5.6/objects_html/6xxx/6041.html">Synapticon Statusword</a></li></ol>
