import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { DailyRuntimeLogger, renderRuntimeLogViewerHtml } from "../server/runtimeLog.mjs";

test("DailyRuntimeLogger stores daily .log files, filters entries, and purges files older than 90 days", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "graph-runtime-log-"));
  try {
    const logDir = path.join(tmpDir, "logs");
    const rlog = new DailyRuntimeLogger(logDir, { module: "graph", envPrefix: "GRAPH" });
    assert.equal(rlog.getRetentionDays(), 90);

    rlog.log("ERROR", "topology", "topology_op_failed", "拓扑计算失败");
    rlog.log("WARNING", "svg_export", "background_missing", "背景页缺失");

    const oldDate = new Date(Date.now() - 95 * 86400 * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    const oldDay = `${oldDate.getFullYear()}${pad(oldDate.getMonth() + 1)}${pad(oldDate.getDate())}`;
    const oldFile = path.join(logDir, `graph-runtime-${oldDay}.log`);
    fs.writeFileSync(oldFile, "2025-01-01 00:00:00.000 [ERROR] [topology] [old] expired\n", "utf8");

    const readRes = rlog.readLogs({ logType: "topology", keyword: "拓扑" });
    assert.equal(readRes.matched_lines, 1);
    assert.equal(readRes.items[0].level, "ERROR");

    const cleaned = rlog.cleanupExpired({ force: true });
    assert.equal(cleaned.removed_files, 1);
    assert.equal(fs.existsSync(oldFile), false);

    const cfg = rlog.setRetentionDays(30);
    assert.equal(cfg.retention_days, 30);
    assert.equal(rlog.getRetentionDays(), 30);

    const html = renderRuntimeLogViewerHtml({ moduleTitle: "图模运行日志", apiPrefix: "/webgrp/v1/system/logs" });
    assert.ok(html.includes("/webgrp/v1/system/logs"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
