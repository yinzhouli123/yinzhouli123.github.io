---
title: "Controller 生命周期、切换与 Chaining"
summary: "覆盖 STRICT/BEST_EFFORT 切换、硬件命令模式预检，以及 Chainable / Chained Mode / Available / Claim 四概念辨析。"
category: "控制与实时"
date: "2026-12-06"
order: 8
readingTime: 3
---

理清控制器的激活/停用与接口借用释放机制、`STRICT` 与 `BEST_EFFORT` 切换策略、硬件命令模式切换，以及 `ChainableControllerInterface` 中四个最容易混淆的状态概念。

## 生命周期与接口 Claim / Release

控制器在 `ControllerManager` 中按生命周期流转：

1. **`configure()`**：声明所需接口，尚未占用硬件写权限。
2. **`activate()`**：向 `ResourceManager` 申请 **Claim** 所需的 `CommandInterface`（独占）与 `StateInterface`（共享）；若任一 `CommandInterface` 已被其他活跃控制器占用，则激活失败。
3. **`deactivate()`**：停止参与 `update()` 并 **Release** 已借用的 `CommandInterface`，把写权限归还给 `ResourceManager`。

## 控制器切换：`STRICT` vs `BEST_EFFORT`

对照[固定版本的激活与失败清理](https://github.com/ros-controls/ros2_control/blob/34554753d75fcb7e500da541be7ce2d5f4693234/controller_manager/src/controller_manager.cpp#L2703-L2908)，调用 `switch_controllers` 时，先区分请求检查失败与执行阶段失败，再看所选参数：

| 参数 / 选项 | 语义说明 |
| :--- | :--- |
| **`STRICT`** | 请求含无效项可在预检时被拒绝。若已执行到激活阶段才失败，要核对已停用和本次已激活的控制器；返回失败不能推定旧控制器已恢复 |
| **`BEST_EFFORT`** | 尽力切换：跳过不满足条件或失败的个体，继续完成其余合法控制器的停用与激活 |
| **`activate_asap`** | 待停用控制器完成释放后，尽快在下一可行周期激活目标控制器 |
| **`timeout`** | 显式设置等待时限。本文固定提交把 0 换成默认 1 秒；要按部署版本核对这一特殊值 |

## 硬件命令模式切换（Command Mode Switch）

当旧控制器使用 `position` 接口、新控制器需要切到 `velocity` 或 `effort` 接口时，`ResourceManager` 会依次调用硬件插件的两个钩子：

1. **`prepare_command_mode_switch(start_interfaces, stop_interfaces)`**：**只做合法性预检**（检查驱动器是否支持目标模式组合），不真正改写硬件模式。若预检失败，整次切换在真正动手前即安全中止。
2. **`perform_command_mode_switch(start_interfaces, stop_interfaces)`**：预检全部通过后，在控制循环安全点真正切换底层伺服的工作模式（如 CiA 402 的 CSP → CSV）。

## Controller Chaining 与四概念辨析

当上游控制器（如轨迹/阻抗控制器）的输出作为下游控制器（如关节 PID 控制器）的参考输入时，下游控制器需继承 `ChainableControllerInterface`：

- **`update_reference_from_subscribers()`**：非链式模式（外部直接发 ROS2 Topic）时，从订阅器更新参考值。
- **`update_and_write_commands()`**：统一读取当前参考值并计算输出，写入下游 `CommandInterface`。

### Reference Interface 的生命周期流转

```mermaid
flowchart LR
    E["on_export_reference_interfaces_list() 导出"] --> I["import_controller_reference_interfaces() 导入 RM"]
    I --> U["初始设为 Unavailable"]
    U --> A["管理器在激活流程中开放接口"]
    A --> C["管理器为上游申领接口"]
```

### 四个极易混淆的概念（必须严格区分）

| 概念 | 归属对象 | 含义 |
| :--- | :--- | :--- |
| **Chainable** | 控制器类（类型能力） | 该控制器是否继承了 `ChainableControllerInterface`，具备被串联的能力 |
| **Chained Mode** | 控制器实例（输入源状态） | 该实例当前是“接收上游引用输入（`true`）”还是“接收外部 Topic 订阅（`false`）” |
| **Available** | `ResourceManager` 中的接口状态 | 该 Reference Interface 当前是否开放给其他控制器申领 |
| **Claim** | 上游控制器的独占所有权 | 某个上游控制器是否已经成功独占并绑定了该 Reference Interface |

> [!TIP]
> 在 `ControllerManager::configure_controller()` 中，对上游控制器调用 `set_chained_mode(false)` 只是把上游控制器自身设成“从外部接收指令的普通输入模式”，**与下游 Reference Interface 的 `Available` 状态相互独立**。一个 `Chained Mode = false` 的上游控制器，完全可以正常 Claim 并写入下游 `Chained Mode = true` 控制器的 `Available` Reference Interface。
