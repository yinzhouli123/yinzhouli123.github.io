---
title: "C++ 执行模型与 ROS2 Executor"
summary: "从 C++ 线程、Mutex 快照与 try_lock 出发，理清 ROS2 Wait Set、Executor、Callback Group 与两类死锁边界。"
category: "ROS2 执行"
date: "2026-12-06"
order: 2
readingTime: 5
---

回调 B 在第 5 ms 已经就绪，为什么到第 20 ms 还没开始？先找能执行它的线程，再看回调组和互斥锁各挡在哪一步。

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
> **Callback Group 只管由 ROS2 Executor 调度的回调，不管你自己起的 `std::thread`**（例如 `ros2_control` 的控制线程或独立硬件采集线程）。如果日志显示两个 `std::thread` 在争同一把 `state_mutex`，把它们“分到不同 Callback Group”是无效方案，真正需要改的是缩小临界区或换成无锁交接。

## Service Future 与两类死锁区分

| 死锁类型 | 触发条件 | 是否需要多线程 | 典型现象与解法 |
| :--- | :--- | :--- | :--- |
| **Callback Group 死锁** | 回调 A 内部同步 `future.wait()`，而 Service 响应回调又落在同一个 `MutuallyExclusive` 组内 | 不需要（即使 `MultiThreadedExecutor` 有空闲线程也会卡死） | 回调 A 占住组权限不放，响应回调永远拿不到组权限；解法：改为异步回调或在有空闲工作线程的多线程 Executor 中把 Client 放到独立 Callback Group |
| **Mutex 死锁** | 线程 A 持锁 1 等锁 2，线程 B 持锁 2 等锁 1 | 需要至少两个并发执行流 | 形成锁获取环路；解法：统一加锁顺序、使用 `std::scoped_lock` 或减少持锁范围 |

单线程 Executor 中，把 Client 挪到另一组仍然没有第二条线程来接响应。回调应交还执行权，再由异步完成路径处理结果。

## 工程排查顺序

1. **先打线程 ID 与单调时钟**：用 `std::this_thread::get_id()` 与 `std::chrono::steady_clock` 记录回调入口、取锁前、取锁后、出口四个时间戳。
2. **区分三类慢因**：
   - 到达时刻就晚 → 查发布端与 DDS 中间件；
   - 到达正常但入口晚 → 对照线程占用、回调组与调度记录，定位等待发生在哪一层；
   - 取锁前到取锁后间隔长 → 查哪条线程持锁时间过长。

[Jazzy · Executor 的线程与回调组](https://docs.ros.org/en/jazzy/Concepts/Intermediate/About-Executors.html)
