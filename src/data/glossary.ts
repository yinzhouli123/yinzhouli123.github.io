export interface GlossaryTerm {
  id: string;
  term: string;
  zh: string;
  category: 'ROS 2 执行' | '实时与控制' | '示范学习';
  definition: string;
  contrast?: string;
  relatedHref?: string;
  relatedLabel?: string;
}

export const GLOSSARY_TERMS: GlossaryTerm[] = [
  {
    id: 'executor',
    term: 'Executor',
    zh: '执行器',
    category: 'ROS 2 执行',
    definition: 'ROS 2 中负责从底层 Wait Set 轮询就绪实体（订阅、定时器、服务等）并把对应回调分派到执行线程的调度组件。',
    contrast: '不等于操作系统调度器：Executor 决定“把哪个回调交给哪个线程”，OS 决定“线程何时占用 CPU”。',
    relatedHref: '/articles/cpp-executor/',
    relatedLabel: 'C++ 与 ROS 2 Executor 手记',
  },
  {
    id: 'wait-set',
    term: 'Wait Set',
    zh: '等待集合',
    category: 'ROS 2 执行',
    definition: 'Executor 用来向中间件询问“当前哪些订阅、定时器或服务已有事件就绪”的集合快照。',
    contrast: '实体在 Wait Set 中变为 Ready，只表示“有工作可做”，并不等于回调已经开始执行。',
    relatedHref: '/articles/cpp-executor/',
    relatedLabel: 'C++ 与 ROS 2 Executor 手记',
  },
  {
    id: 'callback-group',
    term: 'Callback Group',
    zh: '回调组',
    category: 'ROS 2 执行',
    definition: 'ROS 2 用于约束同一组内多个回调能否并发执行的调度规则，分为互斥组（MutuallyExclusive）与可重入组（Reentrant）。',
    contrast: 'Callback Group 管的是“回调并发调度权限”，不是共享内存锁；保护共享数据结构仍需要 mutex 或无锁快照。',
    relatedHref: '/articles/cpp-executor/',
    relatedLabel: 'C++ 与 ROS 2 Executor 手记',
  },
  {
    id: 'ready-vs-running',
    term: 'Ready vs. Running',
    zh: '就绪与执行',
    category: 'ROS 2 执行',
    definition: 'Ready 表示消息到达或定时器到期、回调已具备触发条件；Running 表示已有执行线程真正进入该函数体。',
    contrast: '单线程 Executor 上，一个长耗时回调占用线程时，其他回调即使早已 Ready 也只能排队等待。',
    relatedHref: '/articles/cpp-executor/',
    relatedLabel: 'C++ 与 ROS 2 Executor 手记',
  },
  {
    id: 'blocking-vs-async',
    term: 'Blocking vs. Async',
    zh: '阻塞与异步',
    category: 'ROS 2 执行',
    definition: '阻塞指当前线程在等待结果期间无法推进其他工作；异步指发起请求后先返回，待结果就绪再通过回调或事件队列消费。',
    contrast: '在回调内对 Service Future 做阻塞等待，如果响应回调又落在同一个互斥回调组里，会直接形成回调组等待环（死锁）。',
    relatedHref: '/articles/cpp-executor/',
    relatedLabel: 'C++ 与 ROS 2 Executor 手记',
  },
  {
    id: 'measured-period',
    term: 'measured_period',
    zh: '实际控制周期',
    category: '实时与控制',
    definition: '相邻两轮控制循环实际启动时刻的间隔（sₖ − sₖ₋₁），用于反映控制节拍的真实稳定性与调度抖动。',
    contrast: '不同于单轮执行耗时（eₖ − sₖ）：仅在函数入口和出口打点只能量到执行耗时，抓不到启动延迟。',
    relatedHref: '/articles/ros2-control-architecture/#两拍时间线',
    relatedLabel: '用两拍时间线区分控制周期与执行耗时',
  },
  {
    id: 'observation-age',
    term: 'Observation Age',
    zh: '观测年龄',
    category: '实时与控制',
    definition: '控制循环真正消费某份传感器反馈的时刻，减去该帧在物理世界被采集的采样时刻。',
    contrast: '如果传输链路只记录主机接收时戳而丢失采集时戳，就会低估真实延迟，导致反馈看似“新鲜”实则过期。',
    relatedHref: '/handbooks/ros2-control-jazzy-cheatsheet/#状态快照契约',
    relatedLabel: '按状态快照契约核对采样时戳与反馈年龄',
  },
  {
    id: 'action-chunk',
    term: 'Action Chunk',
    zh: '动作序列块',
    category: '示范学习',
    definition: '策略模型在一次前向推理中连续预测出的未来多步末端目标序列，用于在高频控制中平滑衔接并摊薄推理延迟。',
    contrast: '推理耗时会导致序列开头几步在返回时已经过期，部署时需按目标时刻过滤过期动作并补排。',
    relatedHref: '/articles/umi/',
    relatedLabel: 'UMI 示范数据手记',
  },
  {
    id: 'anchor-pose',
    term: 'Anchor Pose (Tₐ)',
    zh: '位姿锚点',
    category: '示范学习',
    definition: '在 UMI 的 relative 模式下，取观测窗口末端最后一帧的末端位姿，作为整批历史观测与未来动作相对变换的统一基准坐标系。',
    contrast: '同一批动作目标都从同一个 Tₐ 出发（非逐项累加），解码时对每个相对目标左乘同一个 Tₐ。',
    relatedHref: '/articles/umi/',
    relatedLabel: 'UMI 示范数据手记',
  },
  {
    id: 'slerp',
    term: 'SLERP',
    zh: '球面线性插值',
    category: '示范学习',
    definition: '在三维旋转空间（四元数/SO(3)）中沿测地线以恒定角速度在两个朝向之间插值的方法，用于小数帧索引处对齐姿态数据。',
    contrast: '平移和夹爪宽度可以直接线性插值，但旋转若直接对欧拉角或矩阵元素做线性插值会破坏正交性或产生奇异。',
    relatedHref: '/articles/umi/',
    relatedLabel: 'UMI 示范数据手记',
  },
];
