---
title: "ROS 2 Launch：参数怎样到达节点"
summary: "启动后找不到话题，或参数没有生效？从命名空间推导端点全名，用节点信息和参数读回值检查 Launch 配置。"
category: "通信与调度"
date: "2026-12-04"
order: 6
readingTime: 7
search: {"sections": [{"heading": "话题重映射与命名空间", "aliases": ["/scan", "激光话题改名", "重映射后找不到话题"]}]}
lookup: {"task": "激光话题重映射后去了哪里？", "section": "话题重映射与命名空间", "checks": [{"key": "scan → lidar", "reading": "节点在 /front 下时，相对目标解析为 /front/lidar。目标写成 /lidar 时则落在根命名空间。"}, {"key": "ros2 node info <节点全名>", "reading": "用运行节点的全名查询其实际端点，再到解析后的话题观察数据。"}]}
---

<span id="1-参数注入"></span>

## 参数从哪里来

驱动节点的波特率同时出现在 YAML 和启动参数里，运行时会读到哪个值？下面的 Python launch 文件先加载 YAML，再传入串口名和波特率。运行前替换包名、程序和 YAML 路径，确认节点声明了相应参数；新增动作应放进返回的 LaunchDescription。

```python
from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument
from launch.substitutions import LaunchConfiguration, PathJoinSubstitution
from launch_ros.actions import Node
from launch_ros.parameter_descriptions import ParameterValue
from launch_ros.substitutions import FindPackageShare

def generate_launch_description():
    baud = DeclareLaunchArgument("baud_rate", default_value="115200")
    defaults = PathJoinSubstitution([FindPackageShare("my_pkg"), "config", "default.yaml"])
    driver = Node(
        package="my_pkg",
        executable="my_node",
        name="driver",
        parameters=[
            defaults,  # 先读取与 /driver 匹配的 YAML 参数
            {"serial_port": "/dev/ttyUSB0",
             "baud_rate": ParameterValue(LaunchConfiguration("baud_rate"), value_type=int)},
        ],
    )
    return LaunchDescription([baud, driver])  # 先声明启动参数，再求节点参数的值
```

<span id="8-动态参数声明"></span>

若将这份文件安装为 `my_pkg/launch/driver.launch.py`，下面两条命令分别在启动终端和观察终端运行。

```bash
ros2 launch my_pkg driver.launch.py baud_rate:=57600  # 覆盖本例的默认波特率
```

```bash
ros2 param get /driver baud_rate  # 节点应报告整数 57600；再查设备端的串口配置
```

<span id="13-加载参数文件到-node-namespace"></span>

从文件给带命名空间的节点传参时，YAML 选择器要匹配完整节点名。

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

<p>启动后运行 <code>ros2 param get /robot_A/controller kp</code>。按上例应读到 1.0；若读到节点默认值，先用 <code>ros2 node list</code> 把实际节点全名与 YAML 第一行逐字对齐。</p>

<span id="2-话题重映射"></span>

## 话题重映射与命名空间

在 /front 命名空间里，相对名 <span class="ros-topic">scan</span> 会解析为 <span class="ros-topic">/front/scan</span>。把它重映射到相对名 <span class="ros-topic">lidar</span>，就在 <span class="ros-topic">/front/lidar</span> 查找端点；重映射到绝对名 <span class="ros-topic">/lidar</span>，端点便落在根命名空间。

```bash
ros2 node list             # 先确认节点的完整名称
ros2 node info /front/lidar_node  # 示例节点名，核对实际登记的发布与订阅端点
```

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

<span id="3-命名空间隔离"></span>

同一个控制节点可以放入不同的命名空间。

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

<span id="12-给一组话题加前缀"></span>

已有驱动若使用绝对话题名，则在启动该驱动的 Node 动作中逐条列出映射。下面给出两个目标端点，便于用 ros2 node info 核对。

```python
remappings = [
    ("/camera/image", "/head/camera/image"),
    ("/camera/info", "/head/camera/info"),
]
```

Jazzy 的 rcl 参数解析器对匹配侧的星号返回未实现错误。[Jazzy 实现 · 话题匹配规则](https://github.com/ros2/rcl/blob/jazzy/rcl/src/rcl/arguments.c#L1194-L1226)

<span id="4-节点组合composablenode"></span>

## 节点组合（ComposableNode）

<p>组件容器将多个节点加载到同一进程，节点共享地址空间。</p>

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

<span id="6-条件启动"></span>

## 按条件或事件启动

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
ros2 launch my_pkg demo.launch.py use_rviz:=true  # 本次启动打开条件分支
```

<span id="7-事件响应"></span>

条件开关在启动时选择分支。运行中若驱动进程退出，可以用事件处理器关闭整组进程。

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

<span id="5-生命周期管理"></span>

若下游需要等到驱动激活，先保留生命周期节点动作的句柄。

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

<span id="11-生命周期事件响应"></span>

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

<span id="9-嵌套-launch"></span>

## 嵌套 Launch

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

<span id="10-环境变量"></span>

## 环境变量

```python
from launch.actions import SetEnvironmentVariable

SetEnvironmentVariable("RMW_IMPLEMENTATION", "rmw_cyclonedds_cpp")
SetEnvironmentVariable("CYCLONEDDS_URI", "file:///config/local.xml")
```

<span id="14-日志级别"></span>

## 日志级别与输出去向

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

<span id="python-节点的日志输出"></span>

Python 节点已启动，终端迟迟不见 `print()` 的输出时，分别检查输出去向和缓冲。下面把子进程输出送到屏幕，并让 Python 及时刷新标准流。

```python
monitor = Node(
    package="my_pkg",
    executable="monitor",
    output="screen",
    additional_env={"PYTHONUNBUFFERED": "1"},
)
```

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

<section class="takeaway" aria-labelledby="takeaways" id="takeaway">

## Takeaways

- 端点找不到，先从节点命名空间推导相对名，再读节点实际注册的名称。
- 参数没有生效，把 YAML 的选择器与完整节点名对上，再读回参数值。
- 依赖驱动就绪时，观察它进入目标生命周期状态；固定延时只说明经过了多少时间。

</section>

## 参考资料

<ol><li><a href="https://github.com/ros2/ros2_documentation/blob/jazzy/source/Tutorials/Intermediate/Launch/Launch-Main.rst">ROS 2 Jazzy · Launch tutorials</a>　参数、命名空间、事件处理与多节点启动</li></ol>
