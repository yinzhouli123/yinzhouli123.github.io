---
title: "Fallback Controller 与故障传播诊断"
summary: "区分 Chain 故障传播与资源冲突两类停用原因，提供 Fallback 激活失败后的五层安全核查清单。"
category: "控制与实时"
date: "2026-12-06"
order: 9
readingTime: 3
---

主控制器报错后，另一个控制器也停了。它可能和故障控制器在同一条链上，也可能占用了备用控制器要接管的接口。先分清它为什么停，再确认由谁接管。

## Fallback Controller 的触发链路

当活跃控制器的 `update()` 返回 `controller_interface::return_type::ERROR` 时，若配置了备用控制器，管理器尝试按以下路径切换。接管取决于接口是否可用和激活是否成功：

```mermaid
flowchart TB
    Err["某活跃 Controller 的 update() 返回 ERROR"] --> Deact["停用故障控制器（及受影响的控制器）"]
    Deact --> Rel["释放其占用的 CommandInterface"]
    Rel --> ActFB["激活预设的 Fallback Controller（如安全保持/阻尼停机）"]
    ActFB -->|激活成功| Safe["备用控制器已激活；核对实际输出与驱动反馈"]
    ActFB -->|激活失败| Danger["高危态：需立即核查硬件与物理安全"]
```

## Chain + Fallback：两类必须区分的停用原因

当故障发生在一条串联控制器链（Controller Chain）中时，`ControllerManager` 停用其他控制器存在**两种截然不同的原因**：

| 停用原因 | 触发机制 | 典型例子 |
| :--- | :--- | :--- |
| **A. 链式故障传播（Chain Fault Propagation）** | 属于同一条故障链（`loaded_controller.controllers_chain_group`）的关联控制器，被统一加入 `rt_buffer_.deactivate_controllers_list` | 上游 `TrajectoryController` 即使**并不直接持有** Fallback 所需的底层硬件 `CommandInterface`，也会因为下游链断裂/上游参考失效而被停用，防止下游继续消费过期参考值 |
| **B. 资源冲突（Resource Conflict）** | 通过 `get_active_controllers_using_command_interfaces_of_controller(...)` 查出占用了 Fallback 所需命令接口的无关控制器 | 与故障链无关的 `HandMonitorController` 若占用了 Fallback 要接管的接口，会因资源冲突被强制停用并让出接口 |

> [!TIP]
> 读切换日志时，不要看到某个控制器被停用就一律归结为“接口冲突”——先核对它是不是落在 `controllers_chain_group` 故障链里，再查它有没有持有 Fallback 需要的 `CommandInterface`。

## Fallback 激活失败的典型排障案例

下面是一条构造的日志，用来说明检查顺序。设日志出现`HandSafeController on_activate ERROR: CAN-FD driver initialization failed`。

> [!WARNING]
> **Fallback 激活失败 ≠ 系统已进入安全状态**。此时原控制器已停用、Fallback 又未接管成功，机械臂/灵巧手可能处于无主控制、残留旧命令或硬件异常的高危态，必须立刻按下面五层逐一核查。

## 故障后五层安全核查清单

发生控制器 `ERROR` 或 Fallback 切换异常后，先按现场安全方案处置运动风险。现场稳定后，按下面五层回查故障传播。

1. **Controller Lifecycle**：故障控制器、同链控制器与 Fallback 控制器当前分别处于 `ACTIVE`、`INACTIVE` 还是 `FINALIZED`？
2. **Command Interface 归属**：每个关键关节的 `CommandInterface` 当前被谁 Claim？有没有残留非零速度/力矩缓冲值？
3. **Hardware Lifecycle 与工作模式**：底层 `HardwareComponent` 是仍处于 `ACTIVE` 还是已转入 `INACTIVE` 或其他状态？伺服模式是否停留在预期状态？
4. **底层通信健康（CAN-FD / EtherCAT）**：CAN 接口是否进入 bus-off？若走 EtherCAT，检查从站链路状态、工作计数器 WKC 和有效反馈是否还在更新？
5. **电机物理安全**：按现场安全方案分别确认实际运动、抱闸反馈和驱动安全状态。STO 切断产生转矩的能力，垂直轴仍需防坠；Quick Stop 的减速及后续状态取决于驱动配置。

[固定版本 · 同链控制器与接口冲突的处理](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L3560-L3648)
