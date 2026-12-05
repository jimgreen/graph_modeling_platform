export type HttpMiddleware = { pluginId: string; priority?: number; request?: (request: Request, context: HttpContext) => Request | Response | Promise<Request | Response | void>; response?: (response: Response, context: HttpContext) => Response | Promise<Response> };
export type HttpContext = { signal: AbortSignal; pipelined: boolean };
export function createHttpPipeline(fetchImpl: typeof fetch = fetch) {
  const middlewares: HttpMiddleware[] = [];
  const use = (middleware: HttpMiddleware) => { middlewares.push(middleware); return { dispose: () => { const i = middlewares.indexOf(middleware); if (i >= 0) middlewares.splice(i, 1); } }; };
  const appFetch = async (input: RequestInfo | URL, init?: RequestInit, signal?: AbortSignal) => { const context = { signal: signal ?? init?.signal ?? new AbortController().signal, pipelined: true }; let request = new Request(input, { ...init, signal: context.signal }); let response: Response | undefined; for (const middleware of [...middlewares].sort((a,b)=>(a.priority??0)-(b.priority??0))) { try { const next = await middleware.request?.(request, context); if (next instanceof Response) { response = next; break; } if (next instanceof Request) request = next; } catch { /* plugin failure falls back */ } } response ??= await fetchImpl(request); for (const middleware of [...middlewares].sort((a,b)=>(b.priority??0)-(a.priority??0))) { try { if (middleware.response) response = await middleware.response(response, context); } catch { /* keep previous response */ } } return response; };
  return { use, appFetch };
}
