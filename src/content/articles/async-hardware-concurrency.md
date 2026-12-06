---
title: "Async Hardware 与并发数据交接"
summary: "对照 Jazzy 的 synchronized 与 detached 配置，厘清 Data Race、快照一致性与数据新鲜度三层边界。"
category: "控制与实时"
date: "2026-12-06"
order: 6
readingTime: 3
---

针对慢速或易阻塞的硬件设备，拆解 `ros2_control` 的异步硬件调度模式、`AsyncFunctionHandler` 线程交接机制，以及 Data Race、一致性（Snapshot）与新鲜度（Freshness）三层边界。

## 为什么需要 Async Hardware

在高频控制循环（如 500 Hz / 1 kHz）中，若某个硬件（串口灵巧手、相机、慢速传感器）单次读写耗时 10–30 ms，直接放在主控制线程的同步 `read()` / `write()` 里会导致整机周期崩溃。

![在同相位的教学示例中，通信每毫秒运行一次，控制每两毫秒读取最新合格快照。](/figures/two-rates.svg)

## 谁触发异步硬件读写

按 Jazzy 的硬件组件文档，设定 `is_async="true"` 后，`scheduling_policy` 有两种取值。默认的 `synchronized` 由 ControllerManager 触发工作线程；`detached` 由组件独立安排读写节拍。判断慢在哪里时，同时记下主循环触发次数和工作线程实际完成的次数。两者相差一拍，就要回到采样时间检查交给控制器的是哪一帧。

[Jazzy 硬件组件配置与版本说明](https://control.ros.org/jazzy/doc/ros2_control/hardware_interface/doc/asynchronous_components.html)

## 并发数据交接的三层独立判据

异步硬件把读写拆到两条线程后，数据交接必须同时过三道关——**任意一道成立都不代表另外两道成立**：

1. **无数据竞争（No Data Race）**：内存访问受同步原语（`std::mutex` / `std::shared_mutex` / `std::atomic` / `RealtimeBuffer`）保护，不出现未定义行为或字节撕裂。
2. **批次一致性（Snapshot Consistency）**：同一组相关字段（例如 6 个关节的 `position`、`velocity` 与 `timestamp`）来自**同一次采样快照**，不会出现前 3 个关节是新帧、后 3 个关节是旧帧的混合态。
3. **数据新鲜度（Data Freshness / Staleness）**：快照的物理采样时刻距当前控制时刻未超过允许上限（`now - sample_ts <= max_age`）。

> [!TIP]
> 把 `position` 和 `velocity` 各自声明成 `std::atomic<double>` 只能消除**单字段 Data Race**，无法保证**批次一致性**；用 `std::mutex` 做整包拷贝能保证**批次一致性**，但若采集线程已经卡死 200 ms，锁内拷贝到的仍是**过期旧数据（不新鲜）**。

## 常见并发交接原语对比

| 手段 | 优点 | 实时控制下的注意边界 |
| :--- | :--- | :--- |
| **`std::mutex` + 快照拷贝** | 实现直观、保证整包一致 | 需把 I/O 移出临界区，实时侧配合 `try_lock` 避免阻塞 |
| **`std::shared_mutex`** | 支持多读单写并发 | 写线程仍需独占，需防写饥饿与锁竞争抖动 |
| **`std::atomic`（标志位）** | 单字段原子访问；是否无锁取决于类型和平台 | 仅适合单字/状态标志或配合 release/acquire 发布，不直接解决多字段一致快照 |
| **`realtime_tools::RealtimeBuffer`** | 面向实时控制设计的双缓冲交接，实时读侧尝试取锁 | 适合非实时线程写入、实时控制线程取锁失败时沿用上一份可读快照 |

> [!WARNING]
> **待实测验证项**：在具体机器人平台上引入 `RealtimeBuffer` 或 `AsyncFunctionHandler` 后，应实际压测 Worker 阻塞 20 ms 时控制线程的 `measured_period` 最大值与过期保护触发时机。
