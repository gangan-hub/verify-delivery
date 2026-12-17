# verify-delivery

> **别再听 Agent 说"我做完了"——用证据说话。**

一个给 AI 交付物做体检的命令行工具。它不关心代码"写没写"，只关心**到底能不能跑**：真实发起 HTTP 请求、读取文件、校验返回内容，把每一步的时间戳、预期、实际、原始响应全部落到报告里，让你能逐条复核。

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue)](#license)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)]()

## 为什么需要它

把任务交给 Agent，最怕的是什么？

- 它说"服务已启动"，你打开浏览器 —— **连接被拒绝**
- 它说"接口调通了"，你一请求 —— **500**
- 它说"文件都建好了"，你一看 —— **空文件 / 下载错误页**

"我做完了"只是一句**陈述**，"我用证据证明我做完了"才叫**交付**。verify-delivery 就是那张验收单：它替你真跑一遍，并把过程完整记录下来。

## 三层验证模型

| 层次 | 它做什么 | 解决什么 |
|---|---|---|
| **结果证据** | 真发请求、真读文件、真看返回 | 杜绝"只检查文件存在"的假验证 |
| **过程留痕** | 每步记录时间、耗时、预期、实际、原始响应 | 失败时能区分"服务真挂了"还是"断言写错了" |
| **可复核** | 逻辑全在一个文件、配置可增删、报告带原文 | 你永远可以自己重跑一遍、逐条核对 |

> 真实案例：工具第一次运行就抓到服务 `ECONNREFUSED`（尽管口头说"在跑"）；第二次抓到断言本身写错（HTTP 200 却被判失败）。这两类问题，光看 Agent 的结论文是发现不了的。

## 特性

- **零依赖** —— 只用 Node.js 内置模块，`node verify.mjs` 就能跑
- **真实 HTTP 探测** —— GET/POST、状态码 + JSON 断言、超时控制
- **文件内容校验** —— 非空检查 + 识别下载错误页（Moved Permanently / 404 / Rate limit）
- **可视化报告** —— HTML 时间线 + 机器可读 JSON，失败项自动展开
- **CI 友好** —— 全通过退出 `0`，有失败退出 `1`
- **可配置** —— 内置默认配置，也支持 `--config` 传入外部 JSON

## 30 秒上手

```bash
# 1. 拷贝示例配置，改成你的项目
cp config.example.json my-config.json

# 2. 运行验证
node verify.mjs --config my-config.json

# 3. 打开报告（Windows 用 start，macOS 用 open）
start reports/report.html
```

输出示例：

```text
=== verify-delivery :: my-project ===

PASS  [接口] 接口响应: 后端健康检查 (12ms)
PASS  [接口] 接口响应: 桥梁列表 (28ms)
FAIL  [文件] 文件存在: backend/src/server.js (1ms)

=== 结果: 2/3 通过 ===
报告: .../reports/report.html
```

## 配置说明

```json
{
  "project": "my-project",
  "root": ".",
  "targets": [
    {
      "name": "后端健康检查",
      "url": "http://127.0.0.1:3001/health",
      "method": "GET",
      "expectStatus": 200,
      "assert": "json.ok === true"
    }
  ],
  "files": ["README.md", "verify.mjs"]
}
```

| 字段 | 说明 |
|---|---|
| `project` | 项目名，显示在报告标题 |
| `root` | 文件检查的根目录 |
| `targets[]` | HTTP 检查项：`name` 名称、`url` 地址、`method` 方法（默认 GET）、`expectStatus` 期望状态码（默认 200）、`assert` 断言表达式 |
| `files[]` | 文件存在性检查，相对 `root` 的路径 |

断言表达式可用变量 `json`（解析后的 JSON）、`body`（原始响应文本）、`status`（状态码）：

```json
"assert": "json.total > 0 && json.records.length > 0"
"assert": "body.includes('ok') && status === 200"
```

不传 `--config` 时，使用脚本顶部 `DEFAULT_CONFIG` 里的默认配置。

## 报告里有什么

每条检查都记录：

- 开始时间 / 结束时间 / 耗时（毫秒）
- **预期** vs **实际**
- 原始响应或文件内容片段（最多 600 字符）
- 失败项默认展开，通过项折叠

产出两份报告：

- `reports/report.html` —— 可视化时间线，直接双击打开
- `reports/report.json` —— 结构化数据，可接 CI / 二次处理

## 接进 CI

```yaml
- run: node verify.mjs --config my-config.json
```

退出码：全部通过 `0`，存在失败 `1`。

## 设计取舍

- 断言在白名单小函数里求值，且表达式来自**你自己写的配置**，不是外部动态输入 —— 风险可控
- HTTP 探测走 Node 内置 `http` 模块，不跟随代理环境变量 —— 测的就是本机真实端口
- 报告保留原始响应，而不只写"通过/失败" —— **可复核**比"好看"更重要

## 路线图

- [ ] HTTPS 支持
- [ ] 断言沙箱化，替换 `new Function`
- [ ] 失败自动重试（区分抖动与真失败）
- [ ] Markdown 报告输出
- [ ] 检查项配置模板

## License

MIT —— 随便用，改了也不用告诉我。
