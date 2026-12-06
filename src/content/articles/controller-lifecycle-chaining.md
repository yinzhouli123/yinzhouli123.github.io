---
title: "Controller 生命周期、切换与 Chaining"
summary: "覆盖 STRICT/BEST_EFFORT 切换、硬件命令模式预检，以及 Chainable / Chained Mode / Available / Claim 四概念辨析。"
category: "控制与实时"
date: "2026-12-06"
order: 8
readingTime: 3
---

把位置控制器切换成速度控制器，服务返回失败。旧控制器还在发命令吗？先确定失败落在检查请求、停用旧控制器还是激活新控制器，再读状态和接口归属。

## 生命周期与接口 Claim / Release

控制器在 `ControllerManager` 中按生命周期流转：

1. **配置**：控制器的 `command_interface_configuration()` 与 `state_interface_configuration()` 描述所需接口。配置完成时还没有取得命令接口的写权限。
2. **激活**：管理器向 ResourceManager 申领接口，再将借用句柄交给控制器并触发激活。所需命令接口已被占用时，这一步可能失败。
3. **停用**：管理器执行停用并释放接口。控制器在 on_deactivate 中所做的收尾，还要结合硬件下一次实际写出检查。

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
2. **`perform_command_mode_switch(start_interfaces, stop_interfaces)`**：预检全部通过后，插件在控制循环内执行模式切换。以驱动的实际模式反馈确认是否切到目标模式（例如从 CiA 402 的 CSP 切换到 CSV）。

驱动是否允许带载切换，要查模式约束与反馈。执行期报错时，先查旧控制器是否已经停用，再核对目标模式是否生效。

## Controller Chaining 与四概念辨析

当上游控制器（如轨迹/阻抗控制器）的输出作为下游控制器（如关节 PID 控制器）的参考输入时，下游控制器需继承 `ChainableControllerInterface`：

- **`update_reference_from_subscribers()`**：非链式模式（外部直接发 ROS2 Topic）时，从订阅器更新参考值。
- **`update_and_write_commands()`**：统一读取当前参考值并计算输出，写入下游 `CommandInterface`。

### Reference Interface 的生命周期流转

```mermaid
flowchart TB
    E["控制器导出参考接口（API 随版本变化）"] --> I["import_controller_reference_interfaces() 导入 RM"]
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

回到接口归属。看一条 A → B 的链。A 可从外部订阅，因此 A 自己的 chained mode 可以为 false；与此同时，A 可以申领 B 导出的参考接口，给 B 提供输入。

因此读切换失败的现场记录时，要把三个名字写在一起：停用的是哪个实例，要释放哪个接口，最后是谁持有它。
