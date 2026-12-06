---
title: "Controller 执行调度与控制数据流"
summary: "追踪 ControllerManager::update() 独立频率调度、同步/异步控制器差异、LoanedCommandInterface 与停用残留值。"
category: "控制与实时"
date: "2026-12-06"
order: 7
readingTime: 3
---

控制器只在每五拍中的一拍写入新目标，硬件却每拍都执行 write。其余四拍发出了什么？沿状态接口和命令接口各走一次，就能找到该查哪一份值。

## 从状态读取到命令写回的数据流

```mermaid
flowchart TB
    RM_R["ResourceManager::read()"] --> SI["StateInterface 内存槽"]
    SI --> CM_U["ControllerManager::update()"]
    CM_U --> C1["活跃 Controller A（按 update_rate 触发）"]
    CM_U --> C2["活跃 Controller B（按 update_rate 触发）"]
    C1 --> LCI["A 借用的命令接口"]
    C2 --> LCB["B 借用的另一命令接口"]
    LCB --> CM_W
    LCI --> CM_W["ControllerManager::write()"]
    CM_W --> HW["硬件插件 write() → 驱动器"]
```

## `ControllerManager::update()` 与 `update_rate`

设主循环为 1 kHz，高层同步控制器配置为 200 Hz。理想稳态下，管理器约每五拍触发它一次。控制器拿到的 period 从自己上一次更新算起，约为 5 ms；首拍初始化与异步执行另看触发结果。同拍运行的同步广播器也占用管理器预算。

中间四拍里，命令槽保留上次写入的值。硬件插件再次执行 `write()` 时可能读到同一数值；若由通信线程独立发送，要用发送序号和设备回报确认哪一拍真正上了总线。

## 同步 Controller 与异步 Controller

管理器对两类控制器都走 trigger_update。区别在于谁执行 update，以及触发返回时结果是否已经完成。

| 类型 | 执行线程 | 特点与适用场景 |
| :--- | :--- | :--- |
| **同步 Controller** | 直接在实时控制线程内执行 `update()` | 执行时间直接计入本拍预算；适合 PID、关节位置/力矩跟踪等轻量控制律 |
| **异步 Controller** | 同一触发入口将计算交给独立工作线程 | 适合计算耗时较长（如复杂优化、在线轨迹重规划）且不能阻塞主控制线程的控制器 |

> [!TIP]
> 异步 Controller 虽然把计算移出了实时控制线程，但命令交接同样需要考虑**结果迟到与过期**：如果上轮计算尚未完成，新的触发可能被跳过。记录本次触发、计算完成和命令提交的序号，才能区分跳过更新和发送旧值。

## `LoanedCommandInterface` 的归属语义

控制器并不直接持有硬件驱动指针，而是向 `ResourceManager` **借用（Loan）** 对应的 `LoanedCommandInterface` 与 `LoanedStateInterface`：

- `LoanedStateInterface`：只读访问当前硬件反馈值。
- `LoanedCommandInterface`：独占写入目标命令值，确保同一时刻不会有两个活跃控制器同时往同一个关节的同一个命令接口写冲突指令。

## `ControllerManager::write()` 阶段的易错边界

停用后，控制器停止正常更新。如果硬件组件仍处于可写状态，插件还会收到周期性写调用。先看控制器在 `on_deactivate()` 留下的值，再看插件会继续发送它、清零还是请求停车。

> 开头那四拍发出了什么，要追到硬件的实际写出记录。只数控制器更新次数，分不出旧目标被重发和插件主动保持。

[固定版本 · 更新条件与 trigger_update](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3442-L3550)
