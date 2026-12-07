import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { maybeDaemonizeServer, stripDaemonFlags } from "../webDaemon.mjs";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(__dirname, "..", "..");

describe("webDaemon", () => {
  test("stripDaemonFlags 准确剥离 --daemon / --background / --foreground 并保留业务参数", () => {
    const res1 = stripDaemonFlags(["--host", "127.0.0.1", "--daemon", "--port", "3001"]);
    expect(res1).toEqual({
      cleanArgs: ["--host", "127.0.0.1", "--port", "3001"],
      explicitDaemon: true,
      explicitForeground: false
    });

    const res2 = stripDaemonFlags(["--background", "--foreground", "--verbose"]);
    expect(res2).toEqual({
      cleanArgs: ["--verbose"],
      explicitDaemon: true,
      explicitForeground: true
    });
  });

  test("测试环境、--foreground、--help 或子进程标记下不触发后台派生", async () => {
    const entryPath = resolve(repoRoot, "server", "server.mjs");

    // 1. VITEST 环境下不传 --daemon 不触发
    const r1 = await maybeDaemonizeServer({
      serviceName: "test-noop",
      entryPath,
      cwd: repoRoot,
      argv: []
    });
    expect(r1.daemonized).toBe(false);

    // 2. 显式 --foreground 优先于 --daemon
    const r2 = await maybeDaemonizeServer({
      serviceName: "test-fg",
      entryPath,
      cwd: repoRoot,
      argv: ["--daemon", "--foreground"]
    });
    expect(r2.daemonized).toBe(false);

    // 3. --help 绝不转后台
    const r3 = await maybeDaemonizeServer({
      serviceName: "test-help",
      entryPath,
      cwd: repoRoot,
      argv: ["--daemon", "--help"]
    });
    expect(r3.daemonized).toBe(false);

    // 4. 后台子进程环境变量防止递归派生
    const prev = process.env._SCADA_WEB_DAEMON_CHILD;
    process.env._SCADA_WEB_DAEMON_CHILD = "1";
    try {
      const r4 = await maybeDaemonizeServer({
        serviceName: "test-child",
        entryPath,
        cwd: repoRoot,
        argv: ["--daemon"]
      });
      expect(r4.daemonized).toBe(false);
    } finally {
      if (prev === undefined) delete process.env._SCADA_WEB_DAEMON_CHILD;
      else process.env._SCADA_WEB_DAEMON_CHILD = prev;
    }
  });

  test("start.ps1 存在且支持默认 --daemon 与 -Foreground 前台调试", () => {
    const ps1 = readFileSync(resolve(repoRoot, "start.ps1"), "utf-8");
    expect(ps1).toContain("[switch]$Foreground");
    expect(ps1).toContain("--daemon");
    expect(ps1).toContain("--foreground");
  });
});
