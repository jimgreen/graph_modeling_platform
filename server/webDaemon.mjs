/**
 * Node.js Web 服务后台脱离运行公共助手。
 *
 * 目标：
 * 1. Windows / POSIX 下将 Web 服务彻底脱离终端控制台运行，关闭启动窗口不停止服务；
 * 2. 兼容自动化测试与外部托管：
 *    - 传 `--foreground` 或设 `SCADA_FOREGROUND=1`：留在前台运行；
 *    - 传 `--daemon` / `--background` 或设 `SCADA_DAEMON=1`：强制后台脱离运行；
 *    - 交互式终端（`stdin.isTTY && stdout.isTTY`）且非 `VITEST` / `NODE_ENV=test` / 非后台子进程：默认自动转后台；
 *    - 非交互式管道或测试环境下默认留在当前进程，避免破坏单元测试。
 */

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DAEMON_CHILD_ENV = "_SCADA_WEB_DAEMON_CHILD";
const DAEMON_FLAGS = new Set(["--daemon", "--background"]);
const FOREGROUND_FLAGS = new Set(["--foreground"]);
const HELP_FLAGS = new Set(["-h", "--help", "--version"]);

function envTruthy(name, env = process.env) {
  const raw = String(env?.[name] ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function inTestEnvironment(env = process.env) {
  if (env?.VITEST) return true;
  if (String(env?.NODE_ENV ?? "").trim().toLowerCase() === "test") return true;
  return false;
}

function isInteractiveConsole(env = process.env) {
  if (inTestEnvironment(env)) return false;
  try {
    return Boolean(process.stdin?.isTTY && process.stdout?.isTTY);
  } catch {
    return false;
  }
}

function sanitizeServiceName(serviceName) {
  const cleaned = String(serviceName || "web")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "web";
}

function tailLogText(filePath, maxBytes = 4096) {
  try {
    const buf = readFileSync(filePath);
    const slice = buf.length > maxBytes ? buf.subarray(buf.length - maxBytes) : buf;
    return slice.toString("utf-8").trim();
  } catch {
    return "";
  }
}

function formatLocalTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

/**
 * 剥离 `--daemon` / `--background` / `--foreground` 参数。
 * @param {string[]} [argv]
 * @returns {{ cleanArgs: string[], explicitDaemon: boolean, explicitForeground: boolean }}
 */
export function stripDaemonFlags(argv = process.argv.slice(2)) {
  const cleanArgs = [];
  let explicitDaemon = false;
  let explicitForeground = false;
  for (const token of argv) {
    if (DAEMON_FLAGS.has(token)) {
      explicitDaemon = true;
    } else if (FOREGROUND_FLAGS.has(token)) {
      explicitForeground = true;
    } else {
      cleanArgs.push(token);
    }
  }
  return { cleanArgs, explicitDaemon, explicitForeground };
}

/**
 * 按需将当前 Node Web 服务转入脱离终端的后台守护进程。
 *
 * @param {object} options
 * @param {string} options.serviceName 服务标识名（用于日志文件与 PID 文件命名）
 * @param {string} options.entryPath 入口脚本绝对路径
 * @param {string} [options.cwd] 工作目录
 * @param {string} [options.logDir] 日志目录（默认 `<cwd>/logs`）
 * @param {string} [options.urlHint] 访问地址提示
 * @param {string[]} [options.argv] 命令行参数列表（默认 `process.argv.slice(2)`）
 * @param {number} [options.waitMs=800] 启动后确认子进程未秒退的等待毫秒数
 * @param {boolean} [options.exitOnDaemonize=true] 成功拉起后台子进程后是否直接退出父进程
 * @returns {Promise<{ daemonized: boolean, cleanArgs: string[], pid?: number, pidPath?: string, stdoutPath?: string, stderrPath?: string }>}
 */
export async function maybeDaemonizeServer({
  serviceName,
  entryPath,
  cwd = process.cwd(),
  logDir,
  urlHint = "",
  argv = process.argv.slice(2),
  waitMs = 800,
  exitOnDaemonize = true
}) {
  const { cleanArgs, explicitDaemon, explicitForeground } = stripDaemonFlags(argv);

  // 帮助或版本参数绝不转后台
  if (cleanArgs.some((tok) => HELP_FLAGS.has(tok))) {
    return { daemonized: false, cleanArgs };
  }

  // 已是后台派生的守护子进程，直接在当前进程运行
  if (process.env[DAEMON_CHILD_ENV] === "1") {
    return { daemonized: false, cleanArgs };
  }

  // 显式指定前台运行
  if (explicitForeground || envTruthy("SCADA_FOREGROUND")) {
    return { daemonized: false, cleanArgs };
  }

  const wantDaemon = explicitDaemon || envTruthy("SCADA_DAEMON") || isInteractiveConsole();
  if (!wantDaemon) {
    return { daemonized: false, cleanArgs };
  }

  const workDir = resolve(cwd);
  const targetLogDir = resolve(logDir ?? join(workDir, "logs"));
  mkdirSync(targetLogDir, { recursive: true });

  const safeName = sanitizeServiceName(serviceName);
  const stdoutPath = join(targetLogDir, `${safeName}.stdout.log`);
  const stderrPath = join(targetLogDir, `${safeName}.stderr.log`);
  const pidPath = join(targetLogDir, `${safeName}.pid`);

  const banner = `\n=== [${formatLocalTimestamp()}] starting ${serviceName} ===\n`;
  const outFd = openSync(stdoutPath, "a");
  const errFd = openSync(stderrPath, "a");
  let child;
  try {
    writeFileSync(outFd, banner, "utf-8");
    child = spawn(process.execPath, [resolve(entryPath), ...cleanArgs], {
      cwd: workDir,
      env: { ...process.env, [DAEMON_CHILD_ENV]: "1" },
      detached: true,
      windowsHide: true,
      stdio: ["ignore", outFd, errFd]
    });
  } finally {
    try {
      closeSync(outFd);
    } catch {
      // ignore
    }
    try {
      closeSync(errFd);
    } catch {
      // ignore
    }
  }

  // 等待确认子进程未立即异常退出
  const confirmMs = Math.max(200, Number(waitMs) || 800);
  const earlyExit = await new Promise((resolveWait) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener("exit", onExit);
      child.removeListener("error", onError);
      resolveWait(result);
    };
    const onExit = (code, signal) => done({ exited: true, code, signal });
    const onError = (error) => done({ exited: true, error });
    child.once("exit", onExit);
    child.once("error", onError);
    const timer = setTimeout(() => done({ exited: false }), confirmMs);
  });

  if (earlyExit.exited) {
    const errTail = tailLogText(stderrPath) || tailLogText(stdoutPath);
    const detail = earlyExit.error
      ? String(earlyExit.error.message || earlyExit.error)
      : `code=${earlyExit.code ?? "null"}${earlyExit.signal ? `, signal=${earlyExit.signal}` : ""}`;
    console.error(`[启动失败] ${serviceName} 后台进程已退出 (${detail})`);
    if (errTail) {
      console.error(errTail);
    }
    const exitCode = typeof earlyExit.code === "number" && earlyExit.code !== 0 ? earlyExit.code : 1;
    if (exitOnDaemonize) {
      process.exit(exitCode);
    }
    throw new Error(`${serviceName} 后台进程启动失败 (${detail})`);
  }

  child.unref();

  try {
    writeFileSync(pidPath, `${child.pid}\n`, "utf-8");
  } catch {
    // 忽略 PID 文件写入权限等非致命错误
  }

  const parts = [`[后台运行] ${serviceName} 已脱离终端启动 (PID=${child.pid})`];
  if (urlHint) {
    parts.push(`地址: ${urlHint}`);
  }
  parts.push(`日志: ${stdoutPath}`);
  parts.push("关闭当前窗口不会停止服务（前台调试请加 --foreground）");
  console.log(parts.join(" | "));

  if (exitOnDaemonize) {
    process.exit(0);
  }
  return { daemonized: true, cleanArgs, pid: child.pid, pidPath, stdoutPath, stderrPath };
}
