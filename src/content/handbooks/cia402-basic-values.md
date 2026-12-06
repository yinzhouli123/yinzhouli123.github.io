---
title: "CiA 402 基本值速查"
summary: "伺服驱动器 Controlword（0x6040）、Statusword（0x6041）位定义与使能状态转移表。"
category: "现场总线与驱动"
date: "2026-12-04"
order: 19
readingTime: 4
shortTitle: "CiA 402 状态字速查"
spineColor: "#4a6b82"
---

<p class="muted">Reference 0004 · 先查后记 · CANopen / EtherCAT CoE</p>

## CiA 402 常用基本值

<p class="goal">这是一张工作速查表，不是一次性背诵任务。基本值来自 controlword 的状态机位；实际项目仍以驱动器手册为准。</p>

## 两个连续对象

<table>
<thead><tr><th>对象</th><th>方向</th><th>用途</th></tr></thead>
<tbody>
<tr><td><code>0x6040</code> Controlword</td><td>主机 → 驱动器</td><td>请求状态转换</td></tr>
<tr><td><code>0x6041</code> Statusword</td><td>驱动器 → 主机</td><td>报告当前状态</td></tr>
</tbody>
</table>

## 正向使能：6 → 7 → F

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

读数示例：0x0427 与 0x0027 的原始值不同，但分别与 0x006F 按位与，结果均为 0x0027，因而在下表中都匹配 Operation enabled。筛掉的位仍可携带其他状态信息。保留原始字供后续解释，同时用掩码结果判定状态。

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

<details>

<summary>30 秒自测</summary>

<p>正向三个基本值是什么？回滚三个基本值是什么？Operation enabled 的掩码与期望值是什么？</p>

<p><strong>答案：</strong><code>06 → 07 → 0F</code>；<code>07 → 06 → 00</code>；<code>0x006F / 0x0027</code>。</p>

</details>

<p>课程：用掩码解码 statusword（原课程延伸阅读） · 通信词汇表（原课程延伸阅读）</p>

<p>来源：CiA 402 官方简介 [1]；公开位表对照 Synapticon Controlword [2] 与 Synapticon Statusword [3]。</p>

## 参考资料

<ol><li><a href="https://www.can-cia.org/can-knowledge/cia-402-series-canopen-device-profile-for-drives-and-motion-control">CiA 402 官方简介</a></li><li><a href="https://doc.synapticon.com/circulo/system_integration/status_and_controlword.html">Synapticon Controlword</a></li><li><a href="https://doc.synapticon.com/circulo/sw5.6/objects_html/6xxx/6041.html">Synapticon Statusword</a></li></ol>
