// 缓冲输入组件 — 延迟提交的表单输入控件

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ColorPicker, Input, Select, Button, type ColorPickerProps } from "antd";

const dirtyBufferedInputFlushers = new Set<() => boolean>();

/**
 * 同步刷出当前所有尚未提交的缓冲输入草稿（BufferedTextInput / BufferedTextarea / InlineEditableValue）。
 * 无脏草稿时 O(1) 短路返回 false；有脏草稿时经 flushSync 同步推进 React 状态且保留原输入焦点。
 */
export function flushActiveBufferedInput(): boolean {
  if (dirtyBufferedInputFlushers.size === 0) {
    return false;
  }
  let flushed = false;
  flushSync(() => {
    for (const flusher of Array.from(dirtyBufferedInputFlushers)) {
      if (flusher()) {
        flushed = true;
      }
    }
  });
  return flushed;
}

const { TextArea } = Input;

/* 颜色输入 */

const HEX_COLOR_INPUT_PATTERN = /^#[0-9a-f]{6}$/i;
const HEX_ALPHA_COLOR_INPUT_PATTERN = /^#[0-9a-f]{8}$/i;
const RGBA_COLOR_INPUT_PATTERN = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9]*\.?[0-9]+))?\s*\)$/i;
const TRANSPARENT_COLOR_VALUE = "transparent";

type BrowserEyeDropperConstructor = new () => {
  open: (options?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }>;
};

function getBrowserEyeDropper(): BrowserEyeDropperConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const ctor = (window as unknown as { EyeDropper?: unknown }).EyeDropper;
  return typeof ctor === "function" ? (ctor as BrowserEyeDropperConstructor) : null;
}

export async function pickColorWithEyeDropperOrFallback(
  fallbackInput: HTMLInputElement | null,
  onPicked: (hex: string) => void
): Promise<void> {
  const EyeDropperCtor = getBrowserEyeDropper();
  if (EyeDropperCtor) {
    try {
      const result = await new EyeDropperCtor().open();
      if (result && typeof result.sRGBHex === "string" && result.sRGBHex.trim()) {
        onPicked(result.sRGBHex.trim());
      }
    } catch {
      // 用户取消屏幕吸管取色时静默忽略
    }
    return;
  }
  fallbackInput?.click();
}

const isTransparentColorValue = (value: string | undefined, allowAlpha = false) => {
  const trimmed = String(value ?? "").trim().toLowerCase();
  if (trimmed === TRANSPARENT_COLOR_VALUE) {
    return true;
  }
  if (!allowAlpha) {
    return false;
  }
  if (HEX_ALPHA_COLOR_INPUT_PATTERN.test(trimmed)) {
    return Number.parseInt(trimmed.slice(7, 9), 16) === 0;
  }
  const rgbaMatch = RGBA_COLOR_INPUT_PATTERN.exec(trimmed);
  if (rgbaMatch && rgbaMatch[4] !== undefined) {
    return Number(rgbaMatch[4]) <= 0;
  }
  return false;
};

const extractOpaqueHexFromColor = (value: string, fallback: string): string => {
  const trimmed = String(value ?? "").trim();
  if (HEX_COLOR_INPUT_PATTERN.test(trimmed)) {
    return trimmed;
  }
  if (HEX_ALPHA_COLOR_INPUT_PATTERN.test(trimmed)) {
    return trimmed.slice(0, 7);
  }
  const rgbaMatch = RGBA_COLOR_INPUT_PATTERN.exec(trimmed);
  if (rgbaMatch) {
    const clampByte = (raw: string) => Math.max(0, Math.min(255, Number.parseInt(raw, 10) || 0));
    const toHex = (num: number) => num.toString(16).padStart(2, "0");
    return `#${toHex(clampByte(rgbaMatch[1]))}${toHex(clampByte(rgbaMatch[2]))}${toHex(clampByte(rgbaMatch[3]))}`;
  }
  return fallback;
};

const normalizeAlphaCapableColorValue = (value: string, fallback: string): string => {
  const trimmed = String(value ?? "").trim();
  if (
    HEX_COLOR_INPUT_PATTERN.test(trimmed) ||
    HEX_ALPHA_COLOR_INPUT_PATTERN.test(trimmed) ||
    RGBA_COLOR_INPUT_PATTERN.test(trimmed)
  ) {
    return trimmed;
  }
  return fallback;
};

export const colorInputValue = (value: string, fallback = "#ffffff") =>
  HEX_COLOR_INPUT_PATTERN.test(value) ? value : fallback;

const hexColorToCssRgb = (hex: string): string => {
  if (!HEX_COLOR_INPUT_PATTERN.test(hex)) {
    return hex;
  }
  const packed = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(packed >> 16) & 255},${(packed >> 8) & 255},${packed & 255})`;
};

const joinInlineOptionValues = (options: readonly InlineEditableValueOption[] | undefined): string | undefined => {
  if (!options || options.length === 0) {
    return undefined;
  }
  let out = String(options[0].value);
  for (let i = 1; i < options.length; i += 1) {
    out += `|${String(options[i].value)}`;
  }
  return out;
};

export type DeferredColorTriggerRenderState = {
  color: string;
  displayColor: string;
  transparent: boolean;
  open: boolean;
  openPicker: () => void;
};

export type DeferredColorInputProps = {
  value: string;
  fallback?: string;
  allowAlpha?: boolean;
  enableEyeDropper?: boolean;
  showTransparentButton?: boolean;
  showPanelTransparentButton?: boolean;
  renderTrigger?: (state: DeferredColorTriggerRenderState) => ReactNode;
  disabled?: boolean;
  modified?: boolean;
  className?: string;
  title?: string;
  "aria-label"?: string;
  onCommit: (value: string) => void;
};

function EyedropperSvgIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m2 22 1-1h3l9-9" />
      <path d="M3 21v-3l9-9" />
      <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
    </svg>
  );
}

export type ScreenColorEyedropperButtonProps = {
  fallbackValue?: string;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
  className?: string;
  onPick: (color: string) => void;
};

/** 屏幕吸管取色按钮：优先调用原生 EyeDropper API，环境不支持时降级至系统颜色拾取框。 */
export function ScreenColorEyedropperButton({
  fallbackValue = "#192586",
  disabled,
  title = "屏幕点击取色",
  "aria-label": ariaLabel = "屏幕点击取色",
  className,
  onPick
}: ScreenColorEyedropperButtonProps) {
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const safeFallback = colorInputValue(fallbackValue, "#192586");

  return (
    <span className="screen-color-eyedropper-wrap">
      <button
        type="button"
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        className={["screen-color-eyedropper-button", className].filter(Boolean).join(" ")}
        onClick={() => {
          if (!disabled) {
            void pickColorWithEyeDropperOrFallback(fallbackInputRef.current, onPick);
          }
        }}
      >
        <EyedropperSvgIcon />
      </button>
      <input
        ref={fallbackInputRef}
        type="color"
        tabIndex={-1}
        aria-hidden="true"
        className="screen-color-eyedropper-fallback-input"
        value={safeFallback}
        onChange={(event) => {
          if (!disabled && event.target.value) {
            onPick(event.target.value);
          }
        }}
      />
    </span>
  );
}

export function DeferredColorInput({
  value,
  fallback = "#ffffff",
  allowAlpha = false,
  enableEyeDropper = true,
  showTransparentButton = true,
  showPanelTransparentButton = false,
  renderTrigger,
  disabled,
  modified,
  className,
  title,
  "aria-label": ariaLabel,
  onCommit
}: DeferredColorInputProps) {
  const normalizedFallback = colorInputValue(fallback, "#ffffff");
  const normalizedOpaqueValue = allowAlpha
    ? extractOpaqueHexFromColor(value, normalizedFallback)
    : colorInputValue(value, normalizedFallback);
  const transparent = isTransparentColorValue(value, allowAlpha);
  const normalizedValue = allowAlpha
    ? (transparent ? normalizedOpaqueValue : normalizeAlphaCapableColorValue(value, normalizedOpaqueValue))
    : normalizedOpaqueValue;
  const normalizedCommittedValue = transparent ? TRANSPARENT_COLOR_VALUE : normalizedValue;
  const [draft, setDraft] = useState(normalizedOpaqueValue);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerColor, setPickerColor] = useState<ColorPickerProps["value"]>(normalizedValue);
  const draftRef = useRef(normalizedOpaqueValue);
  const pickerColorRef = useRef<ColorPickerProps["value"]>(normalizedValue);
  const committedRef = useRef(normalizedCommittedValue);
  const onCommitRef = useRef(onCommit);
  const previousColorRef = useRef<string | null>(null);
  const eyeDropperFallbackInputRef = useRef<HTMLInputElement | null>(null);

  const commitColor = (nextValue: string) => {
    if (allowAlpha) {
      if (isTransparentColorValue(nextValue, true)) {
        previousColorRef.current = extractOpaqueHexFromColor(nextValue, draftRef.current || normalizedFallback);
        if (committedRef.current !== TRANSPARENT_COLOR_VALUE) {
          committedRef.current = TRANSPARENT_COLOR_VALUE;
          onCommitRef.current(TRANSPARENT_COLOR_VALUE);
        }
        return;
      }
      const nextAlphaColor = normalizeAlphaCapableColorValue(nextValue, normalizedFallback);
      const nextOpaqueDraft = extractOpaqueHexFromColor(nextAlphaColor, normalizedFallback);
      draftRef.current = nextOpaqueDraft;
      setDraft(nextOpaqueDraft);
      if (nextAlphaColor !== committedRef.current) {
        committedRef.current = nextAlphaColor;
        onCommitRef.current(nextAlphaColor);
      }
      return;
    }
    const nextColor = colorInputValue(nextValue, normalizedFallback);
    draftRef.current = nextColor;
    setDraft(nextColor);
    if (nextColor !== committedRef.current) {
      committedRef.current = nextColor;
      onCommitRef.current(nextColor);
    }
  };

  const commitTransparent = () => {
    if (disabled) {
      return;
    }
    if (committedRef.current === TRANSPARENT_COLOR_VALUE) {
      // Restore previous color
      const restoreColor = previousColorRef.current || draftRef.current || normalizedFallback;
      previousColorRef.current = null;
      commitColor(restoreColor);
    } else {
      // Save current color and set to transparent
      previousColorRef.current = committedRef.current;
      committedRef.current = TRANSPARENT_COLOR_VALUE;
      onCommitRef.current(TRANSPARENT_COLOR_VALUE);
    }
  };

  const handleColorChange = (color: unknown, hex?: string) => {
    if (!disabled) {
      const colorObject = color as {
        toHexString?: () => string;
        toRgb?: () => { r: number; g: number; b: number; a?: number };
      } | null | undefined;
      if (allowAlpha && typeof colorObject?.toRgb === "function") {
        const rgb = colorObject.toRgb();
        if (typeof rgb?.a === "number" && rgb.a <= 0) {
          const toHex = (num: number) => Math.max(0, Math.min(255, Math.round(num))).toString(16).padStart(2, "0");
          previousColorRef.current = `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
          draftRef.current = previousColorRef.current;
          setDraft(previousColorRef.current);
          if (committedRef.current !== TRANSPARENT_COLOR_VALUE) {
            committedRef.current = TRANSPARENT_COLOR_VALUE;
            onCommitRef.current(TRANSPARENT_COLOR_VALUE);
          }
          return;
        }
      }
      const nextColor = typeof hex === "string" && hex.trim()
        ? hex
        : typeof colorObject?.toHexString === "function"
          ? colorObject.toHexString()
          : String(color ?? "");
      commitColor(nextColor);
    }
  };

  /** 弹窗内拖动/选色仅更新本地高精度草稿，不触发外部提交与画布重绘。 */
  const handlePickerDraftChange = (color: ColorPickerProps["value"]) => {
    if (disabled) {
      return;
    }
    pickerColorRef.current = color;
    setPickerColor(color);
  };

  const resetPickerDraftToCommitted = () => {
    const initial = allowAlpha
      ? (committedRef.current === TRANSPARENT_COLOR_VALUE
        ? draftRef.current
        : normalizeAlphaCapableColorValue(committedRef.current, draftRef.current))
      : draftRef.current;
    pickerColorRef.current = initial;
    setPickerColor(initial);
  };

  const handlePickerOpenChange = (nextOpen: boolean) => {
    if (disabled && nextOpen) {
      return;
    }
    resetPickerDraftToCommitted();
    setPickerOpen(nextOpen);
  };

  const handlePickerCancel = () => {
    resetPickerDraftToCommitted();
    setPickerOpen(false);
  };

  const handlePickerConfirm = () => {
    handleColorChange(pickerColorRef.current);
    setPickerOpen(false);
  };

  const handlePickerEyeDropper = () => {
    if (disabled) {
      return;
    }
    void pickColorWithEyeDropperOrFallback(eyeDropperFallbackInputRef.current, (pickedHex) => {
      pickerColorRef.current = pickedHex;
      setPickerColor(pickedHex);
    });
  };

  const handlePanelTransparentClick = () => {
    if (disabled) {
      return;
    }
    commitTransparent();
    setPickerOpen(false);
  };

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  useEffect(() => {
    committedRef.current = normalizedCommittedValue;
    draftRef.current = normalizedOpaqueValue;
    setDraft(normalizedOpaqueValue);
    if (!pickerOpen) {
      pickerColorRef.current = normalizedValue;
      setPickerColor(normalizedValue);
    }
  }, [normalizedCommittedValue, normalizedOpaqueValue, normalizedValue, pickerOpen]);

  const renderPopupPanel = (panel: ReactNode) => (
    <div
      className="deferred-color-picker-panel"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {panel}
      <div className="deferred-color-picker-footer">
        <div className="deferred-color-picker-footer-tools">
          {showPanelTransparentButton && (
            <button
              type="button"
              className={`deferred-color-picker-transparent ${transparent ? "active" : ""}`}
              title={transparent ? "恢复不透明颜色" : "设置为透明色"}
              aria-label={transparent ? "恢复不透明颜色" : "设置为透明色"}
              aria-pressed={transparent}
              onClick={handlePanelTransparentClick}
            >
              透明
            </button>
          )}
          {enableEyeDropper && (
            <button
              type="button"
              className="deferred-color-picker-eyedropper"
              title="从屏幕点击取色"
              aria-label="从屏幕点击取色"
              onClick={handlePickerEyeDropper}
            >
              <EyedropperSvgIcon />
              <span>取色</span>
            </button>
          )}
        </div>
        <button
          type="button"
          className="deferred-color-picker-cancel"
          onClick={handlePickerCancel}
        >
          取消
        </button>
        <button
          type="button"
          className="deferred-color-picker-confirm"
          onClick={handlePickerConfirm}
        >
          确认
        </button>
      </div>
    </div>
  );

  if (renderTrigger) {
    const triggerNode = renderTrigger({
      color: normalizedCommittedValue,
      displayColor: transparent ? TRANSPARENT_COLOR_VALUE : normalizedValue,
      transparent,
      open: pickerOpen,
      openPicker: () => handlePickerOpenChange(true)
    });
    return (
      <span className="deferred-color-custom-trigger-host">
        {pickerOpen ? (
          <ColorPicker
            value={pickerColor}
            open={pickerOpen}
            disabled={disabled}
            disabledAlpha={!allowAlpha}
            className={className}
            aria-label={ariaLabel}
            onOpenChange={handlePickerOpenChange}
            onChange={handlePickerDraftChange}
            panelRender={renderPopupPanel}
          >
            {triggerNode}
          </ColorPicker>
        ) : (
          triggerNode
        )}
        {pickerOpen && enableEyeDropper && (
          <input
            ref={eyeDropperFallbackInputRef}
            type="color"
            tabIndex={-1}
            aria-hidden="true"
            className="screen-color-eyedropper-fallback-input"
            value={draft}
            onChange={(event) => {
              if (!disabled && event.target.value) {
                pickerColorRef.current = event.target.value;
                setPickerColor(event.target.value);
              }
            }}
          />
        )}
      </span>
    );
  }

  return (
    <span
      className={`deferred-color-input ${transparent ? "transparent" : ""} ${disabled ? "disabled" : ""} ${modified ? "modified" : ""} ${pickerOpen ? "picker-open" : ""}`}
      data-modified={modified ? "true" : undefined}
      style={{ "--deferred-committed-color": draft } as CSSProperties}
    >
      {pickerOpen ? (
        <ColorPicker
          value={pickerColor}
          open={pickerOpen}
          disabled={disabled}
          disabledAlpha={!allowAlpha}
          className={className}
          aria-label={ariaLabel}
          onOpenChange={handlePickerOpenChange}
          onChange={handlePickerDraftChange}
          panelRender={renderPopupPanel}
        />
      ) : (
        <button
          type="button"
          disabled={disabled}
          title={title}
          aria-label={ariaLabel}
          className={[
            "ant-color-picker-trigger",
            "deferred-color-swatch-trigger",
            disabled ? "ant-color-picker-trigger-disabled" : "",
            className
          ].filter(Boolean).join(" ")}
          onClick={() => handlePickerOpenChange(true)}
        >
          <span className="ant-color-picker-color-block">
            <span
              className="ant-color-picker-color-block-inner"
              style={{ background: hexColorToCssRgb(draft) }}
            />
          </span>
        </button>
      )}
      {pickerOpen && enableEyeDropper && (
        <input
          ref={eyeDropperFallbackInputRef}
          type="color"
          tabIndex={-1}
          aria-hidden="true"
          className="screen-color-eyedropper-fallback-input"
          value={draft}
          onChange={(event) => {
            if (!disabled && event.target.value) {
              pickerColorRef.current = event.target.value;
              setPickerColor(event.target.value);
            }
          }}
        />
      )}
      {showTransparentButton && (
        <button
          type="button"
          className="deferred-color-transparent-button"
          disabled={disabled}
          title="设置为透明色"
          aria-label={ariaLabel ? `${ariaLabel}设为透明色` : "设置为透明色"}
          aria-pressed={transparent}
          onClick={commitTransparent}
        >
          无
        </button>
      )}
    </span>
  );
}

/* 缓冲文本输入 */

/* 缓冲提交的共享内核 */

/**
 * 「缓冲提交」的状态机：编辑期间只改本地草稿，失焦/提交键才回调 onCommit。
 *
 * BufferedTextInput 与 BufferedTextarea 曾各存一份 ~30 行的逐行相同实现
 * （唯一差别是提交键：单行 Enter、多行 Ctrl/Cmd+Enter）。改一处判定漏另一处，
 * 两者的行为就会分叉 —— 而它们本该完全一致。
 *
 * `shouldCommit` 由调用方给，把「按哪个键算提交」这一条差异留在薄壳里。
 */
function useBufferedCommit<T extends HTMLElement>(
  value: string | number,
  disabled: boolean | undefined,
  onCommit: (value: string) => void,
  shouldCommit: (event: ReactKeyboardEvent<T>) => boolean
) {
  const normalizedValue = String(value ?? "");
  const [draftValue, setDraftValue] = useState(normalizedValue);
  const draftValueRef = useRef(normalizedValue);
  const committedValueRef = useRef(normalizedValue);
  const onCommitRef = useRef(onCommit);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  /**
   * Escape 的 revertDraft() 与紧随其后的 blur() 在**同一个同步块**里。
   *
   * blur() 会立刻派发 onBlur，而 setState 是批处理的 —— 那一刻组件还没重渲染，
   * onBlur 拿到的仍是回退前那次渲染的闭包，其中 draftValue 还是用户刚敲的字。
   * 于是 commitValue 里的去重判定 `nextValue !== committedValueRef.current` 成立，
   * 「按取消」实际变成了「提交」。
   *
   * 标志位只吞掉这一次 blur 的提交，并在当前同步块结束后的 microtask 里自动放开：
   * 必须自动放开而不是靠「下一次 blur 消费」，因为调用方的 onKeyDown 会**先**于本组件
   * 的判定执行，它可以自己把输入框 blur 掉而 preventDefault；那样 revertDraft 设的标志
   * 就等不到随后的 blur 来消费，会把用户之后正常编辑后的一次真实提交也吞掉。
   */
  const revertingRef = useRef(false);
  const flusherRef = useRef<(() => boolean) | null>(null);
  if (!flusherRef.current) {
    flusherRef.current = () => {
      dirtyBufferedInputFlushers.delete(flusherRef.current!);
      if (disabledRef.current || revertingRef.current) {
        return false;
      }
      const nextValue = draftValueRef.current;
      if (nextValue !== committedValueRef.current) {
        committedValueRef.current = nextValue;
        onCommitRef.current(nextValue);
        return true;
      }
      return false;
    };
  }

  const updateDraftValue = (nextValue: string) => {
    draftValueRef.current = nextValue;
    setDraftValue(nextValue);
    const flusher = flusherRef.current!;
    if (!disabledRef.current && nextValue !== committedValueRef.current) {
      dirtyBufferedInputFlushers.add(flusher);
    } else {
      dirtyBufferedInputFlushers.delete(flusher);
    }
  };

  const commitValue = (nextValue: string) => {
    dirtyBufferedInputFlushers.delete(flusherRef.current!);
    if (disabled) {
      return;
    }
    draftValueRef.current = nextValue;
    if (nextValue !== committedValueRef.current) {
      committedValueRef.current = nextValue;
      onCommitRef.current(nextValue);
    }
  };

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  useEffect(() => {
    draftValueRef.current = normalizedValue;
    dirtyBufferedInputFlushers.delete(flusherRef.current!);
    committedValueRef.current = normalizedValue;
    setDraftValue(normalizedValue);
  }, [normalizedValue]);

  useEffect(() => {
    const flusher = flusherRef.current!;
    return () => {
      dirtyBufferedInputFlushers.delete(flusher);
    };
  }, []);

  return {
    draftValue,
    setDraftValue: updateDraftValue,
    commitValue,
    commitDraft: () => {
      if (revertingRef.current) {
        return;
      }
      commitValue(draftValueRef.current);
    },
    revertDraft: () => {
      revertingRef.current = true;
      dirtyBufferedInputFlushers.delete(flusherRef.current!);
      draftValueRef.current = committedValueRef.current;
      setDraftValue(committedValueRef.current);
      queueMicrotask(() => {
        revertingRef.current = false;
      });
    }
  };
}

export type BufferedTextInputProps = {
  value: string | number;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
  id?: string;
  name?: string;
  type?: string;
  min?: string | number;
  max?: string | number;
  step?: string | number;
  list?: string;
  placeholder?: string;
  inputMode?: "none" | "text" | "tel" | "url" | "email" | "numeric" | "decimal" | "search";
  title?: string;
  autoFocus?: boolean;
  style?: CSSProperties;
  "aria-label"?: string;
  onClick?: (event: MouseEvent<HTMLInputElement>) => void;
  onDoubleClick?: (event: MouseEvent<HTMLInputElement>) => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  suffix?: ReactNode;
  onCommit: (value: string) => void;
};

export function BufferedTextInput({
  value,
  disabled,
  onCommit,
  ...inputProps
}: BufferedTextInputProps) {
  const { draftValue, setDraftValue, commitValue, commitDraft, revertDraft } = useBufferedCommit<HTMLInputElement>(
    value,
    disabled,
    onCommit,
    (event) => event.key === "Enter"
  );

  return (
    <Input
      {...inputProps}
      value={draftValue}
      disabled={disabled}
      onChange={(event) => setDraftValue(event.target.value)}
      onBlur={commitDraft}
      onKeyDown={(event) => {
        inputProps.onKeyDown?.(event as any);
        if (event.defaultPrevented) {
          return;
        }
        if (event.key === "Enter") {
          commitValue((event.target as HTMLInputElement).value);
          (event.target as HTMLInputElement).blur();
        } else if (event.key === "Escape") {
          revertDraft();
          (event.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/* 属性表的行内编辑器：浏览态显示文本，点击后才进入输入/下拉状态。 */
export type InlineEditableValueOption = {
  value: string;
  label?: ReactNode;
  disabled?: boolean;
};

export type InlineEditableValueProps = {
  value: string | number;
  displayValue?: ReactNode;
  options?: readonly InlineEditableValueOption[];
  /** Whether the value differs from the last persisted value. */
  modified?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
  type?: string;
  multiline?: boolean;
  rows?: number;
  min?: string | number;
  max?: string | number;
  step?: string | number;
  title?: string;
  "aria-label"?: string;
  onCommit: (value: string) => void;
};

export function InlineEditableValue({
  value,
  displayValue,
  options,
  modified,
  disabled,
  readOnly,
  className,
  type,
  multiline,
  rows,
  min,
  max,
  step,
  title,
  "aria-label": ariaLabel,
  onCommit
}: InlineEditableValueProps) {
  const normalizedValue = String(value ?? "");
  const [editing, setEditing] = useState(false);
  const [draftValue, setDraftValue] = useState(normalizedValue);
  const [selectOpen, setSelectOpen] = useState(false);
  const draftValueRef = useRef(normalizedValue);
  const normalizedValueRef = useRef(normalizedValue);
  normalizedValueRef.current = normalizedValue;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const committedInSessionRef = useRef(false);
  const flusherRef = useRef<(() => boolean) | null>(null);
  if (!flusherRef.current) {
    flusherRef.current = () => {
      dirtyBufferedInputFlushers.delete(flusherRef.current!);
      if (committedInSessionRef.current) {
        return false;
      }
      if (draftValueRef.current !== normalizedValueRef.current) {
        committedInSessionRef.current = true;
        const nextValue = draftValueRef.current;
        normalizedValueRef.current = nextValue;
        onCommitRef.current(nextValue);
        setEditing(false);
        return true;
      }
      return false;
    };
  }

  useEffect(() => {
    if (!editing) {
      draftValueRef.current = normalizedValue;
      dirtyBufferedInputFlushers.delete(flusherRef.current!);
      setDraftValue(normalizedValue);
    }
  }, [editing, normalizedValue]);

  useEffect(() => {
    const flusher = flusherRef.current!;
    return () => {
      dirtyBufferedInputFlushers.delete(flusher);
    };
  }, []);

  const activate = () => {
    if (disabled || readOnly) {
      return;
    }
    committedInSessionRef.current = false;
    draftValueRef.current = normalizedValue;
    dirtyBufferedInputFlushers.delete(flusherRef.current!);
    setDraftValue(normalizedValue);
    setEditing(true);
    setSelectOpen(Boolean(options?.length));
  };

  const commitText = () => {
    dirtyBufferedInputFlushers.delete(flusherRef.current!);
    if (committedInSessionRef.current) {
      return;
    }
    committedInSessionRef.current = true;
    onCommitRef.current(draftValueRef.current);
    setEditing(false);
  };

  const cancelText = () => {
    dirtyBufferedInputFlushers.delete(flusherRef.current!);
    committedInSessionRef.current = true;
    draftValueRef.current = normalizedValue;
    setDraftValue(normalizedValue);
    setEditing(false);
  };

  const currentOption = options?.find((option) => String(option.value) === normalizedValue);
  const shownValue =
    displayValue ??
    (currentOption ? currentOption.label ?? String(currentOption.value) : undefined) ??
    normalizedValue;
  const sharedClassName = [
    "inline-property-value",
    modified ? "modified" : "",
    className
  ].filter(Boolean).join(" ");
  const modifiedAttributes = modified ? { "data-modified": "true" as const } : {};

  if (disabled || readOnly) {
    return <span {...modifiedAttributes} className={`${sharedClassName} read-only`} title={title} aria-label={ariaLabel}>{shownValue || "\u00a0"}</span>;
  }

  if (!editing) {
    return (
      <button
        type="button"
        className={sharedClassName}
        title={title}
        aria-label={ariaLabel}
        {...modifiedAttributes}
        data-inline-option-values={joinInlineOptionValues(options)}
        onClick={activate}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
          }
        }}
      >
        {shownValue || "\u00a0"}
      </button>
    );
  }

  const optionList = options?.map((option) => ({
    value: String(option.value),
    label: option.label ?? String(option.value),
    disabled: option.disabled
  }));

  if (optionList && optionList.length > 0) {
    return (
      <Select
        className={`${sharedClassName} editor`}
        value={normalizedValue}
        open={selectOpen}
        popupMatchSelectWidth={false}
        autoFocus
        title={title}
        aria-label={ariaLabel}
        {...modifiedAttributes}
        options={optionList}
        onChange={(nextValue) => {
          onCommit(String(nextValue ?? ""));
          setSelectOpen(false);
          setEditing(false);
        }}
        onOpenChange={(open) => {
          setSelectOpen(open);
          if (!open) {
            setEditing(false);
          }
        }}
      />
    );
  }

  const inputProps = {
    className: `${sharedClassName} editor`,
    autoFocus: true,
    value: draftValue,
    title,
    "aria-label": ariaLabel,
    ...modifiedAttributes,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const nextValue = event.target.value;
      draftValueRef.current = nextValue;
      setDraftValue(nextValue);
      const flusher = flusherRef.current!;
      if (nextValue !== normalizedValueRef.current) {
        dirtyBufferedInputFlushers.add(flusher);
      } else {
        dirtyBufferedInputFlushers.delete(flusher);
      }
    },
    onBlur: commitText,
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.key === "Enter" && !multiline) {
        event.preventDefault();
        commitText();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelText();
      }
    }
  };
  return multiline ? (
    <TextArea {...inputProps} rows={rows ?? 4} />
  ) : (
    <Input {...inputProps} type={type} min={min} max={max} step={step} />
  );
}

/* 缓冲文本域 */

export type BufferedTextareaProps = {
  value: string | number;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
  id?: string;
  name?: string;
  rows?: number;
  placeholder?: string;
  spellCheck?: boolean;
  autoFocus?: boolean;
  style?: CSSProperties;
  "aria-label"?: string;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  onCommit: (value: string) => void;
};

export function BufferedTextarea({
  value,
  disabled,
  onCommit,
  ...textareaProps
}: BufferedTextareaProps) {
  const { draftValue, setDraftValue, commitValue, commitDraft, revertDraft } = useBufferedCommit<HTMLTextAreaElement>(
    value,
    disabled,
    onCommit,
    (event) => (event.ctrlKey || event.metaKey) && event.key === "Enter"
  );

  return (
    <TextArea
      {...textareaProps}
      value={draftValue}
      disabled={disabled}
      onChange={(event) => setDraftValue(event.target.value)}
      onBlur={commitDraft}
      onKeyDown={(event) => {
        textareaProps.onKeyDown?.(event as any);
        if (event.defaultPrevented) {
          return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          commitValue((event.target as HTMLTextAreaElement).value);
          (event.target as HTMLTextAreaElement).blur();
        } else if (event.key === "Escape") {
          revertDraft();
          (event.target as HTMLTextAreaElement).blur();
        }
      }}
    />
  );
}
