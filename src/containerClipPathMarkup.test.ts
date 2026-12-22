// @ts-nocheck
// 守卫：容器裁剪框的 <clipPath> 里只能放图形元素（rect/circle/…）。
// 套一层 <g> 时浏览器会忽略这段内容 → 裁剪区为空 → 容器成员整体不可见（2026-12-22 真实事故）。
// clipPath 子元素只认图形是 SVG 1.1 的规定，React 侧不会有任何报错，只能靠这条源码断言兜住。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

// 相对测试文件定位,不依赖 vitest 的 CWD(IDE 单文件运行 / 子目录启动时会 ENOENT)
const CANVAS_AREA = fileURLToPath(new URL("./appExtracted/appCanvasArea.tsx", import.meta.url));

function containerClipPathBlock(): string {
  const source = readFileSync(CANVAS_AREA, "utf8");
  const start = source.indexOf("id={`container-clip-");
  if (start < 0) throw new Error("appCanvasArea.tsx 里找不到容器的 clipPath 定义");
  const end = source.indexOf("</clipPath>", start);
  if (end < 0) throw new Error("容器的 clipPath 定义没有闭合");
  // 注释里会提到 <g> 这个反面写法，断言前先剥掉 JSX 注释
  return source.slice(start, end).replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
}

describe("容器裁剪框 markup", () => {
  test("clipPath 内不得出现 <g>（浏览器忽略 → 成员不可见）", () => {
    const block = containerClipPathBlock();
    expect(block).not.toContain("<g ");
    expect(block).not.toContain("<g>");
  });

  test("变换挂在 rect 自身上", () => {
    const block = containerClipPathBlock();
    const rectStart = block.indexOf("<rect");
    expect(rectStart).toBeGreaterThan(0);
    expect(block.slice(rectStart)).toContain("transform=");
  });
});
