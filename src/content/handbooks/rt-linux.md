---
title: "实时 Linux 工作速查"
summary: "PREEMPT_RT 内核、SCHED_FIFO 优先级、CPU 绑核、内存锁定与 cyclictest 唤醒延迟测量方法。"
category: "控制与实时"
date: "2026-12-04"
order: 8
readingTime: 4
shortTitle: "实时 Linux 速查"
spineColor: "#c15f3c"
---

<p>基线为 Linux 6.12 文档与 Linux man-pages。这里保存配置与测量顺序，不包含目标机器的延迟实测结果。</p>

## 先记录环境

```bash
uname -a
cat /sys/kernel/realtime   # 若目标内核提供此接口
ulimit -r
ulimit -l
cat /proc/sys/kernel/sched_rt_runtime_us
cat /proc/interrupts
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
sudo cyclictest -m -p80 -a2 -t1 -D10m -h200 --histfile=hist.txt
```

<p>默认以微秒报告延迟，本例 -h200 设置直方图范围。10 分钟内的最大观测值只属于这次 CPU、调度策略与负载组合；若有样本落在范围外，要连同溢出数与 Max 一起读。分别测空载、代表性压力与真实控制负载，并记录配置、温度、时长、直方图溢出、最大观测值和丢周期。cyclictest 只测定时唤醒，有限测试最大值不是最坏上界；没有统一“小于 50 μs 就够用”的验收线。</p>

<p>定位时按需要使用 ftrace 的调度/irqsoff 跟踪；IRQ entry→exit 只代表处理函数区间，不等于全部关中断时间。跟踪本身会扰动结果。</p>

## 电源与内存拓扑

<p>performance governor 不保证物理频率恒定。SMT、Turbo、C-state 改动做受控对比并记录热稳定状态；<code>processor.max_cstate=0</code> 不能直接解释为 C0。按实际驱动查参数，不统一套用 idle=poll。单路 CPU 也可能有多个 NUMA 节点，按实际拓扑核对线程与内存位置。</p>

## 参考资料

<ol><li><a href="https://docs.kernel.org/6.12/locking/locktypes.html">内核锁类型</a></li><li><a href="https://man7.org/linux/man-pages/man2/mlock.2.html">mlock</a></li><li><a href="https://man7.org/linux/man-pages/man7/sched.7.html">调度</a></li><li><a href="https://docs.kernel.org/6.12/admin-guide/kernel-parameters.html">内核参数</a></li><li><a href="https://man7.org/linux/man-pages/man2/clock_nanosleep.2.html">clock_nanosleep</a></li></ol>
