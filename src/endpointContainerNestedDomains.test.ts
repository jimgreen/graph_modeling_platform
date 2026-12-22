// 多层嵌套端点容器的校验域（t4）：子端点容器算父域成员，其内部自成子域，互不混算；
// 跨边界判定与连线拦截（validateConnectionEndpointRules）必须同一口径 —— 见 model.ts 的 endpointContainerDomainIds。
import { describe, expect, test } from "vitest";
import { createDefaultNode, type Edge, type ModelNode } from "./model.ts";
import { validateTopology, validateConnectionEndpointRules } from "./model-routing.ts";
import {
  endpointContainerValidationDomains,
  normalizeDeviceOperatingLimitsAfterTopology,
  topologyExcludedNodeIds,
  topologyValidationInput
} from "./routing/electricalTopology.ts";

function link(id: string, sourceId: string, targetId: string): Edge {
  return { id, sourceId, targetId, sourceTerminalId: "t1", targetTerminalId: "t1" };
}

/** 父端点容器 P ⊃ { 成员 m, 子端点容器 C ⊃ { d1, d2 } },另有外部设备 outside */
function nestedGraph() {
  const parent = createDefaultNode("ac-endpoint-container", { x: 100, y: 100 });
  const member = createDefaultNode("ac-load", { x: 160, y: 100 });
  const child = createDefaultNode("ac-endpoint-container", { x: 200, y: 200 });
  const d1 = createDefaultNode("ac-source", { x: 200, y: 260 });
  const d2 = createDefaultNode("ac-load", { x: 260, y: 260 });
  const outside = createDefaultNode("ac-load", { x: 900, y: 100 });
  member.containerId = parent.id;
  child.containerId = parent.id;
  d1.containerId = child.id;
  d2.containerId = child.id;
  // 域划分只在「内部是否拓扑检查」开启时成立（参数默认关，关掉时内部整体不检查）
  parent.params.container_topology_check = "1";
  child.params.container_topology_check = "1";
  const nodes: ModelNode[] = [parent, member, child, d1, d2, outside];
  return { nodes, parent, member, child, d1, d2, outside };
}

describe("多层嵌套端点容器的拓扑校验域", () => {
  test("域按最近端点容器祖先划分:子容器是父域成员,其内部自成子域", () => {
    const { nodes, parent, member, child, d1, d2 } = nestedGraph();
    const { domains, crossBoundaryEdges } = endpointContainerValidationDomains(nodes, []);

    expect(domains.map((domain) => domain.containerId)).toEqual([parent.id, child.id]);
    expect(domains[0].nodes.map((node) => node.id)).toEqual([member.id, child.id]);
    // 父容器自身是顶层 → 不在任何域里
    expect(domains[0].nodes.some((node) => node.id === parent.id)).toBe(false);
    expect(domains[1].nodes.map((node) => node.id)).toEqual([d1.id, d2.id]);
    expect(crossBoundaryEdges).toEqual([]);
  });

  test("外部拓扑剔除全部有端点容器祖先的节点(含子容器自身)", () => {
    const { nodes, parent, member, child, d1, d2, outside } = nestedGraph();
    const excluded = topologyExcludedNodeIds(nodes);
    expect([...excluded].sort()).toEqual([child.id, d1.id, d2.id, member.id].sort());
    expect(topologyValidationInput(nodes, []).nodes.map((node) => node.id)).toEqual([parent.id, outside.id]);
  });

  test("边按两端域归档:同域入域、跨域入 crossBoundaryEdges", () => {
    const { nodes, parent, member, child, d1, d2, outside } = nestedGraph();
    const sameParentDomain = link("e-parent-domain", member.id, child.id);
    const insideChild = link("e-child-internal", d1.id, d2.id);
    const crossDepth = link("e-cross-depth", d1.id, outside.id);
    const { domains, crossBoundaryEdges } = endpointContainerValidationDomains(nodes, [
      sameParentDomain,
      insideChild,
      crossDepth
    ]);

    expect(domains.find((domain) => domain.containerId === parent.id)?.edges).toEqual([sameParentDomain]);
    expect(domains.find((domain) => domain.containerId === child.id)?.edges).toEqual([insideChild]);
    expect(crossBoundaryEdges).toEqual([crossDepth]);
    // 父容器自身端子 ↔ 外部设备:容器对外合法,谁都不属于域 → 不算跨域
    const containerOutside = link("e-container-outside", parent.id, outside.id);
    expect(endpointContainerValidationDomains(nodes, [containerOutside]).crossBoundaryEdges).toEqual([]);
  });

  test("validateTopology 仍按域递归校验,并报跨边界连线", () => {
    const { nodes, d1, outside } = nestedGraph();
    const errors = validateTopology(nodes, [link("e-cross", d1.id, outside.id)], {
      includeVoltageSetpointDeviations: false
    });
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "endpoint-container-external-link", edgeId: "e-cross" })
      ])
    );
  });

  test("连线拦截与校验域同口径:子容器算父域成员,其内部节点不得出父域", () => {
    const { nodes, parent, member, child, d1, outside } = nestedGraph();
    // 子容器 ↔ 父域内成员:同域,允许
    expect(validateConnectionEndpointRules(nodes, [], link("e-ok", child.id, member.id))).toEqual([]);
    // 子容器内部设备 ↔ 外部设备:禁止
    expect(validateConnectionEndpointRules(nodes, [], link("e-bad-deep", d1.id, outside.id))).toEqual([
      expect.objectContaining({ type: "endpoint-container-external-link" })
    ]);
    // 子容器自身 ↔ 外部设备:它已嵌套在父容器里,同样禁止(旧写法只看直接父级,会误判为合法)
    expect(validateConnectionEndpointRules(nodes, [], link("e-bad-child", child.id, outside.id))).toEqual([
      expect.objectContaining({ type: "endpoint-container-external-link" })
    ]);
    // 父容器自身 ↔ 外部设备:顶层容器对外合法
    expect(validateConnectionEndpointRules(nodes, [], link("e-ok-parent", parent.id, outside.id))).toEqual([]);
  });

  test("参数归一化递归覆盖各级成员:容器两层的成员照样被夹回区间", () => {
    const { nodes, d1 } = nestedGraph();
    const deepLoad = { ...d1, kind: "ac-load" as const, params: { ...d1.params, p_set: "99999" } };
    const target = nodes.map((node) => (node.id === d1.id ? deepLoad : node));
    const { corrections } = normalizeDeviceOperatingLimitsAfterTopology(target);
    const deepCorrections = corrections.filter((correction) => correction.nodeId === deepLoad.id);
    expect(deepCorrections.map((correction) => correction.paramKey)).toContain("p_set");
    expect(Number(deepCorrections.find((correction) => correction.paramKey === "p_set")?.value)).toBeLessThan(99999);
  });
});
