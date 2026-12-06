---
title: "ROS2 日常速记"
summary: "源码改了，节点运行的还是旧版？在启动节点的终端查包前缀，核对 Jazzy underlay、工作空间 overlay 和配置文件位置。"
category: "通信与调度"
date: "2026-12-04"
order: 4
readingTime: 6
shortTitle: "ROS2 工作空间与命令"
spineColor: "#2b7a6c"
lookup: {"task": "刚编译的包为何仍运行旧版本？", "section": "source 与工作空间", "checks": [{"key": "ros2 pkg prefix example_driver", "reading": "把示例包名换成目标包，在启动节点的 shell 中查看安装前缀。"}, {"key": "underlay → overlay", "reading": "Jazzy 环境先加载系统 setup.bash，再加载工作空间的 install/setup.bash，核对前缀里的可执行文件。"}]}
---

## source 与工作空间

同一个包同时安装在系统和本地 overlay 时，源码已改、可执行程序仍旧，是两件可以同时发生的事。在实际启动节点的终端执行 `ros2 pkg prefix 包名`，确认选中的安装前缀，再核对该前缀中的可执行文件。另开一个已 source 的终端只能验证新终端的环境。

<p>source 在当前 shell 执行脚本，才能保留环境变化；直接执行脚本的子进程不会回写父 shell 环境。setup 脚本通过环境 hook 配置包索引、库和 Python 等搜索路径，具体内容由安装布局和包决定。</p>

```bash
# 示例使用 Jazzy underlay
source /opt/ros/jazzy/setup.bash
# 开发工作空间 overlay
source ~/workspace/install/setup.bash
ros2 pkg prefix example_driver  # 替换为正在排查的包名
```

<p>先 underlay，再 overlay。切回干净稳定环境时开新 shell，只加载所需 underlay；不要认为在同一终端重新 source 底层就能清除全部旧路径。编译和运行环境分开核对；查找配置文件的示例见下文“包与配置文件路径”。</p>

## Node 形态

同一个节点类可以由独立可执行程序构造，也可以注册成组件，由容器加载。排查启动失败时，先确认是进程退出，还是仍在运行的容器报告组件加载失败。

### 组件构造失败

<p>ComposableNode 的构造函数里 return 不会阻止组件被标记为"已加载"，结果是一个半初始化（僵尸）节点在容器里运行。throw 让容器知道加载失败、可以重试或报错。</p>

## 时间与超时

<p>以 Jazzy 的 rclcpp 声明为例：</p>

<ul>
<li><code>rclcpp::Time</code> 的默认/数值构造使用 <code>RCL_SYSTEM_TIME</code>，从 builtin_interfaces::msg::Time 构造时默认 <code>RCL_ROS_TIME</code>。</li>
<li><code>rclcpp::Clock()</code> 默认 SYSTEM；Node 通常关联 ROS clock，<code>node_-&gt;now()</code> 不默认是 STEADY。</li>
<li>枚举值为 ROS=1、SYSTEM=2、STEADY=3，不同时钟类型不可直接相减。</li>
<li>时间戳需明确时钟域；通信间隔和超时优先使用一致的单调时钟。若用 node clock，也需考虑仿真时间暂停与跳变。</li>
<li>“尚未收到第一帧”应单独记录有效标志，不把初始化为 now 当作收到反馈。</li>
</ul>

<p>依据：Jazzy Time 固定源码 [2]、Clock 声明 [3]。</p>

## 录包与回放

### 话题录制

```bash
ros2 bag record -a # 录制所有话题
ros2 bag record -o my_bag /topic1 /topic2 # 录制指定话题到 my_bag 目录
ros2 bag record -e "^/can.*" # 正则匹配
```

### 话题回放

```bash
ros2 bag play my_bag/
ros2 bag play my_bag/ --loop
ros2 bag play my_bag/ --rate 0.5
ros2 bag play my_bag/ --topics /can0/receive # 只回放某个topic
ros2 bag play my_bag/ --remap /can0/receive:=/can1/receive # 重映射
```

### 话题查看

```bash
ros2 bag info my_bag/  # 核对录到的话题、类型与消息数
```

<p><code>ros2 bag record -e</code> 使用正则，不是 shell glob；如匹配以 <span class="ros-topic">/can</span> 开头的话题，使用 <code>-e '^/can.*'</code>。回放控制话题前确认测试对象与输出路径。</p>

## 包与配置文件路径

<span id="为什么相对路径危险"></span>

同一个相对路径会随启动环境改变：从用户 shell、systemd 或容器启动时，工作目录可能不同。读包内配置时先定位已安装的包，再拼上包内路径。

### C++ 侧

#### 1. ament_index_cpp::get_package_share_directory()

<p>找 <code>share/</code> 下的配置文件、yaml、launch 等。</p>

```cpp
#include <ament_index_cpp/get_package_share_directory.hpp>

// 替代 "config/example_config.conf"
auto path = ament_index_cpp::get_package_share_directory("example_driver")
          + "/config/example_config.conf";
```

<p><strong>前提</strong>：CMakeLists.txt 里 install 到 <code>share/</code>：</p>

```cmake
install(DIRECTORY config DESTINATION share/${PROJECT_NAME})
```

#### 2. ament_index_cpp::get_package_prefix()

<p>找包的完整 install 根目录（<code>install/&lt;pkg&gt;/</code> 或 <code>/opt/ros/jazzy</code> 等共享前缀）：</p>

```cpp
#include <ament_index_cpp/get_package_prefix.hpp>

auto prefix = ament_index_cpp::get_package_prefix("example_driver");
// → /opt/ros/jazzy
// 然后拼接: prefix + "/lib/example_driver/some_tool"
```

<p>常用于找可执行文件、lib 目录下的脚本。</p>

#### 3. declare_parameter 默认值

<p>不在代码里写死相对路径，用 parameter 让 launch 文件传入：</p>

```cpp
node_->declare_parameter(
    "config_path",
    ament_index_cpp::get_package_share_directory("example_driver")
    + "/config/example_config.conf");
```

<p>让 launch 侧可以覆盖，但仍有一个可用的绝对路径默认值。</p>

<hr/>

### Python 侧（launch 文件）

#### 4. ament_index_python

```python
import os
from ament_index_python.packages import get_package_share_directory, get_package_prefix

pkg_share = get_package_share_directory("example_app")
# → /opt/ros/jazzy/share/example_app

base = os.path.join(pkg_share, "ros_control_config", "master_general_config.yaml")
```

#### 5. launch 的 FindPackageShare 替代

```python
from launch.substitutions import PathJoinSubstitution
from launch_ros.substitutions import FindPackageShare

# 在 launch 描述中使用
PathJoinSubstitution([FindPackageShare("example_robot_description"), "urdf", "example_master.xacro"])
```

<hr/>

### 常见绝对路径对照

<table>
<thead>
<tr>
<th>要定位</th>
<th>方法</th>
<th>示例</th>
</tr>
</thead>
<tbody>
<tr>
<td>config 文件</td>
<td><code>get_package_share_directory + "/config/..."</code></td>
<td><code>share/example_driver/config/example_config.conf</code></td>
</tr>
<tr>
<td>库文件</td>
<td><code>get_package_prefix + "/lib/libxxx.so"</code></td>
<td><code>lib/libexample_driver.so</code></td>
</tr>
<tr>
<td>可执行文件/脚本</td>
<td><code>get_package_prefix + "/lib/&lt;pkg&gt;/script"</code></td>
<td><code>lib/example_app/set_timeout.py</code></td>
</tr>
<tr>
<td>URDF/xacro</td>
<td><code>PathJoinSubstitution([FindPackageShare(...), "urdf", ...])</code></td>
<td><code>share/example_robot_description/urdf/example_master.xacro</code></td>
</tr>
<tr>
<td>bag 输出</td>
<td><code>ros2 bag record -o /path/to/bag /topic</code></td>
<td>bag 目录由 rosbag2 CLI 指定，不是通用 ROS -s 参数</td>
</tr>
</tbody>
</table>

<hr/>

## DDS、QoS 与同机通信

rclcpp 与 rclpy 是客户端库，经 rcl 和 RMW 接口连接具体中间件。Cyclone DDS 是可选的 DDS 实现；安装对应 RMW 后，可在启动节点的 shell 中选择它。

```bash
export RMW_IMPLEMENTATION=rmw_cyclonedds_cpp  # 对此 shell 后续启动的进程生效
```

经过序列化路径时，发送端把消息编码为字节流，接收端解码。估算同机传输开销，先区分同进程与跨进程，再查实际复制了几次。

<span id="iceoryx-与同机通信"></span>

同一进程可使用 rclcpp intra-process；跨进程则要看 RMW 选择了 UDP 还是共享内存。iceoryx 是共享内存项目。要判断是否零拷贝，核对 RMW/DDS 版本、类型支持以及共享内存和 loaned-message 的实际路径，单看消息布局或 RMW 名称不足以确定。

<p>依据：ROS2 intra-process 设计 [4]。</p>

<section class="takeaway" aria-labelledby="takeaways" id="takeaway">

## Takeaways

- 源码改了却仍运行旧节点，在启动它的终端读包前缀，再查安装目录里的程序与配置。
- 回放缺少数据时，先用 bag info 核对记录中的话题和消息数，再查回放过滤与重映射。
- 同机通信的复制次数取决于实际选用的传输路径；仅凭 RMW 名称还不能断定零拷贝。

</section>

## 参考资料

<ol><li><a href="https://github.com/ros2/ros2_documentation/blob/jazzy/source/Concepts/Intermediate/About-Quality-of-Service-Settings.rst">ROS2 Jazzy · Quality of Service settings</a>　history、depth 及端点兼容性</li><li><a href="https://github.com/ros2/rclcpp/blob/5259d17ed00d707010d05bfaf2f3ca30fb178267/rclcpp/include/rclcpp/time.hpp">Jazzy Time 固定源码</a></li><li><a href="https://github.com/ros2/rclcpp/blob/5259d17ed00d707010d05bfaf2f3ca30fb178267/rclcpp/include/rclcpp/clock.hpp">Clock 声明</a></li><li><a href="https://design.ros2.org/articles/intraprocess_communications.html">ROS2 intra-process 设计</a></li></ol>
