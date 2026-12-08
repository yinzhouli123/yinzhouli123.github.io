---
title: "Docker 与 Docker Compose"
summary: "在 Ubuntu 24.04 的 ROS 2 开发环境中，从 Dockerfile 构建输入查到 Compose 服务的挂载、更新、运行日志和故障现场。"
category: "构建与部署"
date: "2026-12-04"
order: 13
readingTime: 22
search: {"sections": [{"heading": "6.1 Volume 与 bind 挂载：文件为什么看不见？", "aliases": ["文件不可见", "看不到文件", "容器里没有文件", "挂载目录是空的", "容器目录为空", "镜像文件消失"]}], "keywords": "Dockerfile 镜像 容器 docker compose config bind mount"}
shortTitle: "Docker 与 Compose"
spineColor: "#7a6a53"
lookup: {"task": "容器里看不见镜像自带的文件？", "section": "6.1 Volume 与 bind 挂载：文件为什么看不见？", "checks": [{"key": "docker compose ps", "reading": "找到该服务对应的运行容器，再执行 docker inspect <容器名> 查看 Mounts。"}, {"key": "Type / Source / Destination", "reading": "bind 挂到同一路径时，空源目录也会遮住镜像内容。远程 daemon 的 Source 要到 daemon 所在主机核对。"}]}
---

<span id="section-1"></span>

## 1. Docker 核心概念

<span id="section-2"></span>

### 1.1 核心对象

<table>
<thead>
<tr>
<th>概念</th>
<th>含义</th>
<th>类比</th>
</tr>
</thead>
<tbody>
<tr>
<td>Dockerfile</td>
<td>描述如何构建镜像</td>
<td>源代码 / 构建脚本</td>
</tr>
<tr>
<td>Image</td>
<td>镜像，包含程序、依赖和文件系统</td>
<td>编译产物 + 运行环境</td>
</tr>
<tr>
<td>Container</td>
<td>镜像运行起来后的实例</td>
<td>运行中的进程环境</td>
</tr>
<tr>
<td>Volume</td>
<td>数据持久化或目录挂载</td>
<td>外部存储</td>
</tr>
<tr>
<td>Network</td>
<td>容器之间的网络连接</td>
<td>虚拟网络</td>
</tr>
<tr>
<td>Compose</td>
<td>定义和管理多容器服务</td>
<td>多进程部署配置</td>
</tr>
</tbody>
</table>

![同一镜像可以启动多个容器。](/figures/docker-build.svg)

![三个服务分别使用各自的容器。](/figures/docker-services.svg)

<span id="section-3"></span>

### 1.2 Dockerfile 与 Compose 的职责

<ul>
<li>Dockerfile：解决环境怎么构建。</li>
<li>compose.yml：解决容器怎么运行、如何连接、挂载什么数据。</li>
</ul>

<p>记忆：</p>

<p><strong>Dockerfile = Build-time；Compose = Runtime。</strong></p>

<span id="section-4"></span>

<span id="11-能力验收清单"></span>
<span id="dockerfile"></span>
<span id="section-53"></span>
<span id="section-54"></span>

## 2. Dockerfile 常用指令

<span id="section-5"></span>

### 2.1 高频指令速查

<table>
<thead>
<tr>
<th>指令</th>
<th>作用</th>
<th>执行阶段</th>
</tr>
</thead>
<tbody>
<tr>
<td>FROM</td>
<td>指定基础镜像</td>
<td>Build</td>
</tr>
<tr>
<td>RUN</td>
<td>执行构建命令</td>
<td>Build</td>
</tr>
<tr>
<td>WORKDIR</td>
<td>设置工作目录</td>
<td>Build</td>
</tr>
<tr>
<td>COPY</td>
<td>复制文件到镜像</td>
<td>Build</td>
</tr>
<tr>
<td>ADD</td>
<td>复制文件，也支持额外功能</td>
<td>Build</td>
</tr>
<tr>
<td>ARG</td>
<td>定义构建参数</td>
<td>Build</td>
</tr>
<tr>
<td>ENV</td>
<td>设置环境变量</td>
<td>Build / Runtime</td>
</tr>
<tr>
<td>EXPOSE</td>
<td>声明容器预期使用的端口</td>
<td>Image metadata</td>
</tr>
<tr>
<td>USER</td>
<td>指定运行用户</td>
<td>Build / Runtime</td>
</tr>
<tr>
<td>ENTRYPOINT</td>
<td>设置主要启动程序</td>
<td>Runtime</td>
</tr>
<tr>
<td>CMD</td>
<td>设置默认启动命令或参数</td>
<td>Runtime</td>
</tr>
</tbody>
</table>

<span id="section-6"></span>

### 2.2 一个基础 Dockerfile

```dockerfile
# 以 Ubuntu 24.04 为基础镜像
FROM ubuntu:24.04

# 同一层更新索引、安装依赖并清除索引
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl git vim && \
    rm -rf /var/lib/apt/lists/*

# 后续相对路径从 /workspace 起算
WORKDIR /workspace

# 将构建上下文复制到当前工作目录
COPY . .

# 容器继承此默认值，运行时可覆盖
ENV ROBOT_NAME=panda

# 启动时默认执行 bash
CMD ["bash"]
```

<span id="section-7"></span>

### 2.3 RUN、CMD、ENTRYPOINT 的区别

#### RUN：构建时执行

```dockerfile
RUN apt-get update
RUN apt-get install -y vim
```

<p>构建镜像时，docker build 执行 Dockerfile 中的 RUN 指令。</p>

![RUN 在构建时执行，CMD 留到容器启动时使用。](/figures/docker-instructions.svg)

#### CMD：容器默认启动命令

```dockerfile
CMD ["python3", "main.py"]
```

<p>本例用 docker run 启动容器时，容器执行 CMD 指定的默认命令。</p>

<p>如果通过 <code>docker run image bash</code> 指定了其他命令，默认 CMD 会被覆盖。</p>

#### ENTRYPOINT：容器的主要执行程序

```dockerfile
ENTRYPOINT ["ros2", "run", "my_pkg", "my_node"]

CMD ["--ros-args"]
```

<p>默认执行：</p>

```bash
ros2 run my_pkg my_node --ros-args
```

<p>如果执行：</p>

```bash
docker run my_image --help
```

<p>则相当于：</p>

```bash
ros2 run my_pkg my_node --help
```

<p>因为参数替换了默认 CMD。</p>

#### 记忆口诀

**RUN** 安排构建步骤，**ENTRYPOINT** 指定入口程序，**CMD** 提供默认命令或参数。

<p>Compose 中：</p>

```yaml
command: python3 debug.py
```

<p>默认会覆盖 Dockerfile 的 CMD。</p>

```yaml
entrypoint: ["python3"]
```

<p>则会覆盖 Dockerfile 的 ENTRYPOINT。</p>

<span id="section-8"></span>

### 2.4 ARG 和 ENV

```dockerfile
ARG ROS_DISTRO=jazzy
ENV ROS_DOMAIN_ID=20
```

<p>区别：</p>

<ul>
<li>ARG：构建时使用的参数，不会自动作为容器运行时环境变量保留。</li>
<li>ENV：设置镜像环境变量，容器运行时默认可以读取。</li>
</ul>

<p>构建时传入 ARG：</p>

```bash
docker build --build-arg ROS_DISTRO=jazzy -t robot:v1 .
```

<p>注意：不要把密码、Token 等秘密信息直接写入 ARG 或 ENV，应使用 BuildKit secrets 等安全机制。</p>

<span id="section-9"></span>

### 2.5 Dockerfile Layer 与 Build Cache

<p>每条主要构建指令会形成构建缓存边界。</p>

<p>例如：</p>

```dockerfile
FROM python:3.12

WORKDIR /app

COPY requirements.txt .

RUN pip install -r requirements.txt

COPY . .
```

<p>如果只修改 main.py：</p>

![只改 main.py 时，依赖安装层仍可复用。](/figures/docker-cache.svg)

<p>核心原则：</p>

<p><strong>变化少的内容放前面，变化频繁的内容放后面。</strong></p>

<p>不推荐：</p>

```dockerfile
COPY . .
RUN pip install -r requirements.txt
```

<p>因为修改一个源文件就可能导致依赖安装步骤重新执行。</p>

<span id="section-10"></span>

### 2.6 .dockerignore

<p>防止不需要的文件进入 build context。</p>

```dockerignore
.git
build
install
log
*.bag
*.db3
__pycache__
*.pyc
```

<p>对于 ROS 2 workspace 尤其重要：</p>

<ul>
<li>不需要将旧 build/install/log 复制进镜像。</li>
<li>不需要将 Git 历史复制进镜像。</li>
<li>不要把大型 rosbag 无意间放进 build context。</li>
</ul>

<span id="section-11"></span>

### 2.7 COPY 与 Volume

设镜像里已有 `/app/config`，启动时将宿主机的空目录挂到同一路径。此时容器内看到的是空目录。

要判断镜像里是否原本就缺文件，用同一镜像分别在有挂载、无挂载两种条件下读取这个路径，再对照容器的 Mounts。

<p>COPY：</p>

```dockerfile
COPY config.yaml /app/config.yaml
```

<p>在构建镜像时复制文件。</p>

<p>Volume / Bind Mount：</p>

```yaml
volumes:
  - ./config:/app/config
```

<p>在运行容器时挂载目录。</p>

<p>区别：</p>

<table>
<thead>
<tr>
<th>对比</th>
<th>COPY</th>
<th>Bind Mount</th>
</tr>
</thead>
<tbody>
<tr>
<td>时机</td>
<td>Build-time</td>
<td>Runtime</td>
</tr>
<tr>
<td>数据来源</td>
<td>Build context</td>
<td>宿主机</td>
</tr>
<tr>
<td>宿主机修改后是否同步</td>
<td>不会自动同步</td>
<td>通常立即可见</td>
</tr>
<tr>
<td>适合用途</td>
<td>固定程序和资源</td>
<td>开发代码、配置、数据</td>
</tr>
</tbody>
</table>

![挂载生效后，/workspace 显示宿主机目录的内容。](/figures/docker-mount.svg)

<p>原本的 file_A 和 file_B 没有被删除，只是被挂载遮住了。</p>

<span id="section-12"></span>

<span id="docker-compose"></span>
<span id="section-55"></span>

## 3. Docker Compose

<span id="section-13"></span>

### 3.1 Compose 的作用

<p>用 YAML 描述容器如何运行。</p>

```yaml
services:
  robot:
    image: robot:v1

  database:
    image: postgres:16
```

<p>一个 Compose 项目可以管理多个服务、网络和数据卷。</p>

<p>现代 Compose 使用 Compose Specification，通常不需要再写旧式的 version: "3"。</p>

<span id="section-14"></span>

### 3.2 常用配置速查

<table>
<thead>
<tr>
<th>配置</th>
<th>作用</th>
</tr>
</thead>
<tbody>
<tr>
<td>services</td>
<td>定义服务</td>
</tr>
<tr>
<td>image</td>
<td>指定使用的镜像</td>
</tr>
<tr>
<td>build</td>
<td>指定构建配置</td>
</tr>
<tr>
<td>command</td>
<td>覆盖默认 CMD</td>
</tr>
<tr>
<td>entrypoint</td>
<td>覆盖默认 ENTRYPOINT</td>
</tr>
<tr>
<td>environment</td>
<td>设置容器环境变量</td>
</tr>
<tr>
<td>env_file</td>
<td>从文件导入环境变量</td>
</tr>
<tr>
<td>volumes</td>
<td>挂载目录或数据卷</td>
</tr>
<tr>
<td>ports</td>
<td>端口映射</td>
</tr>
<tr>
<td>network_mode</td>
<td>网络模式</td>
</tr>
<tr>
<td>networks</td>
<td>指定网络</td>
</tr>
<tr>
<td>depends_on</td>
<td>定义服务依赖关系</td>
</tr>
<tr>
<td>devices</td>
<td>映射宿主机设备</td>
</tr>
<tr>
<td>restart</td>
<td>配置重启策略</td>
</tr>
<tr>
<td>privileged</td>
<td>授予容器特权模式</td>
</tr>
<tr>
<td>healthcheck</td>
<td>定义健康检查</td>
</tr>
</tbody>
</table>

<span id="section-15"></span>

### 3.3 一个完整示例

```yaml
services:
  robot:  # 服务名，供 compose exec 使用
    build: .  # 以当前目录为构建上下文
    image: robot-dev:v1  # 为构建结果指定标签

    container_name: robot_container  # 固定容器名，适合单实例

    environment:  # 传给容器进程
      ROS_DOMAIN_ID: "20"
      RMW_IMPLEMENTATION: rmw_cyclonedds_cpp

    volumes:
      - ./src:/robot_ws/src  # 同步宿主机源码
      - ./config:/robot_ws/config:ro  # 配置目录只读

    network_mode: host  # Linux 上共享宿主机网络

    command: sleep infinity  # 覆盖 CMD，保持开发容器运行

    restart: unless-stopped  # 退出后重启，手动停止后保持停止
```

<p>运行 docker compose config，核对 robot 的镜像标签、展开后的挂载源和网络模式。配置中的服务名是 robot，实际容器名是 robot_container。</p>

<p>注意：depends_on 默认主要控制启动顺序，不等于依赖服务已经真正就绪；需要健康检查时，可以结合 healthcheck 和条件配置。</p>

<span id="section-16"></span>

### 3.4 environment 与 .env

<p>Compose：</p>

```yaml
services:
  robot:
    environment:
      ROS_DOMAIN_ID: "${ROS_DOMAIN_ID:-20}"
```

<p>项目目录下的 <code>.env</code>：</p>

```dotenv
ROS_DOMAIN_ID=30
```

<p>这里若 shell 没有设置 ROS_DOMAIN_ID，Compose 会把 .env 中的 30 填到 environment。先运行 <code>docker compose config</code> 看解析值，再在运行中的服务执行 <code>docker compose exec robot printenv ROS_DOMAIN_ID</code> 核对容器实际环境。</p>

<p>注意：</p>

<p><code>.env</code> 文件用于变量替换，并不意味着里面所有变量都会自动进入容器。需要通过 environment 或 env_file 显式传入。</p>

<span id="section-17"></span>

### 3.5 ports 与 EXPOSE

<p>Dockerfile：</p>

```dockerfile
EXPOSE 80
```

<p>只是声明容器预期使用的端口。</p>

<p>Compose：</p>

```yaml
ports:
  - "8080:80"
```

![宿主机 8080 端口转发到容器的 80 端口。](/figures/docker-ports.svg)

<span id="section-18"></span>

## 4. Docker 常用 CLI

<span id="section-19"></span>

### 4.1 查看 Docker 环境

```bash
docker version
docker info
docker system df
```

<span id="section-20"></span>

### 4.2 Image 管理

```bash
# 构建镜像
docker build -t robot:v1 .

# 不使用构建缓存
docker build --no-cache -t robot:v1 .

# 查看镜像
docker images

# 拉取镜像
docker pull robot:v1

# 推送镜像
docker push robot:v1

# 修改镜像 tag
docker tag robot:v1 robot:v2

# 删除镜像
docker rmi robot:v1

# 查看镜像详细信息
docker image inspect robot:v1
```

<span id="section-21"></span>

### 4.3 Container 管理

```bash
# 创建并运行
docker run --name robot robot:v1

# 后台运行
docker run -d --name robot robot:v1

# 交互式运行，退出后自动删除
docker run --rm -it ubuntu:24.04 bash

# 查看运行中的容器
docker ps

# 查看所有容器
docker ps -a

# 只输出容器 ID
docker ps -q

# 停止容器
docker stop robot

# 启动已停止容器
docker start robot

# 重启容器
docker restart robot

# 删除容器
docker rm robot

# 强制删除运行中的容器
docker rm -f robot
```

<span id="section-22"></span>

### 4.4 进入容器

```bash
docker exec -it robot bash
```

<p>参数：</p>

<ul>
<li>-i：保持标准输入。</li>
<li>-t：分配终端。</li>
</ul>

<p>注意：docker exec 要求目标容器正在运行。</p>

<p>Compose 环境更推荐：</p>

```bash
docker compose exec robot bash
```

<p>这里 robot 是 Compose service 名。</p>

<p>如果容器已经退出，可以临时启动调试容器：</p>

```bash
docker compose run --rm --entrypoint bash robot
```

<span id="section-23"></span>

### 4.5 日志与状态

```bash
# 查看日志
docker logs robot

# 持续查看日志
docker logs -f robot

# 最近 100 行
docker logs --tail 100 robot

# 最近 100 行并持续查看
docker logs --tail 100 -f robot

# 查看容器资源占用
docker stats

# 查看容器内进程
docker top robot

# 查看容器详细信息
docker inspect robot
```

<p>常用 inspect 信息：</p>

<ul>
<li>Config.Env</li>
<li>Config.Cmd</li>
<li>Config.Entrypoint</li>
<li>Mounts</li>
<li>NetworkSettings</li>
<li>Image</li>
</ul>

<p>查看实际使用的镜像 ID：</p>

```bash
docker inspect robot --format '{{.Image}}'
```

<span id="section-24"></span>

### 4.6 文件复制

```bash
# 容器复制到宿主机
docker cp robot:/workspace/log.txt ./

# 宿主机复制到容器
docker cp ./config.yaml robot:/workspace/
```

<span id="section-25"></span>

### 4.7 Docker Compose 常用命令

```bash
# 查看最终解析后的配置
docker compose config

# 构建镜像
docker compose build

# 构建并启动
docker compose up -d --build

# 启动
docker compose up -d

# 查看服务状态
docker compose ps

# 查看服务日志
docker compose logs robot

# 持续查看日志
docker compose logs -f robot

# 最近 100 行
docker compose logs --tail=100 robot  # 对照最近一次启动与退出前的报错

# 进入容器
docker compose exec robot bash

# 重启服务
docker compose restart robot

# 停止服务
docker compose stop

# 删除容器和网络
docker compose down

# 强制重新创建容器
docker compose up -d --force-recreate robot

# 拉取镜像
docker compose pull robot

# 查看服务镜像
docker compose images
```

<span id="section-26"></span>

### 4.8 清理与磁盘管理

```bash
# 查看磁盘使用
docker system df
```

以下会删除资源。先核对对象、依赖和备份，再单独选择所需命令。

```bash
# 清理停止的容器、未使用网络、悬空镜像及构建缓存
docker system prune

# 扩大上条命令的镜像删除范围至所有未被容器引用的镜像
docker system prune -a

# 默认清理未被容器引用的匿名本地卷
docker volume prune
```

<p>危险操作：</p>

```bash
docker compose down -v
```

<p>会额外删除项目声明的非外部命名卷及容器附着的匿名卷，可能导致数据库、地图、rosbag 等持久化数据丢失。</p>

<p>不要为了清理容器而习惯性使用它。</p>

<span id="section-27"></span>

## 5. 镜像与容器生命周期

<span id="section-28"></span>

### 5.1 核心区别

![stop 和 start 操作的是同一个容器。](/figures/docker-lifecycle.svg)

<ul>
<li>Image 是镜像。</li>
<li>Container 是镜像的运行实例。</li>
<li>容器退出不代表镜像消失。</li>
<li>删除容器不代表镜像消失。</li>
</ul>

<span id="section-29"></span>

### 5.2 最容易混淆的命令

<table>
<thead>
<tr>
<th>命令</th>
<th>作用</th>
</tr>
</thead>
<tbody>
<tr>
<td>docker pull</td>
<td>下载镜像</td>
</tr>
<tr>
<td>docker build</td>
<td>构建镜像</td>
</tr>
<tr>
<td>docker push</td>
<td>上传镜像</td>
</tr>
<tr>
<td>docker restart</td>
<td>重启现有容器</td>
</tr>
<tr>
<td>docker compose up</td>
<td>根据配置创建或启动服务</td>
</tr>
<tr>
<td>docker compose down</td>
<td>删除 Compose 容器和网络</td>
</tr>
<tr>
<td>docker compose up --force-recreate</td>
<td>强制重新创建容器</td>
</tr>
</tbody>
</table>

<p>核心原则：</p>

<p><strong>更新 Image 不等于更新 Container。</strong></p>

<span id="section-30"></span>

<span id="docker-cli"></span>
<span id="section-56"></span>

### 5.3 两种常见更新方式

更新前后各查一次运行容器的镜像 ID，再与目标镜像的 ID 对照。这里用 3.3 的服务名和镜像标签。服务必须已有容器。

```bash
docker inspect --format '{{.Image}}' "$(docker compose ps -q robot)"
docker image inspect --format '{{.Id}}' robot-dev:v1
```

#### 方式 A：本地修改 Dockerfile

```bash
docker compose build robot
docker compose up -d robot
```

<p>也可以：</p>

```bash
docker compose up -d --build robot
```

<p>适用于 Compose 配置包含 build 的场景。</p>

#### 方式 B：从镜像仓库拉取新版本

<p>先修改 Compose：</p>

```yaml
services:
  robot:
    image: registry.example.com/robot:v2
```

<p>然后：</p>

```bash
docker compose pull robot

docker compose up -d --force-recreate robot
```

![部署端拉取新版镜像后，重建容器才会切换版本。](/figures/docker-rollout.svg)

<p>注意：</p>

<ul>
<li>pull 不会自动替换运行中的容器。</li>
<li>restart 不会让旧容器自动使用新镜像。</li>
<li>force-recreate 本身不负责下载镜像。</li>
<li>先 pull 或 build，再重新创建容器。</li>
</ul>

<p>生产部署建议使用明确版本 tag，或固定 digest，避免 tag 指向发生变化导致难以追踪。</p>

<span id="section-31"></span>

## 6. Docker Volume、Network 与设备

<span id="section-32"></span>

<span id="61-volume-类型"></span>

### 6.1 Volume 与 bind 挂载：文件为什么看不见？

#### Bind Mount

```yaml
volumes:
  - ./src:/workspace/src
```

镜像构建时即便已有 `/workspace/src`，上面的挂载也会让容器改看宿主机的 `./src`。远程 daemon 使用它所在主机的源目录。

1. 用 `docker compose ps` 找到实际容器，再用 `docker inspect 容器名` 查看 Mounts 的 Type、Source 和 Destination。
2. 若 Destination 覆盖了镜像中的目录，先检查 Source 里的文件，再决定是否需要重建镜像。

<p>适合：</p>

<ul>
<li>开发源码。</li>
<li>配置文件。</li>
<li>rosbag 数据。</li>
<li>需要宿主机直接访问的文件。</li>
</ul>

<p>只读挂载：</p>

```yaml
volumes:
  - ./config:/workspace/config:ro
```

#### Named Volume

```yaml
services:
  database:
    volumes:
      - db_data:/var/lib/postgresql/data

volumes:
  db_data:
```

<p>适合：</p>

<ul>
<li>数据库。</li>
<li>需要长期保存的数据。</li>
<li>不需要直接绑定某个宿主机项目目录的内容。</li>
</ul>

<span id="section-33"></span>

### 6.2 Network

<p>默认情况下，同一个 Compose 项目中的服务通常加入同一个网络，可以通过 service 名相互访问。</p>

![同网服务通过 database:5432 访问数据库。](/figures/docker-dns.svg)

<p>注意：</p>

<ul>
<li>容器内 localhost 指向当前容器自身。</li>
<li>不是宿主机。</li>
<li>也不是其他容器。</li>
</ul>

<span id="section-34"></span>

### 6.3 网络模式

```yaml
network_mode: host
```

<p>在 Linux host 网络模式下，容器共享宿主机网络命名空间。</p>

<p>特点：</p>

<ul>
<li>容器直接使用宿主机网络。</li>
<li>通常不需要 ports 映射。</li>
<li>网络隔离程度降低。</li>
<li>端口冲突需要注意。</li>
</ul>

<p>对于 ROS 2 DDS 通信，有时 host 模式更容易完成多机发现，但并不能保证解决所有网络问题。</p>

<p>Docker Desktop 的 host 网络支持与 Linux 原生 Docker 有差异，应检查对应版本的官方文档。</p>

<span id="section-35"></span>

### 6.4 设备映射

<p>例如 USB-CAN 或串口设备：</p>

```yaml
services:
  robot:
    devices:
      - /dev/ttyACM0:/dev/ttyACM0
```

这里映射的是串口字符设备。原生 SocketCAN 的 can0 是网络接口，要在容器所在的网络命名空间确认能否看到它。

<p>注意检查：</p>

```bash
ls -l /dev/ttyACM0
id
groups
```

<p>还要考虑容器内部用户的设备访问权限。</p>

<p>尽量不要直接使用 privileged: true 解决所有设备访问问题，应优先明确映射需要的设备和权限。</p>

<span id="section-36"></span>

<span id="7-ros2--docker-实战注意事项"></span>

## 7. ROS 2 + Docker 实战注意事项

<span id="section-37"></span>

<span id="71-一个-ros2-compose-示例"></span>

### 7.1 一个 ROS 2 Compose 示例

```yaml
services:
  robot:
    build: .

    network_mode: host

    environment:
      ROS_DOMAIN_ID: "20"
      RMW_IMPLEMENTATION: rmw_cyclonedds_cpp

    volumes:
      - ./src:/robot_ws/src
      - ./config:/robot_ws/config
      - ./bags:/robot_ws/bags

    command: >
      bash -c "
      source /opt/ros/jazzy/setup.bash &&
      source /robot_ws/install/setup.bash &&
      ros2 launch robot_bringup robot.launch.py
      "
```

<span id="section-38"></span>

<span id="72-ros2-通信排查"></span>

### 7.2 ROS 2 通信排查

<p>首先检查：</p>

```bash
echo $ROS_DOMAIN_ID
echo $RMW_IMPLEMENTATION
echo "$ROS_AUTOMATIC_DISCOVERY_RANGE"
echo "$ROS_STATIC_PEERS"
```

<p>Jazzy 中 ROS_LOCALHOST_ONLY 已弃用。DDS 的发现范围和指定对端分别核对 ROS_AUTOMATIC_DISCOVERY_RANGE、ROS_STATIC_PEERS，再检查 RMW 自身配置。旧发行版的环境变量应按其文档核对。</p>

<p>如果使用 CycloneDDS：</p>

```bash
echo $CYCLONEDDS_URI
```

<p>检查：</p>

<ul>
<li>ROS_DOMAIN_ID 是否一致。</li>
<li>RMW 实现是否兼容。</li>
<li>DDS Discovery 是否正常。</li>
<li>UDP 组播是否可达。</li>
<li>防火墙是否阻断通信。</li>
<li>CycloneDDS 配置是否正确。</li>
<li>网络模式是否符合实际拓扑。</li>
</ul>

<span id="section-39"></span>

<span id="73-ros2-常用排查命令"></span>

### 7.3 ROS 2 常用排查命令

```bash
ros2 node list

ros2 topic list

ros2 topic info -v /camera/image_raw

ros2 topic hz /camera/image_raw

ros2 doctor --report
```

<p>检查容器内的环境：</p>

```bash
env | grep ROS
env | grep RMW
```

<span id="section-40"></span>

### 7.4 C++ 源码挂载不等于重新编译

<p>bind mount 改变容器进程在指定路径下能看到的文件。编译和链接则以这些文件为输入，另行生成可执行程序。两条路径的交点是构建步骤：只有构建系统重新读取修改过的源码，变更才会进入产物。下面沿同一文件从宿主机追踪到节点进程。</p>

<p>假设：</p>

```yaml
volumes:
  - ./src:/robot_ws/src
```

<p>宿主机修改了：</p>

```text
src/my_pkg/src/main.cpp
```

<p>容器中可以看到源码变化，但 C++ 可执行文件不会自动更新。</p>

<p>仍需要：</p>

```bash
cd /robot_ws

source /opt/ros/jazzy/setup.bash

colcon build --packages-select my_pkg

source install/setup.bash
```

<p>最后核对启动入口。新终端加载 install/setup.bash 后，后续启动的节点才能按该环境查找程序；已经运行的旧进程仍在执行原先加载的程序。重新启动节点并确认实际使用的安装前缀，才检验了从源码到运行行为的整条路径。</p>

<span id="section-41"></span>

<span id="工程实践"></span>
<span id="section-57"></span>

## 8. Docker 故障排查 SOP

<p>当容器启动失败或机器人程序运行异常时，按下面顺序排查。</p>

<span id="section-42"></span>

### Step 1：查看容器状态

```bash
docker compose ps -a
```

<p>判断：</p>

<ul>
<li>Up：运行中。</li>
<li>Exited：已经退出。</li>
<li>Restarting：反复重启。</li>
</ul>

<span id="section-43"></span>

### Step 2：查看日志

```bash
docker compose logs --tail=100 robot
```

<p>判断：</p>

<ul>
<li>启动命令错误。</li>
<li>依赖缺失。</li>
<li>配置文件不存在。</li>
<li>权限问题。</li>
<li>应用程序异常退出。</li>
</ul>

<span id="section-44"></span>

### Step 3：检查最终配置

```bash
docker compose config
```

<p>检查：</p>

<ul>
<li>image/build。</li>
<li>command/entrypoint。</li>
<li>environment。</li>
<li>volumes。</li>
<li>ports。</li>
<li>network_mode。</li>
</ul>

<span id="section-45"></span>

### Step 4：进入容器

```bash
docker compose exec robot bash
```

<p>检查：</p>

```bash
pwd
env
ls
ps aux
```

<p>如果容器已经退出，exec 不可用，可使用：</p>

```bash
docker compose run --rm --entrypoint bash robot
```

<span id="section-46"></span>

### Step 5：检查容器详细配置

```bash
docker inspect <container_name>
```

<p>重点关注：</p>

```text
Config.Env
Config.Cmd
Config.Entrypoint
Mounts
NetworkSettings
Image
```

<span id="section-47"></span>

### 常见故障与排查方向

<table>
<thead>
<tr>
<th>故障现象</th>
<th>优先检查</th>
</tr>
</thead>
<tbody>
<tr>
<td>容器启动后立即退出</td>
<td>CMD、ENTRYPOINT、日志</td>
</tr>
<tr>
<td>容器里找不到文件</td>
<td>COPY、Volume、WORKDIR</td>
</tr>
<tr>
<td>修改源码但程序没变化</td>
<td>是否重新 colcon build</td>
</tr>
<tr>
<td>环境变量不正确</td>
<td>ENV、environment、env_file</td>
</tr>
<tr>
<td>端口无法访问</td>
<td>ports、网络模式、防火墙</td>
</tr>
<tr>
<td>ROS 2 节点发现失败</td>
<td>ROS_DOMAIN_ID、DDS、网络</td>
</tr>
<tr>
<td>串口无法打开</td>
<td>devices、用户权限</td>
</tr>
<tr>
<td>镜像更新后仍运行旧程序</td>
<td>pull、镜像 ID、重新创建容器</td>
</tr>
<tr>
<td>磁盘空间不足</td>
<td>docker system df、build cache、日志和数据卷</td>
</tr>
</tbody>
</table>

<span id="section-48"></span>

## 9. 高频命令速记表

[查看 A4 速查表与打印下载入口](/cheatsheets/#docker)

<table>
<thead>
<tr>
<th>目的</th>
<th>命令</th>
</tr>
</thead>
<tbody>
<tr>
<td>构建镜像</td>
<td>docker build -t name:tag .</td>
</tr>
<tr>
<td>查看镜像</td>
<td>docker images</td>
</tr>
<tr>
<td>拉取镜像</td>
<td>docker pull name:tag</td>
</tr>
<tr>
<td>推送镜像</td>
<td>docker push name:tag</td>
</tr>
<tr>
<td>查看运行容器</td>
<td>docker ps</td>
</tr>
<tr>
<td>查看全部容器</td>
<td>docker ps -a</td>
</tr>
<tr>
<td>后台运行</td>
<td>docker run -d IMAGE</td>
</tr>
<tr>
<td>交互运行</td>
<td>docker run -it IMAGE bash</td>
</tr>
<tr>
<td>进入容器</td>
<td>docker exec -it CONTAINER bash</td>
</tr>
<tr>
<td>查看日志</td>
<td>docker logs -f CONTAINER</td>
</tr>
<tr>
<td>查看详情</td>
<td>docker inspect CONTAINER</td>
</tr>
<tr>
<td>停止容器</td>
<td>docker stop CONTAINER</td>
</tr>
<tr>
<td>删除容器</td>
<td>docker rm CONTAINER</td>
</tr>
<tr>
<td>删除镜像</td>
<td>docker rmi IMAGE</td>
</tr>
<tr>
<td>Compose 构建</td>
<td>docker compose build</td>
</tr>
<tr>
<td>Compose 启动</td>
<td>docker compose up -d</td>
</tr>
<tr>
<td>Compose 日志</td>
<td>docker compose logs -f SERVICE</td>
</tr>
<tr>
<td>Compose 进入</td>
<td>docker compose exec SERVICE bash</td>
</tr>
<tr>
<td>Compose 拉取</td>
<td>docker compose pull</td>
</tr>
<tr>
<td>Compose 重建</td>
<td>docker compose up -d --force-recreate</td>
</tr>
<tr>
<td>Compose 停止</td>
<td>docker compose stop</td>
</tr>
<tr>
<td>Compose 清理</td>
<td>docker compose down</td>
</tr>
<tr>
<td>查看最终配置</td>
<td>docker compose config</td>
</tr>
<tr>
<td>查看磁盘占用</td>
<td>docker system df</td>
</tr>
</tbody>
</table>

<span id="section-58"></span>

<span id="12-最终知识模型"></span>

<section class="takeaway" aria-labelledby="takeaways" id="takeaway">

## Takeaways

- 构建看 Dockerfile，运行看 Compose。镜像已更新时，核对现有容器实际引用的镜像 ID。
- 镜像里有文件，容器里却看不到，先查挂载目标是否覆盖了镜像中的目录。
- 服务启动失败，先保留状态与日志；容器已退出时，另起诊断容器要匹配原服务的环境与挂载。

</section>

<span id="10-学习资源"></span>
<span id="参考资料"></span>
<span id="section-49"></span>
<span id="references"></span>

## 10. 学习资源与参考资料

<span id="section-51"></span>
<span id="docker-官方教程"></span>

**官方核查**　构建步骤查 [Dockerfile 指令](https://docs.docker.com/reference/dockerfile/) 和[构建实践](https://docs.docker.com/build/building/best-practices/)。服务字段查 [Compose 配置](https://docs.docker.com/reference/compose-file/)，目录遮挡查 [Bind mounts](https://docs.docker.com/engine/storage/bind-mounts/)。

<span id="section-50"></span>
<span id="中文系统教程"></span>

**入门**　可从 [Getting Started](https://docs.docker.com/get-started/) 或 [Compose Quickstart](https://docs.docker.com/compose/gettingstarted/) 开始。中文教程《Docker 从入门到实践》提供[在线阅读](https://yeasy.gitbook.io/docker_practice)和[源仓库](https://github.com/yeasy/docker_practice)。

<span id="section-52"></span>
<span id="github-实战仓库"></span>

**示例**　[Getting Started 项目](https://github.com/docker/getting-started)展示入门应用，[Awesome Compose](https://github.com/docker/awesome-compose)提供多服务配置，[OSRF Docker Images](https://github.com/osrf/docker_images)可用于对照 ROS 镜像的构建方式。
