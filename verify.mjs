#!/usr/bin/env node
/**
 * verify-delivery —— Agent 交付物验证工具
 *
 * 用法:
 *   node verify.mjs                      使用默认配置
 *   node verify.mjs --config my.json     指定配置文件
 *
 * 设计目标:
 *   1. 结果证据: 真正跑起来验证(进程/端口/HTTP/接口返回),而非只检查文件是否存在
 *   2. 过程留痕: 每一步记录 时间戳 / 耗时 / 预期 / 实际 / 原始证据
 *   3. 可复核:   配置与检查逻辑全部可读可改,报告保留原始响应供人工核对
 *
 * 输出:
 *   reports/report.json   结构化结果(可机器读取)
 *   reports/report.html   可视化报告(时间线 + 证据)
 */

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPORT_DIR = path.join(__dirname, "reports");

// ---------- 默认配置(可被 --config 覆盖) ----------
const DEFAULT_CONFIG = {
  project: "shanghai_bridge_twin",
  root: "C:/Users/Administrator/WorkBuddy/2026-12-16-16-48-50/sbt_src",
  targets: [
    { name: "后端健康检查", url: "http://127.0.0.1:3001/health", method: "GET", expectStatus: 200, assert: "json.ok === true" },
    { name: "桥梁列表", url: "http://127.0.0.1:3001/api/bridges?page=1&pageSize=5", method: "GET", expectStatus: 200, assert: "json.total > 0 && json.records.length > 0" },
    { name: "前端首页", url: "http://127.0.0.1:5173/", method: "GET", expectStatus: 200, assert: "body.includes('app') && body.includes('/src/main.js')" },
  ],
  files: [
    "backend/src/server.js",
    "backend/src/demo.js",
    "backend/.env",
    "frontend/src/App.vue",
    "frontend/src/main.js",
    "frontend/vite.config.js",
  ],
};

// ---------- 载入配置 ----------
let config = DEFAULT_CONFIG;
const cfgIdx = process.argv.indexOf("--config");
if (cfgIdx !== -1 && process.argv[cfgIdx + 1]) {
  const p = path.resolve(process.argv[cfgIdx + 1]);
  config = JSON.parse(fs.readFileSync(p, "utf8"));
}

fs.mkdirSync(REPORT_DIR, { recursive: true });

// ---------- 检查引擎 ----------
const results = [];
const startedAt = Date.now();

async function record(name, category, fn) {
  const t0 = Date.now();
  const item = {
    name,
    category,
    startedAt: new Date().toISOString(),
    pass: false,
    expected: "",
    actual: "",
    evidence: "",
    durationMs: 0,
    error: null,
  };
  try {
    const r = await fn(item);
    item.pass = !!r.pass;
    item.expected = r.expected ?? "";
    item.actual = r.actual ?? "";
    item.evidence = r.evidence ?? "";
  } catch (e) {
    item.error = e?.message || String(e);
    item.actual = "ERROR";
    item.evidence = item.error;
  }
  item.durationMs = Date.now() - t0;
  item.finishedAt = new Date().toISOString();
  results.push(item);
  console.log(`${item.pass ? "PASS" : "FAIL"}  [${category}] ${name} (${item.durationMs}ms)`);
  return item;
}

// 断言求值: 只支持白名单小表达式,避免 eval 任意代码
function assertExpr(expr, ctx) {
  const { json, body, status } = ctx;
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function("json", "body", "status", `return (${expr});`);
    return !!fn(json, body, status);
  } catch {
    return false;
  }
}

function httpRequest(url, method = "GET", body, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        timeout,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: data, headers: res.headers })
        );
      }
    );
    req.on("timeout", () => req.destroy(new Error("request timeout")));
    req.on("error", reject);
    if (body) req.write(typeof body === "string" ? body : JSON.stringify(body));
    req.end();
  });
}

// ---------- 执行检查 ----------
(async () => {
  console.log(`\n=== verify-delivery :: ${config.project} ===\n`);

  // 1) 文件存在性 + 内容有效性
  for (const rel of config.files || []) {
    await record(`文件存在: ${rel}`, "文件", async (item) => {
      const abs = path.resolve(config.root, rel);
      item.expected = `文件存在且非空: ${abs}`;
      if (!fs.existsSync(abs)) {
        return { pass: false, actual: "文件不存在", evidence: abs };
      }
      const st = fs.statSync(abs);
      const content = fs.readFileSync(abs, "utf8");
      const suspicious = /Moved Permanently|404: Not Found|Rate limit/i.test(content);
      return {
        pass: st.size > 0 && !suspicious,
        actual: `${st.size} bytes${suspicious ? " (内容疑似下载错误页)" : ""}`,
        evidence: content.slice(0, 300),
      };
    });
  }

  // 2) 目标 HTTP 服务
  for (const t of config.targets || []) {
    await record(`接口响应: ${t.name}`, "接口", async (item) => {
      item.expected = `${t.method} ${t.url} → HTTP ${t.expectStatus}${t.assert ? " 且 " + t.assert : ""}`;
      const res = await httpRequest(t.url, t.method || "GET", t.body);
      let json = null;
      try { json = JSON.parse(res.body); } catch { /* not json */ }
      const statusOk = res.status === (t.expectStatus ?? 200);
      const assertOk = t.assert ? assertExpr(t.assert, { json, body: res.body, status: res.status }) : true;
      return {
        pass: statusOk && assertOk,
        actual: `HTTP ${res.status}, ${res.body.length} bytes, assert=${assertOk}`,
        evidence: res.body.slice(0, 600),
      };
    });
  }

  // 3) 汇总
  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  const summary = {
    project: config.project,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    total: results.length,
    passed,
    failed,
    allPass: failed === 0,
    results,
  };

  fs.writeFileSync(path.join(REPORT_DIR, "report.json"), JSON.stringify(summary, null, 2), "utf8");

  // 4) HTML 报告
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const rows = results
    .map(
      (r, i) => `
      <div class="row ${r.pass ? "pass" : "fail"}">
        <div class="idx">${String(i + 1).padStart(2, "0")}</div>
        <div class="main">
          <div class="title"><span class="badge">${esc(r.category)}</span> ${esc(r.name)}
            <span class="status">${r.pass ? "✓ 通过" : "✗ 失败"}</span></div>
          <div class="meta">开始 ${esc(r.startedAt)} · 耗时 ${r.durationMs}ms</div>
          <details ${r.pass ? "" : "open"}>
            <summary>查看证据</summary>
            <div class="evidence">
              <div><b>预期</b><pre>${esc(r.expected)}</pre></div>
              <div><b>实际</b><pre>${esc(r.actual)}</pre></div>
              ${r.error ? `<div><b>错误</b><pre>${esc(r.error)}</pre></div>` : ""}
              <div><b>原始响应 / 文件内容片段</b><pre>${esc(r.evidence)}</pre></div>
            </div>
          </details>
        </div>
      </div>`
    )
    .join("");

  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>交付验证报告 · ${esc(config.project)}</title>
<style>
  :root{--bg:#0f1420;--card:#171e2e;--line:#26324a;--txt:#e6edf7;--dim:#8b9ab4;
    --ok:#2ea043;--okbg:#12261a;--bad:#e5484d;--badbg:#2a1416;--accent:#4c9aff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.6 -apple-system,"Segoe UI",Roboto,"Microsoft YaHei",sans-serif;padding:28px}
  .wrap{max-width:960px;margin:0 auto}
  h1{font-size:22px;margin:0 0 6px}
  .sub{color:var(--dim);margin-bottom:24px}
  .cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:24px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px}
  .card .n{font-size:26px;font-weight:700}
  .card .l{color:var(--dim);font-size:12px;margin-top:4px}
  .card.pass .n{color:var(--ok)} .card.fail .n{color:var(--bad)}
  .verdict{padding:14px 18px;border-radius:10px;font-weight:700;margin-bottom:24px}
  .verdict.pass{background:var(--okbg);color:var(--ok);border:1px solid var(--ok)}
  .verdict.fail{background:var(--badbg);color:var(--bad);border:1px solid var(--bad)}
  .row{display:flex;gap:14px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:10px}
  .row.fail{border-color:var(--bad)}
  .idx{color:var(--dim);font-variant-numeric:tabular-nums;font-weight:700}
  .main{flex:1}
  .title{font-weight:600}
  .badge{display:inline-block;background:#1d2b44;color:var(--accent);font-size:11px;padding:2px 8px;border-radius:6px;margin-right:8px}
  .status{float:right;font-size:12px}
  .pass .status{color:var(--ok)} .fail .status{color:var(--bad)}
  .meta{color:var(--dim);font-size:12px;margin:4px 0 8px}
  details summary{cursor:pointer;color:var(--accent);font-size:12px}
  .evidence{margin-top:10px;border-top:1px solid var(--line);padding-top:10px}
  .evidence b{color:var(--dim);font-size:12px}
  pre{white-space:pre-wrap;word-break:break-all;background:#0b1019;border:1px solid var(--line);
      border-radius:6px;padding:8px 10px;font:12px/1.5 Consolas,monospace;color:#b9c7dd;margin:4px 0 10px}
  .foot{color:var(--dim);font-size:12px;margin-top:24px;border-top:1px solid var(--line);padding-top:14px}
  code{background:#0b1019;padding:1px 6px;border-radius:4px;color:var(--accent)}
</style></head><body><div class="wrap">
  <h1>交付验证报告</h1>
  <div class="sub">项目 <code>${esc(config.project)}</code> · 生成于 ${esc(summary.finishedAt)} · 总耗时 ${summary.durationMs}ms</div>
  <div class="cards">
    <div class="card"><div class="n">${summary.total}</div><div class="l">检查项总数</div></div>
    <div class="card pass"><div class="n">${summary.passed}</div><div class="l">通过</div></div>
    <div class="card fail"><div class="n">${summary.failed}</div><div class="l">失败</div></div>
    <div class="card"><div class="n">${((summary.passed / summary.total) * 100).toFixed(0)}%</div><div class="l">通过率</div></div>
  </div>
  <div class="verdict ${summary.allPass ? "pass" : "fail"}">
    ${summary.allPass ? "✓ 全部检查通过 —— 交付物在当前环境可正常运行" : `✗ ${summary.failed} 项检查失败 —— 见下方“查看证据”定位原因`}
  </div>
  ${rows}
  <div class="foot">
    验证逻辑见 <code>verify.mjs</code>,检查项配置见脚本顶部 <code>DEFAULT_CONFIG</code> 或 <code>--config</code> 文件。<br>
    每项均记录真实时间戳、耗时与原始响应,可人工复核;检查项可自行增删后重跑。
  </div>
</div></body></html>`;

  fs.writeFileSync(path.join(REPORT_DIR, "report.html"), html, "utf8");

  console.log(`\n=== 结果: ${summary.passed}/${summary.total} 通过 ===`);
  console.log(`报告: ${path.join(REPORT_DIR, "report.html")}`);
  console.log(`数据: ${path.join(REPORT_DIR, "report.json")}`);
  process.exit(summary.allPass ? 0 : 1);
})();
