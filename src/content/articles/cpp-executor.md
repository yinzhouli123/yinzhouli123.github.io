---
title: "C++ 执行模型与 ROS 2 Executor"
summary: "从一条消息就绪到回调返回，沿线程、回调组和共享状态判断：等待发生在哪里，哪一条日志能把它区分出来？"
category: "ROS 2 执行"
date: "2026-12-07"
order: 1
readingTime: 10
search: {"sections": [{"heading": "执行链路总览", "aliases": ["回调不执行", "回调没触发", "订阅没有回调"]}, {"heading": "三个线程，为什么仍可能串行？", "aliases": ["回调延迟", "单线程", "回调排队"]}]}
---

回调 B 在第 5 ms 已经就绪，为什么到第 20 ms 还没开始？先找能执行它的线程，再看回调组和互斥锁各挡在哪一步。

创建 Subscription 时，节点登记消息类型、回调和所属回调组，并保留订阅对象。订阅端有数据可取时，Wait Set 可以报告实体就绪。要让已经登记的函数开始执行，还要有人驱动 Executor。若订阅对象提前析构、节点没有加入 Executor，或执行线程一直没有进入 spin，先查这条链路，再去改线程数。

## 执行链路总览

```mermaid
flowchart TB
    E["消息到达 / 定时器就绪"] --> W["WaitSet 发现就绪实体"]
    W --> G{"Callback Group 允许并发？"}
    G -->|允许且有空闲线程| C["Executor 线程取得执行机会"]
    G -->|组被占用或线程忙| P["保持就绪，等待执行机会"]
    C --> O["线程在 CPU 上运行回调"]
```

![单线程示例中，B 在 5 ms 就绪。A 交回线程前，B 至少要等 15 ms。](/figures/executor-timing.svg)

A 从 0 ms 占用唯一线程到 20 ms。B 在第 5 ms 就绪，光是等 A 交回线程，就已经过了 15 ms。若要从现场日志还原这个间隔，需要同时知道 B 何时就绪、何时进入回调。

## C++ 线程生命周期与常见陷阱

即使线程函数已经返回，`std::thread` 对象仍可能是 `joinable()`。析构前要 `join()` 或 `detach()`，否则会调用 `std::terminate()`。选择分离时，线程仍能继续运行，它引用的局部对象必须活到最后一次访问。

两条线程也可能争同一把互斥锁、同一颗 CPU 核或同一路 CAN I/O。下面用反馈快照看锁究竟占了多久。

## 互斥锁、快照模式与实时代价

保护跨线程共享状态（如电机反馈结构体）时，核心原则是**把硬件 I/O 和控制计算都挪到锁外，锁内只做极短的内存拷贝（Snapshot）**：

```cpp
struct MotorState {
  double position{0.0};
  double velocity{0.0};
  uint64_t timestamp_ns{0};
};

// 采集线程：I/O 在锁外，只锁结构体写入
MotorState new_state = read_hardware();
{
  std::lock_guard<std::mutex> lock(state_mutex);
  shared_state = new_state;
}

// 控制线程：只锁结构体拷贝，计算在锁外
MotorState local_state;
{
  std::lock_guard<std::mutex> lock(state_mutex);
  local_state = shared_state;
}
calculate_control(local_state);
```

### Mutex 在实时控制中的三个风险

- **优先级反转（Priority Inversion）**：高优先级控制线程等待低优先级 Worker 持有的锁，而低优先级 Worker 又被中优先级后台线程抢占；标准 `std::mutex` 不能假设自带优先级继承。
- **临界区过长**：若把 20 ms 的阻塞 I/O 放进锁内，这一段就横跨 500 Hz 主循环的 10 个计划周期；控制线程实际错过几拍取决于它何时到锁前。
- **最坏等待时间不可控**：实时系统关心的是最坏执行时间（WCET），而不是平均等待时间。

### `try_lock` 与数据新鲜度边界

实时读取时，锁可能正被采集线程占用。下面的 `try_lock` 示例有三个前提：

- 时间戳来自同一只单调时钟。
- 控制线程独占本地快照，首次采样前 `have_sample` 为 false。
- 共享标志 `sample_valid` 初始为 false。采集线程在锁内提交有效反馈时将它置为 true。

```cpp
{
  std::unique_lock<std::mutex> lock(state_mutex, std::try_to_lock);
  if (lock.owns_lock() && sample_valid) {
    last_valid_state = shared_state;
    have_sample = true;
  }
}
// 复用旧快照前必须检查数据年龄
if (!have_sample || now_ns < last_valid_state.timestamp_ns ||
    now_ns - last_valid_state.timestamp_ns > max_allowed_age_ns) {
  trigger_safe_stop();
  return;  // 本次控制计算到此结束
}
```

> [!WARNING]
> **`try_lock` 失败（跳过本轮更新）≠ 硬件读失败（`ERROR`）≠ 硬件超时**。跳过更新后若继续使用 `last_valid_state`，必须核对数据年龄（Freshness），超龄应降级或安全停机，不能盲目继续发控制指令。

### Atomic 与 Release / Acquire 语义

把 `position` 和 `velocity` 拆成两个独立的 `std::atomic<double>` 可以消除单字段的 Data Race，但**无法保证两个字段来自同一时刻的一致快照**。下面只发布一次，发布后写端不再修改 shared_data。例如初始化完成时的一次性通知，可以这样写：

```cpp
// 发布端
shared_data = 42;
ready.store(true, std::memory_order_release);

// 消费端
if (ready.load(std::memory_order_acquire)) {
  use(shared_data);  // 建立 happens-before 关系，但不使 shared_data 本身成为原子对象
}
```

若写端反复覆盖多字段，一枚 ready 标志无法保护读者还在使用的旧数据。应采用有明确读写所有权的缓冲或锁内整包复制。

## Executor、Wait Set 与 Callback Group

- **Wait Set**：Executor 向中间件询问“当前有哪些订阅、定时器、服务已就绪”的集合快照。
- **SingleThreadedExecutor**：同一 Executor 的回调共用一个工作线程；即使来自不同节点，一个慢回调也会拖住其他已就绪回调。
- **MultiThreadedExecutor**：拥有线程池，但回调能否并发仍受 **Callback Group** 约束：
  - `MutuallyExclusive`（默认）：同组内任意时刻最多只能有一个回调在执行。
  - `Reentrant`：允许同组回调并发或重入执行，共享数据必须自行加锁或使用无锁快照。

> [!TIP]
> **Callback Group 只管由 ROS 2 Executor 调度的回调，不管你自己起的 `std::thread`**（例如 `ros2_control` 的控制线程或独立硬件采集线程）。如果日志显示两个 `std::thread` 在争同一把 `state_mutex`，把它们“分到不同 Callback Group”是无效方案，真正需要改的是缩小临界区或换成无锁交接。

## 三个线程，为什么仍可能串行？

设相机回调从 0 ms 运行到 500 ms，电机回调在 10 ms 就绪。单线程时，电机至少等 490 ms。保持负载和到达时刻不变，将 Executor 的线程数改为 3。一次相机回调仍只占一个线程。若另外两个线程空闲，电机能否提前运行，取决于它能否取得回调组的执行权限。

**MutuallyExclusive 的互斥范围是同一个组实例。** 一个回调尚未返回时，该组内其他回调不能开始。一个节点中未显式分组的订阅和定时器通常使用节点的默认互斥组。因此只改线程数、保留原来的默认分组，常会看到与单线程相似的时序。

再加入一个耗时 1 ms 的定时器回调。设相机已开始，电机和定时器随后就绪，三者之间没有额外锁竞争。比较下列配置：

| 可用执行资源 | 回调分组 | 相机执行期间会发生什么 |
|---|---|---|
| 1 个执行线程 | 三个独立互斥组 | 电机和定时器都要等。组允许并发，但唯一线程尚未返回。 |
| 3 个执行线程 | 同一互斥组 | 两个空闲线程也不能接手同组工作。相机返回后，电机和定时器谁先执行仍取决于调度。 |
| 3 个执行线程 | 相机单独一组；电机与定时器共用另一互斥组 | 电机和定时器中可以有一个与相机重叠执行；两者彼此串行。 |
| 3 个执行线程 | 三个独立互斥组 | 三者具备同时推进的条件。各组内部仍然互斥。 |

这也解释了为什么不必为了让两个回调重叠执行，就把它们都设为 `Reentrant`。**两个独立的互斥组**已经允许跨组并发，同时还能防止各组回调重入。需要允许同一组内多个回调、甚至同一回调的多个实例并发时，才需要考虑可重入组及相应的数据同步。

## 分组要落实到订阅和定时器

下面摘出节点初始化中与分组直接相关的几行。相机订阅通过 `SubscriptionOptions` 指定组；定时器在创建时直接传入组。两组都保存在节点成员中，生命周期覆盖对应回调。

```cpp
camera_group_ = create_callback_group(rclcpp::CallbackGroupType::MutuallyExclusive);
timer_group_  = create_callback_group(rclcpp::CallbackGroupType::MutuallyExclusive);

rclcpp::SubscriptionOptions options;
options.callback_group = camera_group_;
camera_sub_ = create_subscription<Image>("camera", 10, on_frame, options);
timer_ = create_wall_timer(std::chrono::milliseconds(10), on_tick, timer_group_);
```

这里的 `Image`、`on_frame` 和 `on_tick` 分别代表节点已有的消息类型和回调。若只创建组，却没有在创建订阅时传入 `options`，该订阅仍会使用默认组。组也没有固定绑定到某条工作线程；同一订阅前后两次调用可以由不同线程承担。

分组解决了调度问题，也可能暴露原先被串行执行掩盖的数据竞争。例如，相机回调写入 `latest_pose`，定时器读取它。拆组后读写可能重叠，需要双方遵守同一同步协议。采用互斥锁时，可以在锁内复制所需状态，再在锁外计算，避免整个图像处理过程都占着锁。

## 用执行区间验证并发

记录每次回调的名称、线程 ID、进入和退出时刻。各时间戳使用同一单调时钟。下面是一组用于说明判据的示意记录：

| 回调 | 线程 | 进入 | 退出 |
|---|---|---:|---:|
| Camera | T1 | 0 ms | 500 ms |
| Motor | T2 | 12 ms | 14 ms |
| Timer | T2 | 15 ms | 16 ms |

Motor 和 Timer 都落在 Camera 的执行区间内，说明它们分别与 Camera 有过重叠；Motor 与 Timer 的两个区间没有重叠。由此可以确认**这一轮发生了什么**。仅凭这一轮，还不能确定 Motor 和 Timer 是否同组：即使分属不同组，也可能先后由 T2 执行。执行区间重叠也不足以证明两个线程始终在不同 CPU 核上并行运行。

排查时每次只改一个条件。固定线程数、任务负载和输入，先比较同组与分组时的执行区间；再保持分组不变，比较单线程与多线程。如果回调已经进入却迟迟不能完成，应在等锁或同步等待前后再加时间戳，把**等 Executor 调度**与**回调内部等待**分开测量。

## Service Future 与两类死锁区分

| 死锁类型 | 触发条件 | 是否需要多线程 | 典型现象与解法 |
| :--- | :--- | :--- | :--- |
| **Callback Group 死锁** | 回调 A 内部同步 `future.wait()`，而 Service 响应回调又落在同一个 `MutuallyExclusive` 组内 | 不需要（即使 `MultiThreadedExecutor` 有空闲线程也会卡死） | 回调 A 占住组权限不放，响应回调永远拿不到组权限；解法：改为异步回调或在有空闲工作线程的多线程 Executor 中把 Client 放到独立 Callback Group |
| **Mutex 死锁** | 线程 A 持锁 1 等锁 2，线程 B 持锁 2 等锁 1 | 需要至少两个并发执行流 | 形成锁获取环路；解法：统一加锁顺序、使用 `std::scoped_lock` 或减少持锁范围 |

单线程 Executor 中，把 Client 挪到另一组仍然没有第二条线程来接响应。回调应交还执行权，再由异步完成路径处理结果。

同一个互斥组可以约束组内两个回调。若写反馈的是独立设备线程，节点的默认组无法约束它。先列出读者和写者，再检查双方是否遵守同一套快照协议。

## 怎样驱动下一次回调

持续运行节点时，`spin()` 反复等待并分派就绪工作。`spin_once(timeout)` 至多执行一个工作项，timeout 限制等工作就绪的时间。一旦进入回调，慢函数仍会占住执行线程。`spin_some()` 适用于主动轮询已有工作，调用间隔也会进入回调的等待时间。把它塞进硬件控制循环，会把回调耗时一起算进这一拍。

例如服务端已经打印“返回响应”，发请求的回调仍卡在等待处。沿请求编号去看客户端的完成路径：它需要哪一个 Executor、哪一组权限、哪一条空闲线程？如果等待者和完成者同属一个互斥组，发送请求后先返回，才有机会解除这条等待关系。这里是按执行条件推演，现场仍要记录同一次请求的进入、返回和完成时刻。

## 工程排查顺序

1. **先打线程 ID 与单调时钟**：用 `std::this_thread::get_id()` 与 `std::chrono::steady_clock` 记录回调入口、取锁前、取锁后、出口四个时间戳。
   这四个点都在回调内部。要量入口以前等了多久，还要取得同一条消息的接收侧到达记录，并核对两组时戳可直接比较。
2. **区分三类慢因**：
   - 到达时刻就晚 → 查发布端与 DDS 中间件；
   - 到达正常但入口晚 → 对照线程占用、回调组与调度记录，定位等待发生在哪一层；
   - 取锁前到取锁后间隔长 → 查哪条线程持锁时间过长。

[Jazzy · Executor 的线程与回调组](https://docs.ros.org/en/jazzy/Concepts/Intermediate/About-Executors.html)

沿这条线程边界继续读[ros2_control 源码解析](/articles/ros2-control-architecture/)：管理请求交给 Executor 以后，驱动硬件的周期线程怎样取得下一次执行机会？
