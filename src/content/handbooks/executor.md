---
title: "C++ 执行模型与 ROS 2 Executor"
summary: "从 C++ 线程与互斥锁出发，梳理 ROS 2 Wait Set、单/多线程 Executor、Callback Group 与死锁排查路径。"
category: "通信与调度"
date: "2026-12-04"
order: 1
readingTime: 29
shortTitle: "ROS 2 Executor"
spineColor: "#2b7a6c"
---

## 执行路径与诊断顺序

<p>典型订阅回调从“端点有可处理工作”到“回调执行完毕”，至少要区分以下观察点。讨论范围为常规 rclcpp Executor 和 wait-set 模型。</p>

<table>
<thead>
<tr>
<th>观察点</th>
<th>判定问题</th>
<th>容易过度推断的现象</th>
</tr>
</thead>
<tbody>
<tr>
<td>数据与就绪</td>
<td>目标端点是否匹配、有工作可取？</td>
<td>命令行 echo 收到消息，只能直接证明该观察者收到了样本</td>
</tr>
<tr>
<td>组权限</td>
<td>是否有同组互斥回调正在执行？</td>
<td>wait set 报告 ready 不能保证立刻开始</td>
</tr>
<tr>
<td>执行线程</td>
<td>是否有可用线程，线程在运行还是等待？</td>
<td>配置三个线程不保证三个回调同时运行</td>
</tr>
<tr>
<td>回调内部</td>
<td>时间花在计算、普通函数调用还是同步等待？</td>
<td>普通函数位于回调内部，不会自动作为另一个 Executor 工作项排队</td>
</tr>
</tbody>
</table>

<p><strong>时序算例</strong>：单线程上 A 从 0 ms 执行至 20 ms；B 在 5 ms 就绪。假设 A 持续占用唯一执行线程，则 B 最早只能在 20 ms 开始，至少等待 15 ms。若有多个线程且 A、B 同属一个 MutuallyExclusive 组，组权限仍限制 B；若分属可并发的组，则需另查线程是否空闲。数字为教学设定。</p>

![A 与 B 的就绪和调度时序](/robotics-notes/figures/executor-timing.svg)

## Service 等待链：如何证伪一个死锁假设

先假设服务端已经发回响应，客户端回调 A 仍在等待 future。此时增加一个线程，只解决“有没有线程处理响应”。若处理响应还需 A 持有的互斥组权限，等待环仍然闭合。反过来，若同一 Executor 下已经观察到该请求的完成处理结束，就要重新核查 A 等待的是否是同一个请求。关联请求编号比只看两条时间相近的日志可靠。

<p>设 A 在回调中等待 future，完成工作 B 需要 Executor 调度。先画等待链，再逐一改变条件。</p>

<table>
<thead>
<tr>
<th>假设</th>
<th>改变一个条件</th>
<th>预期</th>
</tr>
</thead>
<tbody>
<tr>
<td>唯一线程被 A 占用</td>
<td>A 发出请求后返回，后续处理放到完成路径</td>
<td>Executor 获得继续调度的机会</td>
</tr>
<tr>
<td>A 与 B 争同一互斥组</td>
<td>仅增加线程数</td>
<td>A 未释放组权限，等待链仍存在</td>
</tr>
<tr>
<td>A、B 已能分别获得执行机会</td>
<td>请求仍长期不完成</td>
<td>继续查服务端、响应端点及生命周期，不能直接定性为组死锁</td>
</tr>
</tbody>
</table>

<p>可记录请求编号、回调进入/退出时间和线程 ID 来区分“没有启动”“等待响应”和“执行缓慢”。本例仅分析等待条件，确认实际阻塞位置需检查运行时记录。</p>

## 0. 核心知识框架

<p>整个专题实际上围绕一个问题：</p>

<p><strong>ROS 2 程序中的 Callback 究竟由谁、在什么条件下、使用哪个线程执行？</strong></p>

<p>需要理解四个层次：</p>

<table>
<thead>
<tr>
<th>层次</th>
<th>核心机制</th>
<th>解决的问题</th>
</tr>
</thead>
<tbody>
<tr>
<td>C++ 执行模型</td>
<td>函数、线程、同步、Mutex</td>
<td>代码如何执行</td>
</tr>
<tr>
<td>ROS 2 执行机制</td>
<td>Node、Subscription、Executor</td>
<td>谁负责调度回调</td>
</tr>
<tr>
<td>并发控制</td>
<td>Callback Group、Mutex</td>
<td>哪些回调可以并发，数据如何保护</td>
</tr>
<tr>
<td>工程诊断</td>
<td>日志、线程 ID、调用栈</td>
<td>如何定位执行异常</td>
</tr>
</tbody>
</table>

<p>核心心智模型：</p>

```text
C++ 执行基础
    |
    v
ROS 2 Node
    |
    +-- Subscription
    +-- Timer
    +-- Service Server
    +-- Service Client
    +-- Action
    |
    v
Callback Group
    |
    v
Executor
    |
    +-- Wait Set
    +-- 可执行实体选择
    +-- 线程调度
    |
    v
Callback 执行
    |
    v
普通 C++ 函数
```

<p>注意：Publisher 是 Node 中的通信实体，但 <code>publish()</code> 通常是由业务代码直接调用的 API，不是由 Executor 单独调度的 Callback。</p>

<hr/>

## 1. C++ 执行基础

### 1.1 普通函数与 Callback

<p>普通函数：</p>

```cpp
void calculate_kinematics()
{
    // 正运动学计算
}
```

<p>Callback：</p>

```cpp
void odom_callback(
    nav_msgs::msg::Odometry::ConstSharedPtr msg)
{
    calculate_kinematics();
}
```

<p>区别：</p>

<ul>
<li>普通函数由调用者直接调用。</li>
<li>Callback 是传递给某个机制、等待特定事件触发的可调用对象。</li>
<li>ROS 2 Callback 通常由 Executor 调度。</li>
</ul>

<p>Callback 可以通过普通函数、Lambda、<code>std::bind</code> 等方式注册。</p>

<p>例如：</p>

```cpp
std::bind(
    &OdomNode::odom_callback,
    this,
    std::placeholders::_1
);
```

<p>概念上可以理解为：</p>

```cpp
[this](auto msg) {
    this->odom_callback(msg);
};
```

<p>Lambda 和 <code>std::bind</code> 都可以构造可调用对象，但两者的具体类型和行为并不完全相同。</p>

### 1.2 同步、异步、阻塞、非阻塞

<table>
<thead>
<tr>
<th>概念</th>
<th>含义</th>
</tr>
</thead>
<tbody>
<tr>
<td>同步</td>
<td>当前执行流程按照调用关系等待操作完成</td>
</tr>
<tr>
<td>异步</td>
<td>发起操作后可以继续执行其他工作，结果稍后处理</td>
</tr>
<tr>
<td>阻塞</td>
<td>当前线程暂时无法继续执行</td>
</tr>
<tr>
<td>非阻塞</td>
<td>操作不会因为等待某个结果而阻塞当前调用者</td>
</tr>
</tbody>
</table>

<p>特别注意：</p>

<p>异步 API 不代表自动创建新线程。</p>

<p>例如：</p>

```cpp
auto future = client->async_send_request(request);
```

<p>这里是异步发起请求，但如果继续执行：</p>

```cpp
future.wait();
```

<p>当前线程仍然会阻塞。</p>

<p><strong>async_send_request() + future.wait() 仍然可能表现为同步等待。</strong></p>

### 1.3 Process 与 Thread

<table>
<thead>
<tr>
<th>概念</th>
<th>含义</th>
</tr>
</thead>
<tbody>
<tr>
<td>Process</td>
<td>独立的进程执行环境</td>
</tr>
<tr>
<td>Thread</td>
<td>进程内部的执行流程</td>
</tr>
<tr>
<td>Concurrency</td>
<td>多个任务在一段时间内交替或重叠推进</td>
</tr>
<tr>
<td>Parallelism</td>
<td>多个任务在同一时刻真正并行执行</td>
</tr>
</tbody>
</table>

<p>多个线程可以共享同一进程的内存，因此需要考虑共享数据安全。</p>

### 1.4 临界区与 Mutex

<p>临界区（Critical Section）：</p>

<p>访问共享资源、需要同步保护的代码区域。</p>

```cpp
std::mutex motor_mutex;
int motor_position = 0;

void motor_callback()
{
    std::lock_guard<std::mutex> lock(motor_mutex);

    motor_position = 100;
}
```

<p>Mutex 的作用：</p>

<ul>
<li>同一时刻只允许一个线程持有锁。</li>
<li>其他线程需要等待锁释放。</li>
<li>通过统一的锁使用规则保护共享数据。</li>
</ul>

<p>重要原则：</p>

<p><strong>Mutex 不会自动给变量加保护，所有相关访问者都必须遵守同一套同步规则。</strong></p>

<p>例如：</p>

```cpp
void motor_callback()
{
    std::lock_guard<std::mutex> lock(motor_mutex);
    motor_position = 100;
}

void camera_callback()
{
    std::lock_guard<std::mutex> lock(motor_mutex);
    use_motor_position(motor_position);
}
```

<p>两个函数需要使用同一把 Mutex 保护共享变量。</p>

<p>如果 Camera Callback 不加锁，仍然可能发生 Data Race。</p>

### 1.5 Data Race

<p>在 C++ 内存模型中，如果两个线程对同一内存位置进行冲突访问，至少有一个是写操作，并且不存在正确的同步关系，就可能构成 Data Race，产生 Undefined Behavior。</p>

<p>常见风险：</p>

<ul>
<li>两个线程同时修改变量。</li>
<li>一个线程修改，另一个线程读取。</li>
<li>Reentrant Callback 同时访问共享状态。</li>
<li>不同 Callback Group 并发访问同一变量。</li>
</ul>

<p>注意：</p>

<p>即使使用 atomic 避免 Data Race，也不一定能保证复杂业务状态的一致性。</p>

### 1.6 Mutex 死锁

<p>经典案例：</p>

```text
Thread A:
    lock(A)
    lock(B)

Thread B:
    lock(B)
    lock(A)
```

<p>可能形成：</p>

```text
Thread A 持有锁 A，等待锁 B
Thread B 持有锁 B，等待锁 A

          循环等待
              |
              v
            Deadlock
```

<p>常见解决方法：</p>

<ol>
<li>统一锁获取顺序。</li>
<li>使用 <code>std::scoped_lock</code> 管理多把锁。</li>
<li>缩小临界区。</li>
<li>避免持锁期间等待 Service 或执行耗时 I/O。</li>
</ol>

<hr/>

## 2. ROS 2 Node、Subscription 与 Callback

### 2.1 Node

<p>Node 是 ROS 2 的逻辑功能组织单元。</p>

<p>一个 HandNode 可以包含：</p>

<table>
<thead>
<tr>
<th>实体</th>
<th>功能</th>
</tr>
</thead>
<tbody>
<tr>
<td>Publisher</td>
<td>发布电机状态</td>
</tr>
<tr>
<td>Subscription</td>
<td>接收控制指令</td>
</tr>
<tr>
<td>Service Server</td>
<td>响应参数配置请求</td>
</tr>
<tr>
<td>Service Client</td>
<td>请求其他模块执行操作</td>
</tr>
<tr>
<td>Timer</td>
<td>定期检查安全状态</td>
</tr>
<tr>
<td>Action</td>
<td>管理长时间任务</td>
</tr>
</tbody>
</table>

### 2.2 Subscription 创建

```cpp
subscription_ =
    this->create_subscription<nav_msgs::msg::Odometry>(
        "/odom",
        10,
        callback
    );
```

<p>创建 Subscription 主要完成：</p>

<ol>
<li>创建订阅实体。</li>
<li>设置 Topic 和消息类型。</li>
<li>注册 Callback。</li>
<li>建立与 ROS 2 通信系统的关联。</li>
</ol>

<p>重要：</p>

<p><strong>创建 Subscription 不等于执行 Callback。</strong></p>

<p>通常需要将 Node 纳入 Executor 管理，并启动 Executor 执行循环。</p>

### 2.3 Subscription 生命周期

<p>常见写法：</p>

```cpp
rclcpp::Subscription<Msg>::SharedPtr subscription_;
```

<p>在 Node 中保存 Subscription 的智能指针，使其保持有效生命周期。</p>

<p>如果只创建临时对象而没有保存，临时 <code>SharedPtr</code> 销毁后，Subscription 可能随之销毁。</p>

<hr/>

## 3. ROS 2 消息到 Callback 的完整链路

<p>假设：</p>

<ul>
<li>Node A 发布 <code>/odom</code>。</li>
<li>Node B 订阅 <code>/odom</code>。</li>
<li>Node B 使用 Executor。</li>
</ul>

<p>完整逻辑链路：</p>

```text
阶段 1：Publisher / Subscriber 发现
            |
            v
阶段 2：QoS 兼容与端点匹配
            |
            v
阶段 3：消息通过通信机制到达订阅端
            |
            v
阶段 4：Subscription 有待处理工作
            |
            v
阶段 5：Executor 感知实体 Ready
            |
            v
阶段 6：Executor 选择可执行实体
            |
            v
阶段 7：Callback 开始执行
            |
            v
阶段 8：执行用户业务代码
```

<p>必须区分：</p>

<table>
<thead>
<tr>
<th>阶段</th>
<th>含义</th>
</tr>
</thead>
<tbody>
<tr>
<td>Discovery</td>
<td>发现通信端点</td>
</tr>
<tr>
<td>QoS Matching</td>
<td>判断通信策略是否兼容</td>
</tr>
<tr>
<td>Message Arrival</td>
<td>消息到达订阅端</td>
</tr>
<tr>
<td>Ready</td>
<td>实体具备执行条件</td>
</tr>
<tr>
<td>Scheduling</td>
<td>Executor 调度实体</td>
</tr>
<tr>
<td>Executing</td>
<td>Callback 真正开始执行</td>
</tr>
</tbody>
</table>

<p>几个重要结论：</p>

<ul>
<li>Publisher matched 不代表 Callback 已经执行。</li>
<li><code>ros2 topic echo</code> 正常不代表业务 Subscriber 一定正常。</li>
<li>消息到达不代表 Callback 立即执行。</li>
<li>Ready 不代表 Executing。</li>
<li>Callback 没有执行，不一定是 DDS 故障。</li>
</ul>

<p>常用命令：</p>

```bash
ros2 topic list
ros2 topic info /odom -v
ros2 topic echo /odom
ros2 topic hz /odom
ros2 topic type /odom
```

<hr/>

## 4. Executor

### 4.1 Executor 是什么？

<p>Executor 是 ROS 2 的回调调度机制。</p>

<p>主要负责：</p>

<ul>
<li>等待可执行工作。</li>
<li>感知哪些实体 Ready。</li>
<li>选择可执行实体。</li>
<li>调度对应 Callback。</li>
<li>管理 Callback 的执行线程。</li>
</ul>

<p>Executor 调度的是 ROS 2 可执行实体关联的回调，而不是所有普通 C++ 函数。</p>

### 4.2 哪些实体会被 Executor 调度？

<table>
<thead>
<tr>
<th>实体</th>
<th>典型触发条件</th>
</tr>
</thead>
<tbody>
<tr>
<td>Subscription</td>
<td>有待处理消息</td>
</tr>
<tr>
<td>Timer</td>
<td>到期</td>
</tr>
<tr>
<td>Service Server</td>
<td>收到 Request</td>
</tr>
<tr>
<td>Service Client</td>
<td>收到 Response 或相关事件</td>
</tr>
<tr>
<td>Action Server</td>
<td>Goal、Cancel 等相关事件</td>
</tr>
<tr>
<td>Action Client</td>
<td>Goal Response、Feedback、Result 等</td>
</tr>
</tbody>
</table>

<p>Publisher 本身通常不是由 Executor 调度的 Callback。</p>

<p>例如：</p>

```cpp
void timer_callback()
{
    process_image();
    update_motor();

    publisher_->publish(msg);
}
```

<p>Executor 调度 <code>timer_callback()</code>。</p>

<p>进入 Callback 后：</p>

<ul>
<li><code>process_image()</code> 由普通函数调用机制执行。</li>
<li><code>update_motor()</code> 由普通函数调用机制执行。</li>
<li><code>publish()</code> 由业务代码直接调用。</li>
</ul>

<p>如果 <code>process_image()</code> 耗时 500ms，它仍然会占用当前 Callback 所在线程 500ms。</p>

### 4.3 spin()

```cpp
rclcpp::spin(node);
```

<p>这是常见的便捷接口，内部使用 SingleThreadedExecutor 管理 Node 并执行。</p>

<p>概念上：</p>

```cpp
while (rclcpp::ok())
{
    wait_for_work();
    select_executable();
    execute_callback();
}
```

<p>通常会持续阻塞当前调用流程，直到 Executor 停止运行。</p>

<p>手动写法：</p>

```cpp
rclcpp::executors::SingleThreadedExecutor executor;

executor.add_node(node);

executor.spin();
```

<p>其中：</p>

<table>
<thead>
<tr>
<th>API</th>
<th>职责</th>
</tr>
</thead>
<tbody>
<tr>
<td><code>add_node()</code></td>
<td>将 Node 加入 Executor 管理范围</td>
</tr>
<tr>
<td><code>spin()</code></td>
<td>启动持续执行循环</td>
</tr>
</tbody>
</table>

<p><code>add_node()</code> 本身不会启动 Callback 执行。</p>

### 4.4 spin_once()

```cpp
executor.spin_once(
    std::chrono::milliseconds(100)
);
```

<p>典型语义：</p>

<ul>
<li>等待工作就绪。</li>
<li>最多等待指定时间。</li>
<li>执行一次可执行工作。</li>
<li>返回调用者。</li>
</ul>

<p>100ms 是等待工作的超时时间，不是整个函数执行时间的严格上限；Callback 自身耗时还需要计算在内。</p>

### 4.5 spin_some()

```cpp
executor.spin_some();
```

<p>典型语义：</p>

<ul>
<li>处理当前可执行的一批工作。</li>
<li>不持续等待未来的新工作。</li>
<li>执行完当前批次后返回。</li>
</ul>

<p>注意：</p>

<p><code>spin_some()</code> 不保证清空所有消息缓存，也不保证处理所有未来到达的消息。</p>

<p>具体执行数量和时间行为需要结合 ROS 2 发行版及 Executor 实现确认。</p>

### 4.6 三者对比

<table>
<thead>
<tr>
<th>API</th>
<th>等待行为</th>
<th>执行行为</th>
</tr>
</thead>
<tbody>
<tr>
<td><code>spin()</code></td>
<td>持续等待</td>
<td>持续执行</td>
</tr>
<tr>
<td><code>spin_once()</code></td>
<td>最多等待指定时间</td>
<td>执行一次工作</td>
</tr>
<tr>
<td><code>spin_some()</code></td>
<td>不持续等待新工作</td>
<td>尽可能处理当前工作</td>
</tr>
</tbody>
</table>

<p>工程建议：</p>

<ul>
<li>普通 ROS 2 Node：优先使用 <code>spin()</code>。</li>
<li>需要手动控制执行循环：考虑 <code>spin_once()</code> / <code>spin_some()</code>。</li>
<li>实时控制循环：不能仅靠 <code>spin_some()</code> 保证实时性。</li>
</ul>

<hr/>

### 补充判据 · ROS 2 的基本执行模型

<h4>1. 进程、节点、线程、回调、Executor</h4>

<table>
<thead>
<tr>
<th>概念</th>
<th>含义</th>
<th>容易混淆的地方</th>
</tr>
</thead>
<tbody>
<tr>
<td><strong>进程 Process</strong></td>
<td>操作系统中运行的程序实例，通常有独立地址空间</td>
<td>不保证互不影响，仍会竞争 CPU 等资源</td>
</tr>
<tr>
<td><strong>节点 Node</strong></td>
<td>组织某项功能及其 ROS 通信接口的模块</td>
<td>节点不等于进程，也不等于线程</td>
</tr>
<tr>
<td><strong>线程 Thread</strong></td>
<td>实际执行代码的执行单元</td>
<td>一个线程不必独占一个 CPU 核心</td>
</tr>
<tr>
<td><strong>回调 Callback</strong></td>
<td>事件就绪后执行的函数</td>
<td>创建回调不等于为它创建线程</td>
</tr>
<tr>
<td><strong>Executor</strong></td>
<td>等待就绪工作，选择回调，并由执行线程运行</td>
<td>通常不是 DDS 接收线程直接执行用户回调</td>
</tr>
</tbody>
</table>

<p>一个进程可以有多个节点、多个 Executor 和多个线程。这几个数量没有一一对应关系。</p>

```mermaid
flowchart LR
    E["消息到达 / 定时器就绪"] --> R["Executor 发现可执行工作"]
    R --> G{"回调组允许执行？"}
    G -->|允许且有执行线程| C["线程执行回调"]
    C --> O["操作系统安排线程使用 CPU"]
```

<p>图中是概念关系；真正运行回调代码，必须同时具备执行资格和 CPU 时间。</p>

## 5. Wait Set

### 5.1 Wait Set 是什么？

<p>Wait Set 是 Executor 感知可执行实体就绪状态的重要机制。</p>

<p>直观理解：</p>

```text
Subscription A：Ready
Subscription B：Not Ready
Timer C：Ready
Service D：Not Ready
          |
          v
        Wait Set
          |
          v
       Executor
          |
          v
      选择 Callback
```

### 5.2 Wait Set 与消息队列的区别

<p>非常重要：</p>

<p><strong>Wait Set 不是一个保存所有 ROS 2 消息的统一队列。</strong></p>

<p>在常见的 DDS 通信路径中：</p>

<table>
<thead>
<tr>
<th>组件</th>
<th>主要作用</th>
</tr>
</thead>
<tbody>
<tr>
<td>DDS History / 接收缓存</td>
<td>管理消息历史和待处理数据</td>
</tr>
<tr>
<td>Wait Set</td>
<td>反映可执行实体是否 Ready</td>
</tr>
<tr>
<td>Executor</td>
<td>选择实体并调度</td>
</tr>
<tr>
<td>Callback</td>
<td>处理具体业务消息</td>
</tr>
</tbody>
</table>

<p>不能简单认为 Executor 内部存在一个按照消息到达时间排列的 FIFO 消息队列。</p>

<p>具体缓存和数据传递机制依赖中间件、QoS 和实现配置。</p>

<hr/>

## 6. SingleThreadedExecutor 与 MultiThreadedExecutor

对照实验：保持线程数与回调负载相同，仅改变回调分组。记录两个回调的进入与退出时间；区间重叠能确认该次并发，线程 ID 不同本身不足以确认。

### 6.1 SingleThreadedExecutor

```cpp
rclcpp::executors::SingleThreadedExecutor executor;

executor.add_node(node);
executor.spin();
```

<p>特点：</p>

<ul>
<li>一个 Executor 执行线程。</li>
<li>同一时刻执行一个 Callback。</li>
<li>耗时 Callback 可能延迟其他 Callback。</li>
</ul>

<p>例如：</p>

```cpp
void camera_callback()
{
    process_image(); // 500ms
}
```

<p>在这 500ms 内，同一个 Executor 无法使用自己的唯一执行线程执行其他 Callback。</p>

<p>但消息仍可能在订阅端到达并等待处理。</p>

### 6.2 MultiThreadedExecutor

```cpp
rclcpp::executors::MultiThreadedExecutor executor(
    rclcpp::ExecutorOptions(),
    3
);

executor.add_node(node);
executor.spin();
```

<p>特点：</p>

<ul>
<li>提供多个执行线程。</li>
<li>允许多个 Callback 获得并发执行机会。</li>
<li>仍然受到 Callback Group 约束。</li>
</ul>

### 6.3 重要纠错：一个 Callback 不会自动占用所有线程

<p>假设：</p>

<ul>
<li>Camera Callback 执行 500ms。</li>
<li>Camera Group 是 Mutually Exclusive。</li>
<li>Executor 有 3 个线程。</li>
</ul>

<p>一次 Camera Callback 只会在一个线程中执行。</p>

```text
Thread 101：空闲
Thread 102：Camera Callback
Thread 103：空闲
```

<p>不能因为 Camera Callback 很耗时，就推断另外两个线程也被 Camera 占用。</p>

<p>如果另外两个线程无法执行其他 Callback，需要继续检查其他工作、Callback Group、线程阻塞和调度条件。</p>

### 6.4 允许并发不等于保证并发

<p>不同 Callback Group + MultiThreadedExecutor：</p>

<p>意味着具备并发执行条件。</p>

<p>不代表：</p>

<ul>
<li>每个 Group 固定绑定一个线程。</li>
<li>每个 Ready Callback 都立即执行。</li>
<li>所有 Callback 都同时开始。</li>
<li>一定在不同 CPU 核心上并行。</li>
</ul>

<p>线程 ID 不等于 Callback Group ID。</p>

<p>判断实际并发，应该观察 Callback 的开始、结束时间区间是否重叠。</p>

<hr/>

### 补充判据 · 线程、CPU、并发与异步

<h4>1. 线程与 CPU 核心</h4>

<ul>
<li>操作系统安排线程使用逻辑核心。</li>
<li>多个线程可以轮流使用同一个逻辑核心。</li>
<li>同一个线程可以被调度到不同核心，除非特别设置亲和性。</li>
<li>一个物理核心可能提供多个逻辑核心，但并非所有 CPU 都如此。</li>
<li>“8 核 16 线程”不代表程序最多只能创建 16 个线程。</li>
<li>等待锁、休眠、等待 I/O 的线程，不是在持续占用 CPU 执行。</li>
</ul>

<h4>4. 把任务移到后台，不等于消除等待</h4>

```text
交给工作线程 → 控制线程立即等结果
```

<p>控制线程仍然被阻塞。</p>

<p>真正不阻塞的安排是：</p>

```text
交接任务 → 当前周期使用已有有效结果继续
后台完成 → 后续周期接收新结果
```

<p>这会引入结果延迟，只有算法允许时才能采用。</p>

<h4>5. 线程暂停，不等于任务结束</h4>

<p>线程被操作系统暂停时：</p>

<ul>
<li>回调还没结束。</li>
<li>Executor 执行线程仍被该回调占用。</li>
<li>互斥回调组仍受该回调占用。</li>
<li>持有的锁不会自动释放。</li>
</ul>

## 7. Callback Group

<p><strong>自建线程也在写时</strong>　设接收线程更新整批关节反馈，回调在锁内复制。如果接收线程没有取得同一把锁，复制仍可能与写入交错。复制完成后，处理私有副本可以在临界区外继续。</p>

### 7.1 两种类型

<table>
<thead>
<tr>
<th>类型</th>
<th>执行约束</th>
</tr>
</thead>
<tbody>
<tr>
<td>Mutually Exclusive</td>
<td>同一组内同一时刻最多执行一个 Callback</td>
</tr>
<tr>
<td>Reentrant</td>
<td>允许组内多个 Callback 并发执行，包括同一 Callback 的多个实例</td>
</tr>
</tbody>
</table>

### 7.2 Mutually Exclusive

```cpp
auto group = this->create_callback_group(
    rclcpp::CallbackGroupType::MutuallyExclusive
);
```

<p>同一个 Group 内：</p>

```text
Camera Callback 正在执行
        |
        v
Motor Callback Ready
        |
        v
需要等待组内执行权限
```

<p>不同 Group 之间允许并发。</p>

### 7.3 Reentrant

```cpp
auto group = this->create_callback_group(
    rclcpp::CallbackGroupType::Reentrant
);
```

<p>允许：</p>

```text
Thread 1：motor_callback(msg1)
Thread 2：motor_callback(msg2)
```

<p>两个实例同时执行。</p>

<p>但 Reentrant 不保证一定并发，还取决于：</p>

<ul>
<li>是否有多个工作实例 Ready。</li>
<li>Executor 是否有可用线程。</li>
<li>是否有其他执行约束。</li>
</ul>

<p>Reentrant 也不自动保证数据安全。</p>

### 7.4 默认 Callback Group

<p>Node 的默认 Callback Group 通常是 Mutually Exclusive。</p>

<p>未显式指定 Callback Group 的实体通常进入默认组。</p>

<p>默认 Group 通常自动加入管理该 Node 的 Executor。</p>

<p>如果手动创建 Callback Group 并设置不自动加入 Executor，需要显式管理其加入关系。</p>

<p>Callback Group 应保存为成员变量，保持有效生命周期。</p>

### 7.5 Callback Group 与 Mutex 的区别

<table>
<thead>
<tr>
<th>比较</th>
<th>Callback Group</th>
<th>Mutex</th>
</tr>
</thead>
<tbody>
<tr>
<td>所属层次</td>
<td>ROS 2 调度机制</td>
<td>C++ 并发同步</td>
</tr>
<tr>
<td>保护对象</td>
<td>Callback 执行权限</td>
<td>共享资源访问</td>
</tr>
<tr>
<td>普通线程</td>
<td>不受其直接保护</td>
<td>可以使用</td>
</tr>
<tr>
<td>不同 Group</td>
<td>允许并发</td>
<td>可通过同一把锁协调</td>
</tr>
</tbody>
</table>

<p>核心：</p>

<ul>
<li>Executor：提供线程资源。</li>
<li>Callback Group：控制回调并发约束。</li>
<li>Mutex：保护共享数据。</li>
</ul>

<p>三者不能互相替代。</p>

<hr/>

### 补充判据 · 共享数据、同步与生命周期

<h4>2. <code>shared_ptr</code> 与共享内存不是一回事</h4>

<table>
<thead>
<tr>
<th>概念</th>
<th>解决的问题</th>
</tr>
</thead>
<tbody>
<tr>
<td><code>shared_ptr</code></td>
<td>谁还持有对象，对象什么时候释放</td>
</tr>
<tr>
<td>进程间共享内存</td>
<td>不同进程怎样访问同一块底层内存</td>
</tr>
<tr>
<td><code>mutex</code></td>
<td>多个线程怎样安全访问共享数据</td>
</tr>
</tbody>
</table>

<p>复制 <code>shared_ptr</code> 不复制对象，也不自动保护对象字段。</p>

<h4>5. 死锁与优先级反转</h4>

<p><strong>死锁</strong>：形成循环等待。</p>

```text
A 持有锁 1，等锁 2
B 持有锁 2，等锁 1
```

<p>增加线程不能解除这种等待。减少嵌套持锁、统一拿锁顺序，可以避免部分问题。</p>

<p><strong>优先级反转</strong>：高优先级线程等待低优先级线程持有的资源，却因中优先级任务抢占而被间接拖延。优先级继承可以缓解部分情况，但需要系统和锁支持。</p>

<h4>6. 自建线程如何退出？</h4>

<p>典型顺序：</p>

<p><strong>通知停止 → 必要时唤醒 → 线程自行退出 → <code>join()</code> 等待完成 → 释放资源。</strong></p>

<p><code>join()</code> 不会强制停止线程。<code>rclcpp::shutdown()</code> 也不会自动结束所有自建线程。</p>

## 8. Service、Client、Server 与 Future

### 8.1 Topic 与 Service

<table>
<thead>
<tr>
<th>Topic</th>
<th>Service</th>
</tr>
</thead>
<tbody>
<tr>
<td>持续数据流</td>
<td>一次请求、一次响应</td>
</tr>
<tr>
<td>Publisher</td>
<td>Client</td>
</tr>
<tr>
<td>Subscriber</td>
<td>Server</td>
</tr>
<tr>
<td>例如电机状态</td>
<td>例如清除错误码</td>
</tr>
</tbody>
</table>

<p>如果任务持续时间较长，需要反馈进度、取消和最终结果，可以考虑 Action。</p>

### 8.2 Client 与 Server

<p>Client：</p>

<ul>
<li>创建 Request。</li>
<li>发起请求。</li>
<li>接收 Response。</li>
</ul>

<p>Server：</p>

<ul>
<li>接收 Request。</li>
<li>执行业务逻辑。</li>
<li>填写 Response。</li>
</ul>

<p>例如：</p>

```text
Hand Controller（Client）
        |
        | Request：张开手掌
        v
Motor Driver（Server）
        |
        | 执行电机控制
        v
        | Response：成功 / 失败
        v
Hand Controller
```

### 8.3 Future

```cpp
auto future = client_->async_send_request(request);
```

<p>Future 代表未来可能获得的响应结果。</p>

<p>它不是一个自动创建的线程。</p>

<p>获取结果：</p>

```cpp
if (future.wait_for(std::chrono::seconds(2))
    == std::future_status::ready)
{
    auto response = future.get();
}
```

<p><code>wait()</code>、<code>get()</code> 在 Future 尚未完成时可能阻塞调用线程。</p>

### 8.4 Service Callback 内同步等待的风险

```cpp
void handle_request(...)
{
    auto future = client_->async_send_request(request);

    future.wait();

    auto result = future.get();
}
```

<p>如果 Server 和 Client 属于同一个 Mutually Exclusive Group：</p>

```text
Server Callback
    |
    v
占用 Group 执行权限
    |
    v
等待 Future
    |
    v
Client Response 需要同一 Group
    |
    v
无法获得执行权限
    |
    v
循环等待
```

<p>这可能形成 Callback Group Deadlock。</p>

<p>即使 Executor 还有空闲线程，也不能绕过同一 Group 的互斥约束。</p>

### 8.5 更推荐的异步方式

```cpp
void handle_request(...)
{
    client_->async_send_request(
        request,
        [this](Client::SharedFuture future)
        {
            auto result = future.get();

            process_result(result);
        }
    );

    // 当前 Callback 返回
}
```

<p>优势：</p>

<ul>
<li>不在当前 Callback 中同步等待。</li>
<li>释放当前 Group 的执行权限。</li>
<li>Executor 可以继续处理其他工作。</li>
</ul>

<p>注意：</p>

<ul>
<li>异步不等于自动创建线程。</li>
<li>必须保证 this 的生命周期。</li>
<li>必须处理请求超时和失败。</li>
<li>异步回调访问共享数据时仍然需要同步保护。</li>
<li>如果 Service Response 需要等待底层操作完成，应设计异步业务状态机，不能直接丢弃原始请求上下文。</li>
<li>长时间任务可考虑 Action。</li>
</ul>

<hr/>

## 9. Deadlock 与并发问题

### 9.1 Mutex Deadlock

<p>资源：Mutex 锁。</p>

<p>典型场景：</p>

```text
Thread A：持有锁 A，等待锁 B
Thread B：持有锁 B，等待锁 A
```

<p>解决：</p>

<ul>
<li>统一加锁顺序。</li>
<li><code>std::scoped_lock</code>。</li>
<li>缩小临界区。</li>
<li>避免持锁期间执行同步等待。</li>
</ul>

### 9.2 Callback Group Deadlock

<p>资源：Callback Group 执行权限。</p>

<p>典型场景：</p>

```text
Server Callback
    |
    v
占用 Mutually Exclusive Group
    |
    v
同步等待 Client Future
    |
    v
Client Response 需要同一 Group
    |
    v
无法执行
```

<p>不需要显式使用 std::mutex，也可能发生。</p>

### 9.3 三类故障的区别

<table>
<thead>
<tr>
<th>故障</th>
<th>典型现象</th>
</tr>
</thead>
<tbody>
<tr>
<td>锁竞争</td>
<td>等待锁，最终能够获得</td>
</tr>
<tr>
<td>阻塞</td>
<td>当前线程暂时无法继续</td>
</tr>
<tr>
<td>死锁</td>
<td>执行流程形成无法解除的循环等待</td>
</tr>
</tbody>
</table>

<p>程序局部功能卡住，也可能是死锁，不一定整个进程停止。</p>

<p>没有使用业务 Mutex，不代表不存在 Callback Group 死锁。</p>

<hr/>

## 10. ROS 2 工程 Debug 方法

### 10.1 Callback 日志

<p>建议记录：</p>

<ul>
<li>Callback START。</li>
<li>Callback END。</li>
<li>Thread ID。</li>
<li>消息时间戳。</li>
<li>Callback 执行耗时。</li>
</ul>

```cpp
auto start = std::chrono::steady_clock::now();

// Callback 业务逻辑

auto end = std::chrono::steady_clock::now();

auto duration =
    std::chrono::duration_cast<
        std::chrono::microseconds
    >(end - start).count();
```

### 10.2 三种典型现象

<table>
<thead>
<tr>
<th>现象</th>
<th>优先怀疑</th>
</tr>
</thead>
<tbody>
<tr>
<td>没有 START</td>
<td>通信、Ready、Executor、Callback Group</td>
</tr>
<tr>
<td>有 START，没有 END</td>
<td>Future、Mutex、阻塞 I/O、耗时函数</td>
</tr>
<tr>
<td>START 和 END 都有，但间隔很大</td>
<td>业务计算、锁竞争、系统调度</td>
</tr>
</tbody>
</table>

<p>不能仅凭一种日志现象直接认定根因。</p>

### 10.3 线程信息

```cpp
std::this_thread::get_id()
```

<p>用于观察不同 Callback 的线程执行情况。</p>

<p>线程 ID 不代表 Callback Group 的归属。</p>

### 10.4 GDB 排查

```bash
gdb -p <PID>
```

```gdb
info threads
thread apply all bt
```

<p>重点观察：</p>

<ul>
<li><code>pthread_mutex_lock</code></li>
<li><code>std::future::wait</code></li>
<li>Executor 等待路径</li>
<li>Callback 业务函数</li>
<li>不同线程之间的资源等待关系</li>
</ul>

### 10.5 分层诊断

<p>当 Subscriber 已创建但 Callback 不执行：</p>

```text
1. Node 是否创建？
2. Subscription 是否有效？
3. Publisher / Subscriber 是否发现？
4. QoS 是否兼容？
5. 消息是否到达？
6. Subscription 是否 Ready？
7. Node / Callback Group 是否加入 Executor？
8. Executor 是否运行？
9. 是否有线程可用？
10. Callback 是否开始执行？
```

<p>当 Callback 延迟：</p>

```text
1. 消息发布时间
2. 消息到达时间
3. 实体 Ready 时间（如果能观测）
4. Callback START 时间
5. Callback END 时间
6. Mutex 等待时间
7. Executor 线程状态
```

<hr/>

## 11. 与 ros2_control 的知识连接

<p>典型控制循环：</p>

```text
read()
   |
   v
update()
   |
   v
write()
   |
   v
下一控制周期
```

<p>如果控制频率是 100Hz：</p>

<p>T = 10ms。</p>

<p>必须尽量保证控制周期内完成相应工作。</p>

<p>重要区别：</p>

<ul>
<li><code>controller_manager</code> 的控制循环有自己的执行架构。</li>
<li>不应简单等同于普通 ROS 2 Subscription Callback。</li>
<li><code>spin_some()</code> 不是 ros2_control 控制循环的通用标准组成部分。</li>
<li>不应随意在实时控制路径中执行耗时 Callback。</li>
<li>Callback 耗时、线程调度和硬件通信都可能影响实时性。</li>
</ul>

<p>关联知识：</p>

<ul>
<li>Executor 与线程调度。</li>
<li>Hardware Interface。</li>
<li>Controller Manager。</li>
<li>CAN-FD / EtherCAT。</li>
<li>实时性与周期超时。</li>
</ul>

<hr/>

## 12. 常见工程设计原则

<ol>
<li>默认优先使用 Mutually Exclusive Group。</li>
<li>只有明确需要并发时，再考虑 Reentrant。</li>
<li>不要为了使用多线程而使用多线程。</li>
<li>异步请求不等于线程安全。</li>
<li>所有共享变量都要明确读写者和保护机制。</li>
<li>缩短 Mutex 持有时间。</li>
<li>不要在持锁期间等待 Service。</li>
<li>避免在实时控制循环中执行不可控耗时操作。</li>
<li>不要仅凭 Topic 正常就认定 Callback 一定正常。</li>
<li>不要仅凭程序卡住就认定发生了死锁。</li>
<li>先收集证据，再判断根因。</li>
<li>修复后必须验证，而不只是看到日志恢复。</li>
</ol>

<hr/>

## 13. 调度语义自检

## 判定条件

<table><tr><th>待判定项</th><th>可用证据</th></tr><tr><td>工作就绪</td><td>实体有数据可取，或定时器到期</td></tr><tr><td>发生并发</td><td>两个回调的实际执行区间重叠</td></tr><tr><td>形成等待环</td><td>记录每个等待方占用的线程、回调组和所等条件</td></tr></table>

## 常见误判

<ol>
<li>创建 Subscription 不等于执行 Callback。</li>
<li>消息到达不等于 Callback 立即执行。</li>
<li>一个 Camera Callback 实例不会自动占用所有 Executor 线程。</li>
<li>MultiThreadedExecutor 不代表所有 Callback 自动并发。</li>
<li>Callback Group 不绑定固定线程。</li>
<li>不同 Callback Group 之间可以并发，但仍可能访问相同共享变量。</li>
<li>Reentrant 允许并发，不保证并发。</li>
<li>异步 API 后面使用 future.wait()，仍然可能阻塞。</li>
<li>不使用业务 Mutex，也可能发生 Callback Group 死锁。</li>
<li>程序部分功能卡住，不代表整个进程都死锁。</li>
</ol>

## 运行时检查

<ul>
<li>在 Ubuntu 24.04 上编译并运行最小 Executor 工程。</li>
<li>实际复现 Callback Group 死锁。</li>
<li>观察线程 ID 与执行区间。</li>
<li>使用 GDB 查看多线程调用栈。</li>
<li>比较同步与异步 Service 调用。</li>
<li>实际验证不同 Callback Group 的并发行为。</li>
<li>在真实机器人节点中分析 Callback 延迟。</li>
</ul>

<hr/>

## 14. 后续最值得做的实践

<p>不再安排大量新概念，优先完成三个实践：</p>

### 实验 A：Executor 基础

<p>创建一个 Node，包含两个 Subscription 和一个 Timer。</p>

<p>验证：</p>

<ul>
<li>SingleThreadedExecutor。</li>
<li>MultiThreadedExecutor。</li>
<li>不同 Callback Group。</li>
<li>START / END / Thread ID。</li>
</ul>

### 实验 B：Callback Group 死锁

<p>使用两个 Node：</p>

<ul>
<li>HandNode：Service Server + Service Client。</li>
<li>MotorNode：Service Server。</li>
</ul>

<p>对比：</p>

<ul>
<li>同组同步等待。</li>
<li>不同 Group 同步等待。</li>
<li>异步请求。</li>
</ul>

### 实验 C：真实工程迁移

<p>选择灵巧手项目中的一个节点：</p>

<ul>
<li>画出 Node 和实体关系。</li>
<li>找出 Executor。</li>
<li>找出 Callback Group。</li>
<li>找出共享变量。</li>
<li>找出可能阻塞的函数。</li>
<li>分析控制周期与通信执行路径。</li>
</ul>

<p>最终形成一份真实的 ROS 2 执行架构图。</p>

<hr/>

## 15. 最终记忆版

```text
Node
    = 功能组织单元

Subscription
    = 订阅消息并关联 Callback

Callback
    = 事件触发后执行的业务逻辑

Executor
    = 等待和调度 ROS 2 可执行工作

Wait Set
    = 帮助 Executor 感知实体是否 Ready

SingleThreadedExecutor
    = 一个执行线程

MultiThreadedExecutor
    = 多个执行线程，允许并发执行

Callback Group
    = 控制回调之间的执行约束

Mutually Exclusive
    = 同组同一时刻最多执行一个 Callback

Reentrant
    = 允许组内回调并发

Mutex
    = 保护共享数据

Future
    = 表示未来可能获得的结果

async_send_request()
    = 异步发起 Service 请求

future.wait()
    = 当前线程等待 Future

spin()
    = 持续等待和调度

spin_once()
    = 等待并尝试执行一次工作

spin_some()
    = 处理当前可执行的一批工作

Deadlock
    = 循环等待导致执行无法继续
```

<p><strong>最终核心模型：</strong></p>

<p>Executor 提供执行资源，Callback Group 控制执行约束，Callback 执行业务逻辑，Mutex 保护共享数据。</p>

<p>遇到问题时，沿着：</p>

```text
通信
  ↓
消息到达
  ↓
Ready
  ↓
Executor 调度
  ↓
Callback 执行
  ↓
业务逻辑
  ↓
共享数据与同步
```

<p>逐层排查。</p>

## 参考资料

<ol><li><a href="https://github.com/ros2/ros2_documentation/blob/jazzy/source/Concepts/Intermediate/About-Executors.rst">ROS 2 Jazzy · Executors</a>　wait set、线程与就绪工作项的调度语义</li><li><a href="https://github.com/ros2/ros2_documentation/blob/jazzy/source/How-To-Guides/Using-callback-groups.rst">ROS 2 Jazzy · Using Callback Groups</a>　互斥组、可重入组和同步等待的约束</li></ol>
