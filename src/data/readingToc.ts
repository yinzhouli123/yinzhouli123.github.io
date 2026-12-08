// Published fragment IDs grouped by page. These headings stay in the article
// and inherit their chapter's navigation entry. New headings appear by default.
export const chapterDetails: Record<string, readonly string[]> = {
  'articles/cpp-executor': ['mutex-在实时控制中的三个风险'],
  'handbooks/canopen-canutils-cheatsheet': ['健康运行应看到'],
  'handbooks/docker': [
    '11-核心对象',
    '22-一个基础-dockerfile',
    '31-compose-的作用',
    '33-一个完整示例',
    '51-核心区别',
    '71-一个-ros-2-compose-示例',
    'step-1查看容器状态',
    'step-2查看日志',
    'step-3检查最终配置',
    'step-4进入容器',
    'step-5检查容器详细配置',
  ],
  'handbooks/ethercat-igh-cheatsheet': [
    '健康基线',
    '示例mapping--原始字节',
    '如何解释上述只读观察',
  ],
  'handbooks/integrated-control-stack-cheatsheet': [
    '同一时刻的正常状态向量',
    '正常停机',
  ],
  'articles/middleware': [
    '1-发现discovery',
    '2-端点匹配matching',
    '3-数据传输data-delivery',
    '4-应用处理application-processing',
  ],
  'handbooks/ros2-control-jazzy-cheatsheet': ['工程速查--状态与接口占用'],
};
