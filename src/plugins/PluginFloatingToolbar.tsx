import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { AppPlugin } from "./types";

type LoadedPlugin = { manifest: AppPlugin["manifest"]; host: AppPlugin extends { setup: (host: infer H) => unknown } ? H : never; renderPanel?: AppPlugin["renderPanel"] };
export type ToolbarPosition = { left: number; top: number };
type ToolbarStorage = Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">>;

const POSITION_KEY = "graph-modeling-platform.plugin-toolbar-position";
const MIN_VISIBLE = 20;

function resolveStorage(): Storage | null {
  return typeof localStorage === "undefined" ? null : localStorage;
}

export function readToolbarPosition(storage: Pick<Storage, "getItem"> | null = resolveStorage(), viewport?: { width: number; height: number }): ToolbarPosition | null {
  try {
    const value = JSON.parse(storage?.getItem(POSITION_KEY) ?? "null");
    if (!value || !Number.isFinite(value.left) || !Number.isFinite(value.top)) return null;
    const width = viewport?.width ?? (typeof window === "undefined" ? Infinity : window.innerWidth);
    const height = viewport?.height ?? (typeof window === "undefined" ? Infinity : window.innerHeight);
    // 窗口变小后旧坐标可能落在视口外，读回时先拉回可见区域。
    return { left: Math.max(0, Math.min(value.left, width - MIN_VISIBLE)), top: Math.max(0, Math.min(value.top, height - MIN_VISIBLE)) };
  } catch {
    return null;
  }
}

export function writeToolbarPosition(position: ToolbarPosition, storage: ToolbarStorage | null = resolveStorage()) {
  try {
    storage?.setItem?.(POSITION_KEY, JSON.stringify(position));
  } catch {
    // 存储不可用只丢失位置记忆，不影响工具栏本身。
  }
}

export function readRightPanelOffset(viewportWidth: number, panel: { getBoundingClientRect(): { left: number }; classList: { contains(name: string): boolean } } | null): number {
  if (!panel || panel.classList.contains("hidden")) return 5;
  const left = panel.getBoundingClientRect().left;
  return left > 0 ? viewportWidth - left + 5 : 5;
}

export function PluginFloatingToolbar({ plugins, activePluginId, onOpen }: { plugins: readonly LoadedPlugin[]; activePluginId: string | null; onOpen: (id: string) => void }): ReactNode {
  const [position, setPosition] = useState<ToolbarPosition | null>(() => readToolbarPosition());
  const [panelOffset, setPanelOffset] = useState<number | null>(null);
  const positionRef = useRef(position);
  positionRef.current = position;
  const asideRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; left: number; top: number; width: number; height: number } | null>(null);

  // 右侧面板有浮动/停靠/隐藏多种布局，宽度也是可拖拽的，故按实际矩形测量；面板样式变化时重测。
  useEffect(() => {
    const shell = document.querySelector(".app-shell");
    if (!shell) return;
    const measure = () => setPanelOffset(readRightPanelOffset(window.innerWidth, shell.querySelector(".inspector-panel")));
    measure();
    window.addEventListener("resize", measure);
    const observer = new MutationObserver(measure);
    observer.observe(shell, { attributes: true, attributeFilter: ["class", "style"] });
    return () => {
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, []);

  if (!plugins.length) return null;

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const element = asideRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setPosition({
      left: Math.max(0, Math.min(drag.left + event.clientX - drag.startX, window.innerWidth - drag.width)),
      top: Math.max(0, Math.min(drag.top + event.clientY - drag.startY, window.innerHeight - drag.height))
    });
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (positionRef.current) writeToolbarPosition(positionRef.current);
  };

  return <aside ref={asideRef} className="plugin-floating-toolbar" style={position ? { left: position.left, top: position.top, right: "auto", transform: "none" } : panelOffset === null ? undefined : { right: panelOffset }} aria-label="已生效插件">
    <div className="plugin-floating-toolbar-handle" role="separator" aria-label="拖动工具栏" title="拖动工具栏" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp}>⋮⋮</div>
    {plugins.map(({ manifest }) => {
      const label = manifest.toolbar?.label ?? manifest.name ?? manifest.id;
      return <button key={manifest.id} type="button" className={activePluginId === manifest.id ? "active" : ""} title={label} aria-label={label} onClick={() => onOpen(manifest.id)}>{manifest.toolbar?.icon ?? "▣"}</button>;
    })}
  </aside>;
}
