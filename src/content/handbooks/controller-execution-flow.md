---
title: "Controller 执行调度与控制数据流"
summary: "追踪 ControllerManager::update() 独立频率调度、同步/异步控制器差异、LoanedCommandInterface 与停用残留值。"
category: "控制与实时"
date: "2026-12-06"
order: 6
readingTime: 2
shortTitle: "Controller 执行与数据流"
spineColor: "#c15f3c"
---

追踪 `ControllerManager::update()` 内部各控制器的调度节拍、同步与异步控制器差异、`LoanedCommandInterface` 写入语义，以及命令最终如何落到 `ControllerManager::write()`。

## 从状态读取到命令写回的数据流

```mermaid
flowchart LR
    RM_R["ResourceManager::read()"] --> SI["StateInterface 内存槽"]
    SI --> CM_U["ControllerManager::update()"]
    CM_U --> C1["活跃 Controller A（按 update_rate 触发）"]
    CM_U --> C2["活跃 Controller B（按 update_rate 触发）"]
    C1 --> LCI["LoanedCommandInterface"]
    C2 --> LCI
    LCI --> CM_W["ControllerManager::write()"]
    CM_W --> HW["硬件插件 write() → 驱动器"]
```

## `ControllerManager::update()` 与 `update_rate`

- **每个控制器可有独立 `update_rate`**：例如主控制循环跑在 1 kHz，某个高层控制器配置为 200 Hz，则 `ControllerManager::update()` 每 5 拍才触发一次该控制器的 `update()`。
- **跳过拍次的命令值**：当某控制器在当前拍未被触发 `update()` 时，它所借用的 `CommandInterface` 槽位里保留的是**上一次写入的命令值**，底层硬件插件在每轮 `write()` 时仍会读到该缓冲值。

## 同步 Controller 与异步 Controller

| 类型 | 执行线程 | 特点与适用场景 |
| :--- | :--- | :--- |
| **同步 Controller** | 直接在实时控制线程内执行 `update()` | 延迟最低、确定性最高；适合 PID、关节位置/力矩跟踪等轻量控制律 |
| **异步 Controller** | 通过 `trigger_update()` 唤醒独立工作线程计算 | 适合计算耗时较长（如复杂优化、在线轨迹重规划）且不能阻塞主控制线程的控制器 |

> [!TIP]
> 异步 Controller 虽然把计算移出了实时控制线程，但命令交接同样需要考虑**结果迟到与过期**：如果上轮计算耗时过长，主线程读取的是上一份已提交的缓冲输出。

## `LoanedCommandInterface` 的归属语义

控制器并不直接持有硬件驱动指针，而是向 `ResourceManager` **借用（Loan）** 对应的 `LoanedCommandInterface` 与 `LoanedStateInterface`：

- `LoanedStateInterface`：只读访问当前硬件反馈值。
- `LoanedCommandInterface`：独占写入目标命令值，确保同一时刻不会有两个活跃控制器同时往同一个关节的同一个命令接口写冲突指令。

## `ControllerManager::write()` 阶段的易错边界

1. **Controller 停用 ≠ Hardware 停止 `write()`**：当某个 Controller 停用后，它不再执行正常 `update()`，但只要对应的 Hardware Component 仍处于 `Active` 状态，主循环的 `ControllerManager::write()` 依然会周期性调用硬件插件的 `write()`。
2. **停用瞬间的输出取决于两件事**：命令接口里残留的最后一次缓冲值，以及硬件插件在无新命令时的发送策略（保持原值、清零、或发送停止帧）。

> [!WARNING]
> 排查“控制器已经停用但机械臂还在微动或保持旧速度”时，不要只看 Controller 的 `update()` 是否停了，必须同时检查 `CommandInterface` 的残留值与硬件插件 `write()` 的下发逻辑。
