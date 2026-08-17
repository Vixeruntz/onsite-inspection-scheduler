import { matchRoute, type RouteMethod, type UploadedFile } from "../../../../../../api/src/routes.js";
import { authorizeRequest } from "../../../request-access.js";
import { readyWorkspaceService, workspaceService } from "../workspace-runtime.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ path?: string[] }>;
};

const noStore = { "Cache-Control": "no-store" };

const json = (payload: unknown, status = 200) => Response.json(payload, { status, headers: noStore });

const jsonError = (error: unknown) => {
  const maybeHttpError = error as {
    getStatus?: () => number;
    getResponse?: () => string | { message?: string | string[]; error?: string };
    message?: string;
  };
  const status = maybeHttpError.getStatus?.() ?? 500;
  const response = maybeHttpError.getResponse?.();
  const responseMessage =
    typeof response === "string"
      ? response
      : Array.isArray(response?.message)
        ? response.message.join("；")
        : response?.message ?? response?.error;
  return json({ error: responseMessage ?? maybeHttpError.message ?? "请求处理失败" }, status);
};

const readJsonBody = async (request: Request): Promise<unknown> => {
  const text = await request.text();
  return text ? JSON.parse(text) : {};
};

const readUploadedFile = async (request: Request): Promise<UploadedFile | undefined> => {
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return undefined;
  return {
    originalname: file.name,
    buffer: Buffer.from(await file.arrayBuffer()),
    mimetype: file.type,
    size: file.size
  };
};

/** 操作人标识：归属而非鉴权，仅用于审计留痕。HTTP 头按 latin-1 传输，中文名需解码。 */
const decodeOperator = (raw: string | null) => {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const dispatch = async (request: Request, context: RouteContext, method: RouteMethod) => {
  try {
    const segments = (await context.params).path ?? [];
    const match = matchRoute(method, segments);
    if (!match) return json({ error: "接口不存在" }, 404);

    // 先看界面会话，再走请求头令牌。脚本路径完全不变。
    const access = authorizeRequest(request, match.route);
    if (!access.allowed) return json({ error: access.reason }, access.status);

    const service = await readyWorkspaceService();

    // 写操作才记操作人：GET 不改数据，没有留痕可言。
    if (method !== "GET") service.setOperator(decodeOperator(request.headers.get("x-operator")));

    const payload = match.route.multipart
      ? { body: undefined, file: await readUploadedFile(request) }
      : { body: method === "GET" ? undefined : await readJsonBody(request), file: undefined };

    const result = await match.route.handler({
      service,
      params: match.params,
      query: new URL(request.url).searchParams,
      body: payload.body,
      file: payload.file
    });

    // 快照没落到远端之前不返回响应。失败就让这次请求失败，
    // 不要在数据其实没保住的情况下告诉用户「已保存」。
    await service.flushToRemote();

    return json(result);
  } catch (error) {
    return jsonError(error);
  }
};

export const GET = (request: Request, context: RouteContext) => dispatch(request, context, "GET");
export const POST = (request: Request, context: RouteContext) => dispatch(request, context, "POST");
export const PATCH = (request: Request, context: RouteContext) => dispatch(request, context, "PATCH");
