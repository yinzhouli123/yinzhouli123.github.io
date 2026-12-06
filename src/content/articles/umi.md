---
title: "UMI 示范数据：观测对齐、动作标签与位姿锚点"
summary: "从手持夹具轨迹构造末端动作标签：图像帧索引决定取哪段轨迹，观测窗口末端的位姿决定这段轨迹用哪个坐标系表达。"
category: "示范学习"
date: "2026-12-04"
order: 1
readingTime: 4
---

夹具碰到杯柄的那一帧，模型看到了什么，接下来又该学哪一步？沿帧索引去取示范，再把取到的目标换到夹具坐标系里。

## 样本构成

拿杯柄的一段示范包含相机图像、夹具位姿和开口宽度。相机拍到杯柄时，可以沿示范轨迹取出接下来夹具靠近、闭合、抬起的过程。这里提供监督信号的是夹具的运动；部署到机械臂后，末端目标才交由机器人的控制系统跟踪。

一个样本围绕帧索引 `i` 构造。图像历史以这一帧结尾，动作序列从索引 `i` 开始并向后取样。因此首个动作可以与当前图像对应，后续动作覆盖示范中的未来轨迹。

## 训练采样与部署时序

**训练时按帧索引取样。** 在固定版本的 UMI 配置中，图像历史长 2 帧，取样步长为 3。设当前索引为 30，且窗口位于片段内部，图像输入取第 27、30 帧；动作标签依次取第 30、33、36 帧，共取 16 项，最后一项的索引是 30 + 15 × 3 = 75（假设片段足够长）。步长的单位是原始数据帧；若源数据频率为 f Hz，相邻样本相隔 3/f 秒。

末端位姿和夹爪宽度可分别配置 `latency_steps`。采样器在历史索引上加上相应偏移，小数索引处对位置和宽度做线性插值，对旋转做球面线性插值（SLERP）。图像的偏移必须为零。该版本配置文件中的 `dataset_frequeny` 字段按源码拼写，其值为 0，因此按延迟差乘此值计算出的偏移也是 0。具体实验应以实际生效的配置为准。因此第 27、30 帧的选择只需要已对齐的数据集索引。部署时还要看动作目标是否过期，两处“对齐”回答的是不同的问题。

**部署时按目标时刻调度。** 推理需要时间，模型返回时，动作序列的开头可能已经过期。`eval_real.py` 从最后一个观测时戳出发，按控制步长 dt 为从 0 编号的第 k 个目标分配时刻 tₖ = t_obs + k·dt。因此 k = 0 对应观测时刻本身。推理返回时它已经过期，正常分支只提交晚于“当前时间 + 10 ms 执行余量”的目标。若整段都错过，脚本保留最后一个目标，并把它重新安排到控制时间网格上。10 ms 是此脚本的取值。

## 末帧位姿与动作表示

在配置的 `relative` 模式下，每只机械臂的锚点 Tₐ 取自其观测位姿序列最后一项 `pose_mat[-1]`。这里的“末帧”指经过采样和对齐的低维观测窗口末端。观测历史和动作标签都以它为基准：历史中的位姿 Tⱼ 编码成 Tₐ⁻¹Tⱼ，动作目标 Tₖ 编码成 Tₐ⁻¹Tₖ。末次观测与自身做相对变换，结果为单位位姿。

解码同一批动作时，对每个相对目标左乘同一个 Tₐ。沿单轴看，若末帧位置为 10 cm，三个目标偏移为 +1、+2、+3 cm，解码后分别是 11、12、13 cm。重新取得观测并生成下一批动作时，才使用新窗口的末帧作为锚点。

![沿同一轴，从 10 cm 的锚点分别量出三个目标。第三个目标在 13 cm。](/figures/chunk-anchor.svg)

单臂的每个动作有 10 个分量：3 个相对平移分量、6 个旋转表示分量，以及 1 个夹爪开口宽度。6D 表示描述三维朝向；开口宽度直接取自该步的示范动作，保留其绝对值。

## 单轴编码核查

下面的纯 Python 片段核查固定锚点的平移分量。上图用三个非零偏移说明解码。本例让第一个目标恰好等于末帧位置，因此它的相对平移为零。历史与动作共用同一个末帧位置，夹爪宽度单独传递。数值是构造的输入，单位为厘米。

```python
history = [9, 10]
targets = [10, 12, 13]
widths = [4, 3, 2]
anchor = history[-1]
relative_history = [x - anchor for x in history]
actions = [(x - anchor, w) for x, w in zip(targets, widths)]
assert relative_history == [-1, 0]
assert actions == [(0, 4), (2, 3), (3, 2)]
assert [anchor + dx for dx, _ in actions] == targets
```

另一次源码核查覆盖了锚点朝向发生变化的情形。将锚点绕 z 轴旋转 90°，目标沿世界坐标的 +y 偏移 2 个长度单位。调用固定版本的 `convert_pose_mat_rep` 后，局部平移为 (2, 0, 0)；再调用逆向转换，恢复了原目标位姿。这个结果解释了为什么只将两个世界坐标位置相减，不足以得到夹具局部坐标中的位移。两次核查均使用构造数据。

## 参考资料

- [UMI 论文与项目材料](https://umi-gripper.github.io/)
- [任务配置 · umi.yaml](https://github.com/real-stanford/universal_manipulation_interface/blob/d095ba9590df789df5189eea5ee7e431689038a6/diffusion_policy/config/task/umi.yaml)
- [帧索引与插值 · SequenceSampler](https://github.com/real-stanford/universal_manipulation_interface/blob/d095ba9590df789df5189eea5ee7e431689038a6/diffusion_policy/common/sampler.py#L129-L200)
- [观测与动作编码 · UmiDataset](https://github.com/real-stanford/universal_manipulation_interface/blob/d095ba9590df789df5189eea5ee7e431689038a6/diffusion_policy/dataset/umi_dataset.py#L335-L368)
- [relative 与 delta 变换](https://github.com/real-stanford/universal_manipulation_interface/blob/d095ba9590df789df5189eea5ee7e431689038a6/diffusion_policy/common/pose_repr_util.py)
- [部署时的动作筛选与补排](https://github.com/real-stanford/universal_manipulation_interface/blob/d095ba9590df789df5189eea5ee7e431689038a6/eval_real.py#L503-L519)
