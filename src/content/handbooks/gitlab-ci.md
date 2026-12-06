---
title: "GitLab CI、Runner 与跨架构构建"
summary: "流水线卡在 pending，或构建成功却跑不起来？分别查 Runner 标签、needs 和 artifacts，再核对镜像平台与 ELF 架构。"
category: "构建与部署"
date: "2026-12-04"
order: 14
readingTime: 5
shortTitle: "GitLab CI 与跨架构构建"
spineColor: "#7a6a53"
lookup: {"task": "测试任务成功，实际跑了哪些用例？", "section": "最小依赖示例", "checks": [{"key": "ctest --test-dir build -N", "reading": "在测试 job 中列出用例，与预期名称逐项核对。先确认该 job 已下载构建产物。"}, {"key": "--no-tests=error", "reading": "CTest 3.22 的测试命令加上此选项后，零个测试会返回非零退出码。"}]}
---

## Pipeline 与 job

<p>stage 描述阶段，job 是调度单位。先看 rules 判断 job 是否会加入 pipeline，再用 needs 画出依赖关系。两个 job 的依赖都满足时，实际并发仍取决于符合标签的 Runner 及空闲并发槽位。</p>

## 调度与数据传递

读一条 build → test 依赖时，先看任务停在哪一步。Pipeline 里没有 test，先检查创建规则；test 尚在等待 build 时，检查 needs 指向的任务；状态已是 pending 时，检查符合全部 tags 的 Runner 是否在线、有空闲槽位；test 已运行却找不到二进制，则沿 build 的产物路径和 test 的下载目录追踪。看到 test 的脚本日志，才能判断它已经获得执行环境。

<table>
<thead>
<tr>
<th>关键字</th>
<th>核查问题</th>
</tr>
</thead>
<tbody>
<tr>
<td>rules</td>
<td>当前分支和触发条件下，是否创建这个 job？</td>
</tr>
<tr>
<td>needs</td>
<td>哪些上游 job 完成后可以开始？</td>
</tr>
<tr>
<td>tags</td>
<td>哪些 Runner 具备接单资格？</td>
</tr>
<tr>
<td>artifacts</td>
<td>测试或部署需要取走哪份构建产物？</td>
</tr>
<tr>
<td>cache</td>
<td>哪些可重建的文件值得跨任务复用以节省时间？</td>
</tr>
</tbody>
</table>

## 最小依赖示例

```yaml
stages: [build, test]
build_core:
  stage: build
  script: ["cmake -S . -B build", "cmake --build build"]
  artifacts:
    paths: [build/]
test_core:
  stage: test
  needs: [build_core]
  script: ["ctest --test-dir build --output-on-failure --no-tests=error"]
```

示例使用 CTest 3.22，项目已注册测试。`test_core` 要在自己的工作目录里拿到 `build_core` 生成的 `build/`，才能运行这些用例。

1. **构建端**　`artifacts.paths` 指定 Runner 应上传的目录。删掉产物声明，任务间的依赖仍可满足，目录却不会通过这条路径交付。
2. **测试端**　本例的 `needs` 会等待构建并下载其产物。若设置 `artifacts: false`，Runner 会跳过下载。检查产物是否过期，以及测试环境的工具、路径和二进制架构能否复用该目录。
3. **用例数**　先用 `ctest --test-dir build -N` 核对预期用例。实际测试时，`--no-tests=error` 让零用例以非零状态退出。

## 架构名称对照

<table>
<thead>
<tr>
<th>软件包或平台</th>
<th>常见系统标识</th>
<th>含义</th>
</tr>
</thead>
<tbody>
<tr>
<td>amd64</td>
<td>x86_64</td>
<td>64 位 x86</td>
</tr>
<tr>
<td>arm64</td>
<td>aarch64</td>
<td>64 位 ARM</td>
</tr>
</tbody>
</table>

## 宿主、镜像与二进制

x86_64 Runner 上的交叉编译器可以生成 arm64 程序。构建成功后若仍在这个 Runner 上运行测试，主机还需能执行目标指令集，或具备模拟支持。依次核对宿主、镜像和 ELF；即使架构相符，目标环境缺少动态加载器也会启动失败。

<span id="检查命令"></span>

```bash
uname -m  # 当前执行环境报告的机器架构
docker image inspect --format '{{.Os}}/{{.Architecture}}' IMAGE  # 镜像声明的系统与平台
file PATH_TO_BINARY  # 构建产物的实际文件类型和目标架构
readelf -l PATH_TO_BINARY | grep interpreter  # 动态链接 ELF 的加载器路径
```

<p>若三者不同，先确认是原生执行、交叉编译还是模拟执行，再解释构建通过与目标机运行之间的差异。</p>

## 多架构镜像与模拟执行

<p>同一标签可关联多个平台的 manifest。用 docker buildx imagetools inspect IMAGE 查看远端标签列出的平台，再用本地 image inspect 核对拉取结果。拉取镜像时，客户端按平台选择具体镜像；若标签只包含 amd64 版本，在 arm64 宿主上强制选择该版本还需要可用的模拟执行支持。平台选择本身不会将已有二进制重新编译成另一种架构。</p>

## 交叉编译的角色

<table>
<thead>
<tr>
<th>角色</th>
<th>x86 工作站生成 ARM64 程序的例子</th>
</tr>
</thead>
<tbody>
<tr>
<td>构建环境</td>
<td>x86_64 Linux</td>
</tr>
<tr>
<td>编译器</td>
<td>面向 AArch64 的交叉工具链</td>
</tr>
<tr>
<td>目标依赖</td>
<td>ARM64 sysroot、头文件与链接库</td>
</tr>
<tr>
<td>产物验收</td>
<td>检查 ELF 架构、动态加载器与依赖后，在目标环境验证</td>
</tr>
</tbody>
</table>

<p>在 Runner 上测试通过，只证明该次测试所在的执行环境。验收目标平台时，还需记录选择的镜像平台、目标程序架构及目标端运行结果。</p>

回看一个绿色 job，还要追到测试记录：

<section class="takeaway" aria-labelledby="takeaways" id="takeaway">

## Takeaways

- 调度问题看 job 是否创建、依赖是否完成，以及匹配 tags 的 Runner 是否有空位。
- 产物传递看 test 工作目录内实际取得的文件，核对其架构与解释器路径。
- 测试通过时记录执行平台与用例数；交叉构建或模拟执行之后，目标机运行仍需单独验证。

</section>

## 参考资料

<ol><li><a href="https://docs.gitlab.com/ci/yaml/">GitLab · CI/CD YAML syntax</a>　job 依赖、产物传递与 tags 配置</li><li><a href="https://docs.gitlab.com/ci/runners/">GitLab · Runners</a>　执行器、Runner 类型与调度条件</li><li><a href="https://cmake.org/cmake/help/v3.22/manual/ctest.1.html">CTest 3.22 · 测试枚举与无测试时的退出状态</a></li></ol>
