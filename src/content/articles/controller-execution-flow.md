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

- **每个控制器可有独立 `update_rate`**：例如主控制循环跑在 1 kHz，某个高层控制器配置为 200 Hz，则 `ControllerManager::update()` 在理想等间隔下约每 5 拍触发一次该控制器的 `update()`。
- **跳过拍次的命令值**：当某控制器在当前拍未被触发 `update()` 时，它所借用的 `CommandInterface` 槽位里保留的是**上一次写入的命令值**，硬件插件下次真正执行 `write()` 时可能读到同一数值。若通信线程独立发送，再看发送序号和设备回报；单看接口内存无法确认上总线的时刻。

在固定源码的正常稳态路径中，低频同步控制器拿到的实际 period 从它自己上次更新时刻算起，本例约 5 ms。首拍初始化与异步执行另看触发结果。同一拍中同步运行的广播器也占用管理器预算。

## 同步 Controller 与异步 Controller

管理器对两类控制器都走 trigger_update。区别在于谁执行 update，以及触发返回时结果是否已经完成。

| 类型 | 执行线程 | 特点与适用场景 |
| :--- | :--- | :--- |
| **同步 Controller** | 直接在实时控制线程内执行 `update()` | 执行时间直接计入本拍预算；适合 PID、关节位置/力矩跟踪等轻量控制律 |
| **异步 Controller** | 通过 `trigger_update()` 唤醒独立工作线程计算 | 适合计算耗时较长（如复杂优化、在线轨迹重规划）且不能阻塞主控制线程的控制器 |

> [!TIP]
> 异步 Controller 虽然把计算移出了实时控制线程，但命令交接同样需要考虑**结果迟到与过期**：如果上轮计算尚未完成，新的触发可能被跳过。记录本次触发、计算完成和命令提交的序号，才能区分跳过更新和发送旧值。

## `LoanedCommandInterface` 的归属语义

控制器并不直接持有硬件驱动指针，而是向 `ResourceManager` **借用（Loan）** 对应的 `LoanedCommandInterface` 与 `LoanedStateInterface`：

- `LoanedStateInterface`：只读访问当前硬件反馈值。
- `LoanedCommandInterface`：独占写入目标命令值，确保同一时刻不会有两个活跃控制器同时往同一个关节的同一个命令接口写冲突指令。

## `ControllerManager::write()` 阶段的易错边界

1. **Controller 停用 ≠ Hardware 停止 `write()`**：当某个 Controller 停用后，它不再执行正常 `update()`，但只要对应的 Hardware Component 仍处于 `Active` 状态，主循环的 `ControllerManager::write()` 依然会周期性调用硬件插件的 `write()`。
2. **停用瞬间先查 on_deactivate()**：控制器可能写入保持值或 NaN。再看命令接口里残留的最后一次缓冲值，以及硬件插件在无新命令时的发送策略（保持原值、清零、或发送停止帧）。

> [!WARNING]
> 排查“控制器已经停用但机械臂还在微动或保持旧速度”时，不要只看 Controller 的 `update()` 是否停了，必须同时检查 `CommandInterface` 的残留值与硬件插件 `write()` 的下发逻辑。

[固定版本 · 更新条件与 trigger_update](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3442-L3550)
