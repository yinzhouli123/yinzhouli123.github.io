---
title: "ROS2 Launch 功能速查"
summary: "覆盖 Python Launch 动作、参数传递、命名空间重映射、条件启动与事件钩子。"
category: "通信与调度"
date: "2026-12-04"
order: 3
readingTime: 6
shortTitle: "ROS2 Launch"
spineColor: "#2b7a6c"
---

<blockquote>
<p>下文是 Python launch 文件中的动作片段。把要执行的动作加入 generate_launch_description() 返回的 LaunchDescription，包名与可执行文件替换为已安装的名称。</p>
</blockquote>

## 1. 参数注入

```python
from launch_ros.actions import Node
from launch.substitutions import PathJoinSubstitution
from launch_ros.substitutions import FindPackageShare

# 方式一：YAML 文件
Node(
    package="my_pkg",
    executable="my_node",
    parameters=[PathJoinSubstitution([
        FindPackageShare("my_pkg"), "config", "params.yaml"
    ])],
)

# 方式二：字典
Node(
    package="my_pkg",
    executable="my_node",
    parameters=[{"serial_port": "/dev/ttyUSB0", "baud_rate": 115200}],
)

# 方式三：多个来源，后者覆盖前者
Node(
    package="my_pkg",
    executable="my_node",
    parameters=[
        PathJoinSubstitution([FindPackageShare("my_pkg"), "config", "default.yaml"]),
        {"override_key": "new_value"},      # 覆盖 YAML 中的同名参数
    ],
)
```

## 2. 话题重映射

设节点使用相对话题名 scan，并运行于 /front 命名空间。默认解析为 /front/scan；若将 scan 重映射到相对名 lidar，则应在 /front/lidar 上查找端点。若目标写成绝对名 /lidar，端点会出现在根命名空间。用 ros2 node info 核对运行节点实际注册的名称，再决定在哪个话题上观察数据。

```python
Node(
    package="my_pkg",
    executable="my_node",
    remappings=[
        ("/cmd_vel", "/diff_drive/cmd_vel"),      # 订阅的话题
        ("/odom", "/diff_drive/odom"),            # 发布的话题
    ],
)
```

<p>读这个配置时，先写出节点最终注册的完整话题名，再与对端逐字比较。这里的替换目标以斜杠开头，已经是绝对名；即使把节点移入 robot_A 命名空间，绝对目标仍指向同一话题。要让两个机器人各自拥有一套话题，相关端点应使用随命名空间解析的相对名，或者逐一配置绝对映射。</p>

## 3. 命名空间隔离

```python
Node(
    package="my_pkg",
    executable="my_node",
    namespace="robot_A",
    name="controller",
)
# 节点全名：/robot_A/controller
# 节点若使用相对名 cmd_vel，它会解析为 /robot_A/cmd_vel
```

## 4. 节点组合（ComposableNode）

<p>多个节点加载到同一进程，减少开销。把多个节点的逻辑跑在同一个操作系统进程里，共享同一个地址空间。</p>

```python
from launch_ros.actions import ComposableNodeContainer
from launch_ros.descriptions import ComposableNode

ComposableNodeContainer(
    name="perception_pipeline",
    namespace="",
    package="rclcpp_components",
    executable="component_container_mt",
    composable_node_descriptions=[
        ComposableNode(
            package="camera_driver",
            plugin="camera_driver::CameraNode",
            name="camera",
        ),
        ComposableNode(
            package="lidar_driver",
            plugin="lidar_driver::LidarNode",
            name="lidar",
        ),
    ],
)
```

<p>组件实现通常编译为共享库，经注册后由 component container 加载；类一般继承 rclcpp::Node，并提供接受 NodeOptions 的构造函数。</p>

## 5. 生命周期管理

```python
from launch_ros.actions import LifecycleNode

my_driver_node = LifecycleNode(
    package="my_driver",
    executable="my_driver_node",
    name="my_driver",
    namespace="",
)
# 仅创建生命周期节点；configure/activate 还需显式转换事件或生命周期管理器。
```

## 6. 条件启动

```python
from launch.actions import DeclareLaunchArgument
from launch.conditions import IfCondition, UnlessCondition
from launch.substitutions import LaunchConfiguration

use_rviz = DeclareLaunchArgument("use_rviz", default_value="false")

Node(
    package="rviz2",
    executable="rviz2",
    condition=IfCondition(LaunchConfiguration("use_rviz")),
)

Node(
    package="my_pkg",
    executable="headless_node",
    condition=UnlessCondition(LaunchConfiguration("use_rviz")),
)
```

```bash
ros2 launch my_pkg demo.launch.py use_rviz:=true
```

## 7. 事件响应

```python
from launch.actions import RegisterEventHandler, EmitEvent
from launch.event_handlers import OnProcessExit
from launch.events import Shutdown

# 关键节点退出 → 整个 launch 退出
RegisterEventHandler(
    OnProcessExit(
        target_action=driver_node,
        on_exit=[EmitEvent(event=Shutdown())],
    )
)
```

<p>固定等待 3 秒后启动。若依赖条件是驱动进入 active，应使用后面的生命周期事件。</p>

```python
from launch.actions import TimerAction

TimerAction(period=3.0, actions=[node_that_needs_other_nodes_ready])
```

## 8. 动态参数声明

```python
# 声明，提供默认值和描述
baud_rate_arg = DeclareLaunchArgument(
    "baud_rate",
    default_value="115200",
    description="Serial port baud rate",
)

# 在节点中使用
Node(
    package="my_pkg",
    executable="my_node",
    parameters=[{"baud_rate": LaunchConfiguration("baud_rate")}],
)
```

## 9. 嵌套 Launch

```python
from launch.actions import IncludeLaunchDescription
from launch.launch_description_sources import PythonLaunchDescriptionSource

IncludeLaunchDescription(
    PythonLaunchDescriptionSource([
        PathJoinSubstitution([FindPackageShare("sensor_pkg"), "launch", "camera.launch.py"])
    ]),
    launch_arguments={"resolution": "640x480", "fps": "30"}.items(),
)
```

## 10. 环境变量

```python
from launch.actions import SetEnvironmentVariable

SetEnvironmentVariable("RMW_IMPLEMENTATION", "rmw_cyclonedds_cpp")
SetEnvironmentVariable("CYCLONEDDS_URI", "file:///config/local.xml")
```

## 11. 生命周期事件响应

<p>等待 lifecycle 节点激活后才启动依赖节点：</p>

```python
from launch_ros.event_handlers import OnStateTransition

RegisterEventHandler(
    OnStateTransition(
        target_lifecycle_node=my_driver_node,
        goal_state="active",
        entities=[downstream_node],   # driver active 后才启动
    )
)
```

## 12. 给一组话题加前缀

若驱动创建的是相对名，放到命名空间后会统一解析。已有驱动若使用绝对话题名，则在启动该驱动的 Node 动作中逐条列出映射。下面给出两个目标端点，便于用 ros2 node info 核对。

```python
remappings = [
    ("/camera/image", "/head/camera/image"),
    ("/camera/info", "/head/camera/info"),
]
```

Jazzy 的 rcl 参数解析器对匹配侧的星号返回未实现错误。[Jazzy 实现 · 话题匹配规则](https://github.com/ros2/rcl/blob/jazzy/rcl/src/rcl/arguments.c#L1194-L1226)

## 13. 加载参数文件到 node namespace

```python
# YAML 内容:
# /robot_A/controller:
#   ros__parameters:
#     kp: 1.0
#     ki: 0.1

Node(
    package="my_pkg",
    executable="controller",
    name="controller",
    namespace="robot_A",   # 完整节点名与上面的 YAML 匹配
    parameters=[PathJoinSubstitution([FindPackageShare("my_pkg"), "config", "pid.yaml"])],
)
```

<p>本例用完整节点名选择参数，命名空间也参与匹配。可用 <code>ros2 param get /robot_A/controller kp</code> 核对节点实际使用的值。</p>

## 14. 日志级别

```python
Node(
    package="my_pkg",
    executable="my_node",
    arguments=["--ros-args", "--log-level", "debug"],
)
```

<p>也可针对特定 logger：</p>

```python
arguments=["--ros-args", "--log-level", "my_pkg:=debug"]
```

<hr/>

## 快速对照

<table>
<thead>
<tr>
<th>需求</th>
<th>手段</th>
</tr>
</thead>
<tbody>
<tr>
<td>同一节点多实例</td>
<td><code>namespace</code></td>
</tr>
<tr>
<td>改特定话题名</td>
<td><code>remappings</code></td>
</tr>
<tr>
<td>命令行开关控制启动</td>
<td><code>DeclareLaunchArgument</code> + <code>IfCondition</code></td>
</tr>
<tr>
<td>关键节点挂了全退</td>
<td><code>OnProcessExit</code> + <code>Shutdown</code></td>
</tr>
<tr>
<td>合并多节点到一个进程</td>
<td><code>ComposableNodeContainer</code></td>
</tr>
<tr>
<td>嵌入外部 launch 文件</td>
<td><code>IncludeLaunchDescription</code></td>
</tr>
<tr>
<td>按顺序启动（A 好了再启 B）</td>
<td><code>OnStateTransition</code></td>
</tr>
<tr>
<td>延迟 N 秒启动</td>
<td><code>TimerAction</code></td>
</tr>
<tr>
<td>全局环境变量</td>
<td><code>SetEnvironmentVariable</code></td>
</tr>
<tr>
<td>节点自带 driver 需要 lifecycle</td>
<td><code>LifecycleNode</code></td>
</tr>
<tr>
<td>调日志级别</td>
<td><code>--ros-args --log-level</code></td>
</tr>
</tbody>
</table>

## Python 节点的日志输出

Python 节点已启动，终端迟迟不见 `print()` 的输出时，分别检查输出去向和缓冲。下面把子进程输出送到屏幕，并让 Python 及时刷新标准流。

```python
monitor = Node(
    package="my_pkg",
    executable="monitor",
    output="screen",
    additional_env={"PYTHONUNBUFFERED": "1"},
)
```

## 参考资料

<ol><li><a href="https://github.com/ros2/ros2_documentation/blob/jazzy/source/Tutorials/Intermediate/Launch/Launch-Main.rst">ROS2 Jazzy · Launch tutorials</a>　参数、命名空间、事件处理与多节点启动</li></ol>
