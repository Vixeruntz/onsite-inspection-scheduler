import { authorizeRoute, matchRoute, type RouteMethod, type UploadedFile } from "../../../../../../api/src/routes.js";
import { workspaceService } from "../workspace-runtime.js";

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

const dispatch = async (request: Request, context: RouteContext, method: RouteMethod) => {
  try {
    const segments = (await context.params).path ?? [];
    const match = matchRoute(method, segments);
    if (!match) return json({ error: "接口不存在" }, 404);

    const access = authorizeRoute(match.route, {
      authorization: request.headers.get("authorization"),
      token: request.headers.get("x-workspace-token") ?? request.headers.get("x-workspace-admin-token")
    });
    if (!access.allowed) return json({ error: access.reason }, access.status);

    const payload = match.route.multipart
      ? { body: undefined, file: await readUploadedFile(request) }
      : { body: method === "GET" ? undefined : await readJsonBody(request), file: undefined };

    return json(
      await match.route.handler({
        service: workspaceService(),
        params: match.params,
        query: new URL(request.url).searchParams,
        body: payload.body,
        file: payload.file
      })
    );
  } catch (error) {
    return jsonError(error);
  }
};

export const GET = (request: Request, context: RouteContext) => dispatch(request, context, "GET");
export const POST = (request: Request, context: RouteContext) => dispatch(request, context, "POST");
export const PATCH = (request: Request, context: RouteContext) => dispatch(request, context, "PATCH");
