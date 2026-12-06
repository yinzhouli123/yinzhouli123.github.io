---
title: "ROS 2 日常速记"
summary: "colcon 构建、Overlay/Underlay 环境叠加、常用 CLI 排障与日常开发高频命令速查。"
category: "通信与调度"
date: "2026-12-04"
order: 5
readingTime: 6
shortTitle: "ROS 2 工作空间与命令"
spineColor: "#2b7a6c"
---

## source 与工作空间

同一个包同时安装在系统和本地 overlay 时，源码已改、可执行程序仍旧，是两件可以同时发生的事。在实际启动节点的终端执行 ros2 pkg prefix 包名，确认选中的安装前缀，再核对该前缀中的可执行文件。另开一个已 source 的终端只能验证新终端的环境。

<p>source 在当前 shell 执行脚本，才能保留环境变化；直接执行脚本的子进程不会回写父 shell 环境。setup 脚本通过环境 hook 配置包索引、库和 Python 等搜索路径，具体内容由安装布局和包决定。</p>

```bash
# 项目当时的稳定版本 underlay
source /opt/ros/example/setup.bash
# 开发工作空间 overlay
source ~/workspace/install/setup.bash
ros2 pkg prefix <pkg>
```

<p>先 underlay，再 overlay。切回干净稳定环境时开新 shell，只加载所需 underlay；不要认为在同一终端重新 source 底层就能清除全部旧路径。编译和运行环境分开核对；包安装路径见 ROS2_绝对路径方法。</p>

## Node 形态

<p>三者本质上是同一个 rclcpp::Node 子类，区别只是谁负责 new 它，它在哪个进程里跑。
- 用独立Node的场景： 一个独立运行的模块， 模块之间网络通信（比如分布式部署）
- 用ComposableNode的场景： 需要低延迟的进程内通信，多个相关组件共命运（一起启动、一起销毁），减少运维复杂度</p>

### 1. 构造函数用throw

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

```
ros2 bag record -a # 录制所有话题
ros2 bag record -o my_bag /topic1 /topic2 # 录制指定话题到指定文件
ros2 bag record -e "^/can.*" # 正则匹配
```

### 话题回放

```
ros2 bag play my_bag/
ros2 bag play my_bag/ --loop
ros2 bag play my_bag/ --rate 0.5
ros2 bag play my_bag/ --topics /can0/receive # 只回放某个topic
ros2 bag play my_bag/ --remap /can0/receive:=/can1/receive # 重映射
```

### 话题查看

```
ros2 bag info my_bag/
```

<p><code>ros2 bag record -e</code> 使用正则，不是 shell glob；如匹配 /can 开头的话题，使用 <code>-e '^/can.*'</code>。回放控制话题前确认测试对象与输出路径。</p>

## 包与配置文件路径

<blockquote>
<p>不要依赖 <code>$CWD</code> 或相对路径。运行时工作目录不可控。</p>
</blockquote>

<hr/>

## C++ 侧

### 1. ament_index_cpp::get_package_share_directory()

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

### 2. ament_index_cpp::get_package_prefix()

<p>找包的完整 install 根目录（<code>install/&lt;pkg&gt;/</code> 或 <code>/opt/ros/example/&lt;pkg&gt;/</code>）：</p>

```cpp
#include <ament_index_cpp/get_package_prefix.hpp>

auto prefix = ament_index_cpp::get_package_prefix("example_driver");
// → /opt/ros/example
// 然后拼接: prefix + "/lib/example_driver/some_tool"
```

<p>常用于找可执行文件、lib 目录下的脚本。</p>

### 3. declare_parameter 默认值

<p>不在代码里写死相对路径，用 parameter 让 launch 文件传入：</p>

```cpp
node_->declare_parameter(
    "config_path",
    ament_index_cpp::get_package_share_directory("example_driver")
    + "/config/example_config.conf");
```

<p>让 launch 侧可以覆盖，但仍有一个可用的绝对路径默认值。</p>

<hr/>

## Python 侧（launch 文件）

### 4. ament_index_python

```python
import os
from ament_index_python.packages import get_package_share_directory, get_package_prefix

pkg_share = get_package_share_directory("example_app")
# → /opt/ros/example/share/example_app

base = os.path.join(pkg_share, "ros_control_config", "master_general_config.yaml")
```

### 5. launch 的 FindPackageShare 替代

```python
from launch.substitutions import PathJoinSubstitution
from launch_ros.substitutions import FindPackageShare

# 在 launch 描述中使用
PathJoinSubstitution([FindPackageShare("example_robot_description"), "urdf", "example_master.xacro"])
```

<hr/>

## 常见绝对路径对照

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
<td><code>FindPackageShare + "/urdf/..."</code></td>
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

## 为什么相对路径危险

```cpp
// ❌ 危险
std::ifstream ifs("config/example_config.conf");

// 运行时工作目录可能是:
//   /home/user/                    → 找不到
//   /                              → 找不到
//   /opt/ros/example/share/example_driver/  → 碰巧找到（不可靠）
```

<p>ROS 2 的进程工作目录取决于启动环境——Container 启动、systemd 拉起、docker 入口，<code>$CWD</code> 都不一样。用 <code>ament_index_cpp</code> 从 install 目录结构反查，和部署位置无关。</p>

## DDS、QoS 与同机通信

<p>
<strong>Cyclone DDS是 ROS 2 的通信中间件——负责 ROS 节点之间的消息传递（topic 发布/订阅、service 调用等）。</strong>
- rclcpp / rclpy：C++ / Python 客户端库；rcl 是它们下方的公共 C 层
- rmw(ROS Middleware API): 抽象层
- CycloneDDS/FastDDS/Connext: 具体实现</p>

```
RMW_IMPLEMENTATION=rmw_cyclonedds_cpp
```

<p><strong>DDS序列化</strong>
ROS 2 / DDS 里序列化的意思是：把内存里的消息结构体变成网络传输的字节流，对面收到再还原回来。
发布节点-&gt; 序列化 -&gt; 字节流 -&gt; 反序列化 -&gt; 消息对象
DDS 序列化开销：内存拷贝、类型反射、协议膨胀</p>

<p>消息布局与类型扩展规则不能单独保证 memcpy 或零拷贝，需核对 RMW/DDS 版本、类型支持、共享内存与 loaned-message 路径。</p>

## iceoryx 与同机通信

<p>iceoryx 是共享内存通信项目，不是 ROS 2 默认中间件。同机 ROS 通信是否经过 UDP、是否复制，取决于 RMW 实现和配置；rclcpp intra-process 是同一进程内的另一条机制，不能与跨进程共享内存混称。使用时核对版本与实际数据路径，不以“同机”推断必然零拷贝。</p>

<p>依据：ROS 2 intra-process 设计 [4]。</p>

## 参考资料

<ol><li><a href="https://github.com/ros2/ros2_documentation/blob/jazzy/source/Concepts/Intermediate/About-Quality-of-Service-Settings.rst">ROS 2 Jazzy · Quality of Service settings</a>　history、depth 及端点兼容性</li><li><a href="https://github.com/ros2/rclcpp/blob/5259d17ed00d707010d05bfaf2f3ca30fb178267/rclcpp/include/rclcpp/time.hpp">Jazzy Time 固定源码</a></li><li><a href="https://github.com/ros2/rclcpp/blob/5259d17ed00d707010d05bfaf2f3ca30fb178267/rclcpp/include/rclcpp/clock.hpp">Clock 声明</a></li><li><a href="https://design.ros2.org/articles/intraprocess_communications.html">ROS 2 intra-process 设计</a></li></ol>
