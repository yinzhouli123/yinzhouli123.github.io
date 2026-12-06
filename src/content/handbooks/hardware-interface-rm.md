---
title: "Hardware Interface 与 ResourceManager"
summary: "梳理硬件插件生命周期、State/Command Interface 借用规则、rw_rate 节拍与读写错误处理。"
category: "控制与实时"
date: "2026-12-06"
order: 4
readingTime: 2
shortTitle: "Hardware Interface 与 RM"
spineColor: "#c15f3c"
---

梳理 `ros2_control` 中硬件插件的生命周期、`ResourceManager` 的资源托管模型、`StateInterface` / `CommandInterface` 的归属语义，以及 `rw_rate` 与读写错误处理。

## 核心角色分工

```mermaid
flowchart LR
    URDF["URDF / ros2_control 标签"] --> RM["ResourceManager"]
    RM --> HW1["System / Actuator / Sensor 插件"]
    HW1 --> SI["StateInterface（只读反馈）"]
    HW1 --> CI["CommandInterface（独占命令）"]
    SI --> C["Controllers（可多方共享读）"]
    CI --> C1["单个活跃 Controller（独占写）"]
```

- **Hardware Component / Plugin**：通过 `pluginlib` 加载的硬件适配层，分 `SystemInterface`（整机/机械臂）、`ActuatorInterface`（单执行器）与 `SensorInterface`（纯传感器）。
- **ResourceManager**：统一加载、初始化与管理全部硬件组件，对外暴露所有可用接口并维护生命周期与接口借用权。

## 硬件组件生命周期

每个硬件组件遵循标准生命周期状态机：

1. **`Unconfigured` → `Inactive`（`on_configure`）**：解析参数、打开设备句柄、检查通信连接，但不使能电机力矩。
2. **`Inactive` → `Active`（`on_activate`）**：上使能、初始化命令缓冲为当前安全状态（防止上电瞬间跳变）。
3. **`Active` 运行期**：周期性响应 `read()` 与 `write()`。
4. **`Active` → `Inactive`（`on_deactivate`）**：下使能或切入安全保持状态。
5. **异常分支（`on_error`）**：严重硬件故障时进入错误处理并释放控制权。

> [!TIP]
> 在 `on_activate()` 中务必把所有 `CommandInterface` 的初始值同步成当前 `StateInterface` 的实际关节位置（例如 `cmd_pos = hw_pos`），否则激活第一拍可能直接向电机发出 0 位阶跃指令造成猛冲。

## `StateInterface` 与 `CommandInterface`

| 维度 | `StateInterface` | `CommandInterface` |
| :--- | :--- | :--- |
| **数据流向** | 硬件 `read()` 写入 → 控制器读取 | 控制器 `update()` 写入 → 硬件 `write()` 下发 |
| **借用规则** | 允许多个控制器同时只读共享 | **严格独占（Exclusive Claim）**，同一时刻只能被一个活跃控制器持有 |
| **典型示例** | `joint1/position`、`joint1/velocity`、`joint1/effort` | `joint1/position`、`joint1/velocity` |

## 硬件读写频率 `rw_rate`

不同硬件组件可以配置低于主控制循环的读写频率 `rw_rate`（例如主循环 1 kHz，某个慢速传感器 100 Hz）。`ResourceManager` 按各自节拍触发对应硬件的 `read()` / `write()`，避免慢设备拖累高速主回路。

## `read()` / `write()` 返回值与错误处理

硬件插件的 `read()` 和 `write()` 返回 `hardware_interface::return_type`：

- **`OK`**：本轮正常完成。
- **`ERROR`**：硬件发生故障（如驱动器报错、通信彻底断连）。`ResourceManager` 会记录错误并触发对应硬件组件的停用（`DEACTIVATE`）或错误恢复流程，避免控制器继续向故障硬件下发盲目命令。

> [!WARNING]
> 不要把“偶发一帧未就绪”和“硬件彻底故障”混用同一个返回值：偶发跳过应配合数据年龄检查处理；真正的总线掉线或伺服 Fault 必须明确返回 `ERROR`，让上层及时感知并停机。
