---
title: "实时 Linux：控制线程的延迟从哪里来"
summary: "控制循环抖动，延迟来自唤醒还是循环内的工作？用 cyclictest 建立同负载对照，再核对控制线程的 CPU、优先级和各阶段耗时。"
category: "控制与实时"
date: "2026-12-04"
order: 8
readingTime: 4
lookup: {"task": "怎样读 cyclictest 的唤醒延迟？", "section": "测量与定位", "checks": [{"key": "-t1 -i1000", "reading": "单线程以 1000 μs 为计划唤醒间隔。直方图记录实际唤醒相对计划时刻的偏差，单位为 μs。"}, {"key": "-h200", "reading": "200 是直方图范围。连同 Max、溢出数、负载、绑核和测试时长一起记录；有限观测只覆盖本次工况。"}]}
---

<p>基线为 Linux 6.12 文档与 Linux man-pages。这里保存配置与测量顺序，不包含目标机器的延迟实测结果。</p>

## 先记录环境

```bash
uname -a  # 内核版本与构建信息
cat /sys/kernel/realtime   # 若目标内核提供此接口
ulimit -r  # 当前 shell 可申请的实时优先级上限
ulimit -l  # 当前 shell 的锁页限额
cat /proc/sys/kernel/sched_rt_period_us   # 配额统计窗口，单位 μs
cat /proc/sys/kernel/sched_rt_runtime_us  # 同一窗口的实时运行预算，−1 表示未设此项限制
cat /proc/interrupts  # 按 CPU 比较 IRQ 计数，增量需两次取样
```

<p>确认内核配置/发行版实时支持、CPU/IRQ 布局、调度权限和 memlock 限额。PREEMPT_RT 保留 raw spinlocks 等不可抢占路径，不能单凭内核名称宣称整机硬实时。</p>

<p>依据：内核锁类型 [1]。</p>

## 应用进入实时循环前

<ul>
<li>预分配并初始化实际路径的缓冲、Model/Data、栈与线程资源，避免首次使用时加载和分配。</li>
<li>检查 mlockall、亲和性和调度配置的返回值；锁页不代替预触碰与后续映射/写时复制分析。</li>
<li>FIFO/RR 优先级按 IRQ、控制线程和数据依赖分配，没有统一 80/90/99 模板；注意 RT throttling 与饥饿。</li>
<li>CPU 隔离优先评估 cpuset；isolcpus 的调度域隔离已不推荐，隔离不能消除 IRQ/IPI/SMI。</li>
<li>IRQ 同核或分核以驱动路径测量决定，不统一指定。</li>
</ul>

<p>依据：mlock [2]、调度 [3]、内核参数 [4]。</p>

## 周期与超期

<p>使用一致的单调时钟；Linux 可用 <code>clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, ...)</code>。EINTR 用同一绝对时刻重试，其他错误显式处理。绝对等待只避免累计相对等待误差，不保证准时醒来。</p>

<p>记录唤醒延迟、read/update/write、总线交换和数据年龄；超期后按控制方案跳过过期释放点或降级，避免连续突发“追赶”。在实时线程入口读取已提交的完整快照，并定义队列满时的处理策略。</p>

<p>依据：clock_nanosleep [5]。</p>

## 测量与定位

cyclictest 让一个测量线程按期唤醒，记录实际唤醒相对计划时刻的偏差。它不执行应用的硬件读取、控制计算和写出，因此系统唤醒分布可以作为对照，应用仍需记录自己的周期轨迹。比较两组数据前先对齐 CPU、优先级和负载，否则即使直方图相差很大，也无法把差异归给循环内的工作。

```bash
# 示例：CPU 2、优先级 80、一个测量线程、10 分钟；实际按机器调整
sudo cyclictest -m -p80 -a2 -t1 -i1000 -D10m -h200 --histfile=hist.txt
```

这条命令每 1000 μs 唤醒一次（1 kHz），直方图记录实际唤醒比计划晚了多少微秒。

- **读这次结果**　`-h200` 限定直方图范围。连同溢出数和 Max 一起看，避免漏掉落在图外的延迟。
- **比较工况**　分别测空载、代表性压力和真实控制负载，记录 CPU、调度策略、配置、温度、时长和丢周期数。

10 分钟内的最大观测值只适用于当时的工况。应用验收线要从周期预算推导；这次测量给不出最坏上界。

<p>定位时按需要使用 ftrace 的调度/irqsoff 跟踪；IRQ entry→exit 只代表处理函数区间，不等于全部关中断时间。跟踪本身会扰动结果。</p>

## 电源与内存拓扑

<p>performance governor 不保证物理频率恒定。SMT、Turbo、C-state 改动做受控对比并记录热稳定状态；<code>processor.max_cstate=0</code> 不能直接解释为 C0。按实际驱动查参数，不统一套用 idle=poll。单路 CPU 也可能有多个 NUMA 节点，按实际拓扑核对线程与内存位置。</p>

## 参考资料

<ol><li><a href="https://docs.kernel.org/6.12/locking/locktypes.html">内核锁类型</a></li><li><a href="https://man7.org/linux/man-pages/man2/mlock.2.html">mlock</a></li><li><a href="https://man7.org/linux/man-pages/man7/sched.7.html">调度</a></li><li><a href="https://docs.kernel.org/6.12/admin-guide/kernel-parameters.html">内核参数</a></li><li><a href="https://man7.org/linux/man-pages/man2/clock_nanosleep.2.html">clock_nanosleep</a></li><li><a href="https://manpages.debian.org/bookworm/rt-tests/cyclictest.8.en.html">rt-tests · cyclictest 参数与单位（Debian bookworm）</a></li></ol>
