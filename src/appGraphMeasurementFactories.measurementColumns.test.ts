// computeMeasurementColumnPositions：量测框内一列（标签/值/单位）的三段 x 分界。
// 纯算术，但列序号偏移最容易写错（-width/2 起、列间距两段），三条都要钉死。
import { describe, expect, test } from "vitest";

import {
  computeMeasurementColumnPositions,
  computeMeasurementVisibleContentBox
} from "./appExtracted/appGraphMeasurementFactories";

const metrics = (columnMetrics: Array<{ labelWidth: number; valueWidth: number; unitWidth: number }>) => ({
  width: 200,
  columnWidth: 100,
  columnMetrics,
  interColumnGap: 4
});

describe("computeMeasurementColumnPositions", () => {
  test("第 0 列从 -width/2 起，标签宽度直接推进", () => {
    const result = computeMeasurementColumnPositions(metrics([{ labelWidth: 20, valueWidth: 30, unitWidth: 5 }]), 0);

    expect(result.labelEndX).toBe(-100 + 20);
    expect(result.valueEndX).toBe(-100 + 20 + 4 + 30);
    expect(result.unitStartX).toBe(-100 + 20 + 4 + 30 + 4);
  });

  test("第 1 列整体右移一个 columnWidth", () => {
    const first = computeMeasurementColumnPositions(
      metrics([{ labelWidth: 20, valueWidth: 30, unitWidth: 5 }, { labelWidth: 20, valueWidth: 30, unitWidth: 5 }]),
      0
    );
    const second = computeMeasurementColumnPositions(
      metrics([{ labelWidth: 20, valueWidth: 30, unitWidth: 5 }, { labelWidth: 20, valueWidth: 30, unitWidth: 5 }]),
      1
    );

    expect(second.labelEndX - first.labelEndX).toBe(100);
  });

  test("两列宽度不同时各用自己的 columnMetric", () => {
    const m = metrics([
      { labelWidth: 10, valueWidth: 10, unitWidth: 0 },
      { labelWidth: 40, valueWidth: 60, unitWidth: 0 }
    ]);

    expect(computeMeasurementColumnPositions(m, 1)).toEqual({
      labelEndX: -100 + 100 + 40,
      valueEndX: -100 + 100 + 40 + 4 + 60,
      unitStartX: -100 + 100 + 40 + 4 + 60 + 4
    });
  });

  test("unitWidth 不参与三段分界（只影响列总宽）", () => {
    const narrow = computeMeasurementColumnPositions(metrics([{ labelWidth: 10, valueWidth: 10, unitWidth: 0 }]), 0);
    const wide = computeMeasurementColumnPositions(metrics([{ labelWidth: 10, valueWidth: 10, unitWidth: 99 }]), 0);

    expect(narrow).toEqual(wide);
  });
});

describe("computeMeasurementVisibleContentBox", () => {
  test("大字号 24px 且关闭标签（14 空格）时，左边界紧贴可见数值，不包含左侧 168px 透明空白", () => {
    const labelWidth = 14 * 12;
    const valueWidth = 9 * 12;
    const unitWidth = 5 * 12;
    const totalWidth = labelWidth + valueWidth + unitWidth + 12;
    const box = computeMeasurementVisibleContentBox({
      rows: [
        { labelText: "              ", valueText: "    0.0  ", unitText: "MPa", fontSize: 24 },
        { labelText: "              ", valueText: "    0.0  ", unitText: "Nm3/h", fontSize: 24 }
      ],
      width: totalWidth,
      height: 52,
      columns: 1,
      columnWidth: totalWidth,
      columnMetrics: [{ labelWidth, valueWidth, unitWidth }],
      interColumnGap: 6
    });

    // 旧逻辑左边界为 -totalWidth/2 = -174，新逻辑应收缩到紧贴 "0.0" 左侧（> 0）
    expect(box.x).toBeGreaterThan(30);
    expect(box.x).toBeLessThan(60);
    // 右边界应完整覆盖最长单位 "Nm3/h"
    expect(box.x + box.width).toBeGreaterThan(215);
    expect(box.width).toBeLessThan(totalWidth * 0.65);
  });

  test("存在短标签（如 P）时紧致包覆标签与数值单位，仍显著小于固定 14 字符理论宽", () => {
    const labelWidth = 14 * 12;
    const valueWidth = 9 * 12;
    const unitWidth = 2 * 12;
    const totalWidth = labelWidth + valueWidth + unitWidth + 12;
    const box = computeMeasurementVisibleContentBox({
      rows: [{ labelText: "             P", valueText: "    0.0  ", unitText: "kW", fontSize: 24 }],
      width: totalWidth,
      height: 26,
      columns: 1,
      columnWidth: totalWidth,
      columnMetrics: [{ labelWidth, valueWidth, unitWidth }],
      interColumnGap: 6
    });

    const { labelEndX } = computeMeasurementColumnPositions(
      { width: totalWidth, columnWidth: totalWidth, columnMetrics: [{ labelWidth, valueWidth, unitWidth }], interColumnGap: 6 },
      0
    );
    expect(box.x).toBeLessThan(labelEndX);
    expect(box.x).toBeGreaterThan(-totalWidth / 2 + 120);
    expect(box.width).toBeLessThan(totalWidth);
  });

  test("无单位时不把定宽尾随空格计入右边界，且全空行安全回退理论框", () => {
    const singleBox = computeMeasurementVisibleContentBox({
      rows: [{ labelText: "              ", valueText: "   12.5  ", unitText: "", fontSize: 20 }],
      width: 240,
      height: 22,
      columns: 1,
      columnWidth: 240,
      columnMetrics: [{ labelWidth: 140, valueWidth: 90, unitWidth: 0 }],
      interColumnGap: 6
    });
    expect(singleBox.x).toBeGreaterThan(20);
    expect(singleBox.width).toBeLessThan(100);

    const emptyFallback = computeMeasurementVisibleContentBox({
      rows: [{ labelText: "              ", valueText: "         ", unitText: "", fontSize: 12 }],
      width: 180,
      height: 20,
      columns: 1,
      columnWidth: 180,
      columnMetrics: [{ labelWidth: 84, valueWidth: 54, unitWidth: 0 }],
      interColumnGap: 6
    });
    expect(emptyFallback).toEqual({ x: -90, y: -10, width: 180, height: 20 });
  });
});
