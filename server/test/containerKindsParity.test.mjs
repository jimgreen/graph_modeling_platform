// 容器 kind 清单 / 能流族现在只有一份实现（src/model/containerKinds.ts）：后端用 Node 原生 TS 直载，
// 本测试钉住「后端导出的别名仍与单源同源」——别名一旦被改回手写副本、或单源被谁改味，这里就红。
import { describe, expect, test } from "vitest";
import { CONTAINER_KINDS, LEGACY_CONTAINER_KINDS, containerCounterKey } from "../../src/model.ts";
import { STORED_CONTAINER_KINDS, storedContainerFamily } from "../projectStorageNormalization.mjs";
import { containerKindFamily, isContainerKind } from "../../src/model/containerKinds.ts";

const ALL_KINDS = [...CONTAINER_KINDS, ...LEGACY_CONTAINER_KINDS];

describe("容器常量 parity（后端副本 vs src/model.ts）", () => {
  test("后端别名直接委托单源：没有第二份手写实现", () => {
    for (const kind of [...ALL_KINDS, "ac-source", "ac-bus", ""]) {
      expect(storedContainerFamily(kind), kind).toBe((containerKindFamily(kind) ?? "ac_container").replace(/_container$/, ""));
      expect(STORED_CONTAINER_KINDS.has(kind), kind).toBe(isContainerKind(kind));
    }
  });

  test("容器 kind 清单逐项一致", () => {
    expect([...STORED_CONTAINER_KINDS].sort()).toEqual([...ALL_KINDS].sort());
  });

  test("容器族（= 能流 = E 容器表）一致：后端 storedContainerFamily 与 src containerCounterKey 同口径", () => {
    for (const kind of ALL_KINDS) {
      // src 侧池键 "ac_container" / "dc_container" / … → 族名去掉 "_container" 后缀
      expect(storedContainerFamily(kind), kind).toBe(containerCounterKey(kind).replace(/_container$/, ""));
    }
  });
});
