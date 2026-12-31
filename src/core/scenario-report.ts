import fs from 'node:fs/promises';
import path from 'node:path';
export interface Row {
  index: number;
  operation: string;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  expected?: string;
  actual?: string;
  reason?: string;
  image?: string;
  captureFailed?: boolean;
  diagnostics?: { labels: string[]; network: string[]; errors: number; warnings: number };
}
export interface Report {
  startedAt: string;
  durationMs: number;
  passed: boolean;
  session: 'new' | 'existing';
  failure?: string;
  cleanup: string[];
  steps: Row[];
  counts: { passed: number; failed: number; skipped: number };
}
const escape = (value: unknown) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export async function writeReport(dir: string, r: Report) {
  const jsonPath = path.join(dir, 'report.json'),
    htmlPath = path.join(dir, 'report.html');
  await fs.writeFile(jsonPath, JSON.stringify(r, null, 2), { flag: 'wx', mode: 0o600 });
  const rows = await Promise.all(
    r.steps.map(async (s) => {
      const image = s.image
        ? '<details><summary>截图</summary><img alt="Step ' +
          s.index +
          '" src="data:image/png;base64,' +
          (await fs.readFile(path.join(dir, s.image))).toString('base64') +
          '"></details>'
        : '';
      const d = s.diagnostics;
      return (
        '<tr><td>' +
        s.index +
        '</td><td>' +
        escape(s.operation) +
        '</td><td class="' +
        s.status +
        '">' +
        s.status +
        '</td><td>' +
        s.durationMs +
        '</td><td>' +
        escape(s.expected) +
        '</td><td>' +
        escape(s.actual) +
        '</td><td>' +
        escape(s.reason) +
        (s.captureFailed ? ' 截图失败' : '') +
        image +
        '</td><td>' +
        (d
          ? escape(['error ' + d.errors, 'warn ' + d.warnings, ...d.labels, ...d.network].join(' · '))
          : '') +
        '</td></tr>'
      );
    }),
  );
  const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><meta name="viewport" content="width=device-width"><title>场景报告</title>
 <style>body{font:15px/1.55 system-ui;color:#173047;margin:4%;background:#f3f7fa}table{background:white;width:100%;border-collapse:collapse}td,th{text-align:left;padding:12px;border-bottom:1px solid #dae3ea}th{background:#193850;color:white}.failed{color:#b12b12}.passed{color:#067352}.skipped{color:#657685}img{max-width:320px}summary{cursor:pointer;color:#175cc1}</style>
 <h1 class="${r.passed ? 'passed' : 'failed'}">场景${r.passed ? '通过' : '失败'}</h1><p>${escape(r.startedAt)} · ${r.durationMs} ms · ${r.session} · 通过 ${r.counts.passed} / 失败 ${r.counts.failed} / 跳过 ${r.counts.skipped}</p>
 <p>${escape(r.failure)} ${escape(r.cleanup.join(' · '))}</p><table><thead><tr><th>#</th><th>操作</th><th>状态</th><th>ms</th><th>预期</th><th>实际</th><th>诊断与证据</th><th>本步期间异常</th></tr></thead><tbody>${rows.join('')}</tbody></table>
 <p>断言按本次运行累计。异常按同会话观测时间归组，不代表因果关系。文本、字段值与路径仅显示匹配结果。截图可能包含页面数据。</p></html>`;
  await fs.writeFile(htmlPath, html, { flag: 'wx', mode: 0o600 });
  return { htmlPath, jsonPath };
}
