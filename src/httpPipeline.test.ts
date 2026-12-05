import { describe, expect, it } from "vitest";
import { createHttpPipeline } from "./httpPipeline";

describe("http pipeline", () => {
  it("runs request ascending and response descending", async () => {
    const order: string[] = [];
    const pipeline = createHttpPipeline(async () => new Response("ok"));
    pipeline.use({ pluginId: "a", priority: 1, request: (request) => { order.push("a-request"); return request; }, response: (response) => { order.push("a-response"); return response; } });
    pipeline.use({ pluginId: "b", priority: 2, request: (request) => { order.push("b-request"); return request; }, response: (response) => { order.push("b-response"); return response; } });
    await pipeline.appFetch("https://example.test/x");
    expect(order).toEqual(["a-request", "b-request", "b-response", "a-response"]);
  });
  it("disposes middleware and keeps going after failures", async () => {
    let calls = 0;
    const pipeline = createHttpPipeline(async () => { calls++; return new Response("ok"); });
    const disposable = pipeline.use({ pluginId: "bad", request: () => { throw new Error("bad"); } });
    await pipeline.appFetch("https://example.test/x");
    disposable.dispose();
    await pipeline.appFetch("https://example.test/x");
    expect(calls).toBe(2);
  });
  it("passes AbortSignal to the raw fetch", async () => {
    let received: AbortSignal | undefined;
    const pipeline = createHttpPipeline(async (request) => { received = (request as Request).signal; return new Response("ok"); });
    const controller = new AbortController();
    await pipeline.appFetch("https://example.test/x", undefined, controller.signal);
    expect(received?.aborted).toBe(false);
    controller.abort();
    expect(received?.aborted).toBe(true);
  });
});
