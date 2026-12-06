---
title: "ros2_control 架构与实时启动配置"
summary: "拆解管理路径与实时控制线程双路径、SCHED_FIFO / CPU Affinity / mlockall 边界及 Linux 现场排查命令。"
category: "控制与实时"
date: "2026-12-06"
order: 3
readingTime: 4
---

服务已经返回，能据此判断控制线程也准时跑了一拍吗？先区分接请求的 Executor 线程和按节拍读、算、写的控制线程，再去 Linux 上找各自的 TID。

## 双执行路径架构

`ros2_control` 故意把**非实时管理逻辑**和**周期性实时控制循环**拆成两条执行路径。它们仍会竞争 CPU，也需要在切换控制器时交接状态：

```mermaid
flowchart TB
    Node["ros2_control_node.cpp"] --> Exec["ROS2 Executor 线程（管理路径）"]
    Node --> RT["Control Thread（实时控制路径）"]
    Exec --> M1["Services / Parameters / 控制器加载与切换 / Diagnostics"]
    RT --> L1["read() → update() → write() 固定周期循环"]
    M1 -. "提交切换请求，在控制循环中处理" .-> L1
```

- **ROS2 管理路径（Executor）**：响应服务请求（如切换控制器、列举硬件接口）、动态参数回调与状态诊断发布，不要求硬实时。
- **实时控制路径（Control Thread）**：使用独立循环线程，按配置频率尝试执行 `read() → update() → write()`。

## `ControllerManager` 核心子系统

`controller_manager/src/ros2_control_node.cpp` 初始化 ROS2 上下文并构造 `ControllerManager` 后，内部协调 5 个核心模块：

1. **ResourceManager**：加载并管理所有 `HardwareComponent` 插件，持有全量 `StateInterface` 与 `CommandInterface`。
2. **Controller Loader**：通过 `pluginlib` 动态加载控制器插件。
3. **Lifecycle 管理**：驱动控制器的 `configure / activate / deactivate / cleanup` 状态机。
4. **Switching 调度**：在安全边界执行控制器切换与硬件命令模式切换。
5. **控制器更新调度**：周期主循环位于 `ros2_control_node.cpp` 创建的控制线程里。它调用管理器的 `update()` 写命令接口，再调用 `write()` 把命令交给资源层。

## 三项 Linux 实时配置的真实边界

`ros2_control_node` 启动时通常会配置三项实时策略，**三者互相正交、不能互相替代**：

| 配置项 | 系统调用 / 手段 | 解决什么问题 | 常见误解（不能保证什么） |
| :--- | :--- | :--- | :--- |
| **实时调度优先级** | `SCHED_FIFO`（`pthread_setschedparam`） | 提高控制线程的 CPU 调度优先级，减少被普通后台进程抢占 | **不等于独占 CPU 核**，仍会被更高优先级内核线程抢占，也无法解决阻塞 I/O 或锁等待 |
| **CPU 亲和性** | `CPU Affinity`（`sched_setaffinity`） | 把线程绑定到指定 CPU 核心集合，减少跨核迁移与 Cache 失效 | **不等于别的进程不能用这颗核**；还要核对其他线程和 IRQ 的放置 |
| **内存锁定** | `mlockall(MCL_CURRENT \| MCL_FUTURE)` | 禁止进程内存被换出到 Swap，降低换页带来的延迟；首次触页仍需另行处理 | **不能消除计算本身超时**，也不会让阻塞驱动变快 |

> [!WARNING]
> 先核对进程生效的 rtprio、memlock 限额与内核实时调度时间配额。对热路径预分配堆内存、预触碰栈，再检查锁页调用的返回值。三项实时配置全部开启，只能**提高调度可预测性**，绝不等于自动达成“硬实时”。如果 `read()`、`update()` 或 `write()` 本身耗时就超过控制周期（例如 500 Hz 对应 2 ms 周期，但驱动读耗时 30 ms），开启 `SCHED_FIFO` 和 `mlockall` 依然会稳定超时（Overrun）。

## 控制线程退出与清理

进程收到 `SIGINT` 退出时，主线程必须等待控制线程通过 `join()` 干净退出。如果底层硬件插件的 `read()` 或 `write()` 是**无限阻塞调用**（例如死等串口/CAN 帧且无超时参数），控制线程会卡在系统调用里无法响应退出标志，导致节点 `Ctrl+C` 卡死直至被强杀。

## 现场 Linux 排查命令速查

```bash
# 先填入目标进程号，在列表中认出控制线程，再用它的 TID 查调度策略
read -r -p "进程 PID: " pid
ps -T -p "$pid" -o tid,comm,cls,rtprio,psr
read -r -p "控制线程 TID: " tid
chrt -p "$tid"

# 查看线程当前绑定的 CPU 亲和性掩码
taskset -pc "$tid"

# 按线程维度实时观察 CPU 占用与线程名
top -b -H -n 1 -p "$pid"

# 观察系统上下文切换与 Swap 换页活动
vmstat 1 5

# 查看进程内存锁定情况（VmLck 字段应非零）
grep -E "VmLck|VmRSS" "/proc/$pid/status"
grep ctxt_switches "/proc/$pid/task/$tid/status"
```

> [!TIP]
> 排查 500 Hz 周期偶发抖动时，先用 `chrt -p` 和 `taskset -pc` 核对线程配置是否真的生效，再看 `/proc/<PID>/status` 里的进程锁页量；控制线程的切换计数在 `/proc/<PID>/task/<TID>/status`，不要凭配置文件盲信实时参数已生效。

[固定版本入口 · 线程启动、优先级设置与退出](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/ros2_control_node.cpp)
