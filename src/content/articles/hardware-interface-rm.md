---
title: "Hardware Interface 与 ResourceManager"
summary: "梳理硬件插件生命周期、State/Command Interface 借用规则、rw_rate 节拍与读写错误处理。"
category: "控制与实时"
date: "2026-12-06"
order: 5
readingTime: 3
---

看到 `joint1/position` 时，先看它列在状态接口还是命令接口。前者回答关节在哪里，后者存控制器希望它去哪里。同一个名字，读写方向和借用规则都不同。

## 核心角色分工

```mermaid
flowchart LR
    URDF["URDF / ros2_control 标签"] --> RM["ResourceManager"]
    RM --> HW1["System / Actuator / Sensor 插件"]
    HW1 --> SI["StateInterface（只读反馈）"]
    CI["CommandInterface（独占命令）"] --> HW1
    SI --> C["Controllers（可多方共享读）"]
    C1["单个活跃 Controller（独占写）"] --> CI
```

- **Hardware Component / Plugin**：通过 `pluginlib` 加载的硬件适配层，分 `SystemInterface`（整机/机械臂）、`ActuatorInterface`（单执行器）与 `SensorInterface`（纯传感器）。
- **ResourceManager**：统一加载、初始化与管理全部硬件组件，对外暴露所有可用接口并维护生命周期与接口借用权。

## 硬件组件生命周期

下面以可使能的伺服轴说明各回调通常承担的工作。设备实际使能、保持或抱闸，需要插件实现并读取驱动反馈确认。

插件加载后的 `on_init` 先接收硬件信息并准备固定资源。随后才进入可配置、可激活的生命周期。

1. **`Unconfigured` → `Inactive`（`on_configure`）**：解析参数、打开设备句柄、检查通信连接，但不使能电机力矩。
2. **`Inactive` → `Active`（`on_activate`）**：上使能、初始化命令缓冲为当前安全状态（防止上电瞬间跳变）。
3. **`Active` 运行期**：周期性响应 `read()` 与 `write()`。
4. **`Active` → `Inactive`（`on_deactivate`）**：下使能或切入安全保持状态。
5. **异常分支（`on_error`）**：错误处理返回 SUCCESS 时回到 Unconfigured；返回 FAILURE 或 ERROR 时进入 Finalized。正常清理可经 on_cleanup 回到 Unconfigured。Jazzy 中处于 Inactive 时仍可能进入 write，插件要按自身状态限制物理输出。

> [!TIP]
> 位置模式激活时，先确认同一关节的位置反馈有效且新鲜，再用它初始化位置目标，避免第一拍跳到零位。速度或力矩接口使用不同单位，初值要按相应模式和设备的保持策略确定。

## `StateInterface` 与 `CommandInterface`

| 维度 | `StateInterface` | `CommandInterface` |
| :--- | :--- | :--- |
| **数据流向** | 硬件 `read()` 写入 → 控制器读取 | 控制器 `update()` 写入 → 硬件 `write()` 下发 |
| **借用规则** | 允许多个控制器同时只读共享 | **严格独占（Exclusive Claim）**，同一时刻只能被一个活跃控制器持有 |
| **典型示例** | `joint1/position`、`joint1/velocity`、`joint1/effort` | `joint1/position`、`joint1/velocity`、`joint1/effort` |

旋转关节常用 rad、rad/s 和 N·m 表达位置、速度与力矩。若驱动回传电流，须按电机和传动模型换算，才能用作关节力矩。

## 硬件读写频率 `rw_rate`

按下文所列 Jazzy 配置，不同硬件组件可以配置低于主控制循环的读写频率 `rw_rate`（例如主循环 1 kHz，某个慢速传感器 100 Hz）。`ResourceManager` 按各自节拍触发对应硬件的 `read()` / `write()`，减少调用次数。若同步读一次就阻塞 10 ms，这一拍仍会拖慢 1 kHz 主循环。要区分“本拍没调 read”和“read 返回了旧值”，分别记录插件调用序号与反馈采样序号。

## `read()` / `write()` 返回值与错误处理

硬件插件的 `read()` 和 `write()` 返回 `hardware_interface::return_type`：

- **`OK`**：本轮正常完成。
- **`ERROR`**：硬件发生故障（如驱动器报错、通信彻底断连）。框架进入硬件错误处理路径；排查时核对组件与关联控制器的实际状态。
- **`DEACTIVATE`**：组件请求停用，与 `ERROR` 分开处理。关联控制器的处置还取决于部署版本和管理器配置。

> [!WARNING]
> 不要把“偶发一帧未就绪”和“硬件彻底故障”混用同一个返回值：偶发跳过应配合数据年龄检查处理；真正的总线掉线或伺服 Fault 必须明确返回 `ERROR`，让上层及时感知并停机。

[Jazzy · 硬件读写频率配置](https://control.ros.org/jazzy/doc/ros2_control/hardware_interface/doc/different_update_rates_userdoc.html)
