# Antigravity 汉化与真实上下文长度补丁 (`antigravity-zh-context-patch`)

专为 **Google Antigravity 2.0+** 独立桌面客户端打造的**零 UI 破坏**轻量增强工具：自动同步社区最新简体中文汉化词库，并在底部输入框原生挂载**直读官方 `transcript.jsonl` 的真实对话轮数与 API Token 上下文指示器**。

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-success)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D16.0-informational)

---

## 核心特性

### 1. 直读官方底层的「真实上下文与轮次胶囊」
不同于依赖页面可见 DOM 字数估算的插件（容易因长对话虚拟滚动卸载而少算轮次、因吸顶副本多算轮次），本补丁直接通过主进程读取 `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`：
- **100% 精确轮数**：直接统计 `USER_EXPLICIT:USER_INPUT` 真实提问次数，不受虚拟滚动影响。
- **官方真实 API Token 账单**：直接读取模型每轮返回的 `cache_read_tokens + input_tokens + output_tokens`，鼠标悬停可查看 **缓存读取 (Cache) / 新增输入 (Input) / 模型输出 (Output)** 明细。
- **自动压缩计数**：实时读取 `CHECKPOINT` 自动上下文摘要压缩次数。
- **适配 Gemini 4 大窗口的三档配色**：
  - `< 250K Tokens`：**柔和原生灰**（常规健康区，零视觉干扰，自动跟随深色/浅色主题）
  - `250K ~ 400K Tokens`：**琥珀黄**（中度负载提醒，切换无关话题时可输入 `/compact` 手动压缩）
  - `400K+ Tokens`：**珊瑚红**（临近 ~500K 自动压缩水位线提醒）

### 2. 自动同步最新中文汉化（100% 原版 UI 无损）
- 运行时自动拉取 [`antigravity-cn-community/Antigravity-Chinese-Localization`](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization) 最新词库并合并打包，每次客户端升级后一键即可同步最新版本的中文词条。
- 支持 `--context-only` 模式：**如果你只想保留纯英文原版界面、仅挂载上下文 Token 显示器**，可单独注入。

### 3. 安全幂等与语法门禁
- 首次运行或官方更新后自动备份纯净原版 `app.asar.vanilla.bak`，随时支持 `--restore` 无损还原。
- 打包前强制执行 `node --check` AST 语法校验，杜绝语法错误导致客户端白屏。

---

## 快速使用

### 前置依赖
- 已安装 **Node.js (>= 16)** 与 **Git**。

### 方式一：复制给 Antigravity 智能体一键安装 / 更新（最省心）

直接在 Antigravity 对话框发送以下指令，让 AI 在后台为你自动完成安装或更新恢复：

```text
请帮我拉取或克隆 https://github.com/shenlu000666/antigravity-zh-context-patch 并执行 node install.cjs（不要强杀当前窗口），完成后提醒我手动重启客户端生效。
```

### 方式二：本地脚本一键运行

```bash
git clone https://github.com/shenlu000666/antigravity-zh-context-patch.git
cd antigravity-zh-context-patch
```

- **Windows 用户**：双击运行 **`install-or-restore.bat`**（会自动注入补丁并重启 Antigravity）；如需恢复原版英文，双击 **`restore-vanilla.bat`**。
- **macOS / Linux 用户**：
  ```bash
  chmod +x install.sh
  ./install.sh --restart
  ```
  *(注：macOS 修改内部 `app.asar` 后如遇系统拦截，可执行 `xattr -cr /Applications/Antigravity.app`。)*

---

## 命令行参数与自定义配置

```bash
# 默认模式：同步最新中文汉化 + 注入真实上下文长度标签（不强杀当前窗口）
node install.cjs

# 安装完成后自动关闭并重启 Antigravity
node install.cjs --restart

# 仅注入「上下文长度与轮数标签」，保持官方纯英文界面
node install.cjs --context-only

# 仅应用「中文汉化」，不注入上下文标签
node install.cjs --zh-only

# 一键还原为纯净官方原版
node install.cjs --restore

# 手动指定非默认安装目录
node install.cjs --app-dir "D:/Apps/Antigravity"
```

### 自定义变色阈值（可选环境变量）
默认在 `250K` 变琥珀黄、`400K` 变珊瑚红。如需自定义，可在运行前设置环境变量：
```bash
AGY_CTX_WARN_TOKENS=300000 AGY_CTX_HIGH_TOKENS=450000 node install.cjs
```

---

## 致谢 (Credits)

- 中文汉化引擎与词库由开源社区项目 **[antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization)**（原作者 `@liominsb` / `aabbWei` 及社区贡献者）维护驱动，特此致谢！
- 本仓库采用 [MIT License](LICENSE) 开源。
