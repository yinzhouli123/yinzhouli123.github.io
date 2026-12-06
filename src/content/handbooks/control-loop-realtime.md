---
title: "控制循环、周期测量与实时性边界"
summary: "区分计划周期、measured_period、执行耗时与启动延迟，梳理 Overrun 根因与单调时钟选型。"
category: "控制与实时"
date: "2026-12-06"
order: 3
readingTime: 3
shortTitle: "控制循环与实时性"
spineColor: "#c15f3c"
---

厘清 `read → update → write` 控制循环中 `period` 与 `measured_period` 的测量边界、Overrun 的根因分类、时钟源选择（Steady Clock vs ROS Time），以及阻塞读写的连锁后果。

## 控制循环的三个阶段

每轮控制周期按固定顺序执行：

1. **`read(time, period)`**：从硬件插件或异步缓存读取最新关节位置、速度、力矩等状态写入 `StateInterface`。
2. **`update(time, period)`**：各活跃控制器读取 `StateInterface`、计算控制律并写入 `CommandInterface`。
3. **`write(time, period)`**：硬件插件将 `CommandInterface` 中的目标值下发至驱动器或现场总线。

## `period`、`measured_period` 与执行耗时

![周期与耗时从哪里量起](/figures/period-interval.svg)

| 指标 | 定义 | 反映什么问题 |
| :--- | :--- | :--- |
| **计划周期 `period`** | 配置的理想节拍（如 500 Hz 对应 2 ms） | 系统的时间预算上限 |
| **实际周期 `measured_period`** | 相邻两轮实际起点之差 `sₖ − sₖ₋₁` | 控制节拍真实稳定性与调度抖动 |
| **单轮执行耗时** | 本轮终点减本轮起点 `eₖ − sₖ` | `read + update + write` 的实际计算与阻塞开销 |
| **启动延迟** | 本轮实际起点减计划起点 `sₖ − pₖ` | 线程唤醒延迟、OS 抢占或上一轮超期拖累 |

> [!TIP]
> 仅在 `update()` 函数入口与出口打点，量到的只是**单轮执行耗时**，完全抓不到**启动延迟**。要定位周期抖动，必须同时记录 `sₖ − sₖ₋₁` 与分段耗时（`read` / `update` / `write`）。

## Overrun（超期）的常见根因

当一轮执行耗时超过预算周期（或上轮未结束即错过下轮计划起点），即发生 **Overrun**：

- **阻塞 `read()` / `write()`**：驱动在控制线程内同步等待总线回包或串口超时，是最常见的重度 Overrun 来源。
- **锁竞争**：控制线程等待低优先级采集线程持有的互斥锁。
- **高频路径做重操作**：在控制循环里打大量同步日志、动态分配内存（`malloc`/`new`）、或做复杂逆解/规划。
- **非实时抢占**：未正确配置实时优先级或被高负载后台进程抢占 CPU。

## ROS Time 与 Steady Clock 的区别

- **单调时钟（`std::chrono::steady_clock` / `CLOCK_MONOTONIC`）**：只增不减，不受 NTP 校时或系统时间回拨影响。**所有耗时测量、超时判断与周期调度必须使用单调时钟**。
- **ROS Time**：在仿真环境中可映射为 `/clock` 仿真时钟（支持加速、慢放或暂停），适合与仿真节点对齐时间戳，但不能替代真实线程调度计时。

> [!WARNING]
> 若用系统墙钟（`system_clock`）计算 `dt` 或数据年龄，一旦主机触发 NTP 时间跳变，`dt` 可能突然变成负数或数秒，直接导致 PID 积分/微分项爆炸。

## 诊断排查清单

1. 先核对 `measured_period` 的最大值与超期次数，而不是只看均值。
2. 分别打点 `read()`、`update()`、`write()` 三段耗时，先锁定卡在哪一段。
3. 若单段耗时很小但 `measured_period` 抖动大，问题在线程唤醒/OS 调度或上一轮尾部阻塞。
4. 确认退出路径上所有硬件 I/O 均有明确超时，避免 `join()` 阶段卡死。
