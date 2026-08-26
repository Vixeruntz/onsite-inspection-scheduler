import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { authorizeRoute, matchRoute, type RouteMethod, type UploadedFile as RouteUploadedFile } from "./routes.js";
import { WorkspaceService } from "./workspace.service.js";

type ExpressLikeRequest = {
  url: string;
  path?: string;
  originalUrl?: string;
};

/**
 * Thin adapter over the shared route table in `./routes.ts`. Every path, handler
 * and admin guard lives there so this controller and the Next.js route handler in
 * `apps/web` cannot drift apart. Add routes to the table, not here.
 */
/** HTTP 头按 latin-1 传输，中文操作人名需解码。 */
const decodeOperator = (raw: string | null | undefined) => {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

@Controller()
export class RunsController {
  constructor(@Inject(WorkspaceService) private readonly workspace: WorkspaceService) {}

  private async dispatch(
    method: RouteMethod,
    request: ExpressLikeRequest,
    body: unknown,
    headers: { authorization?: string | null; token?: string | null; operator?: string | null },
    file?: RouteUploadedFile
  ) {
    const url = new URL(request.originalUrl ?? request.url, "http://127.0.0.1");
    const segments = url.pathname.split("/").filter(Boolean);
    const match = matchRoute(method, segments);
    if (!match) throw new NotFoundException("接口不存在");

    const access = authorizeRoute(match.route, headers);
    if (!access.allowed) throw new UnauthorizedException(access.reason);

    // Cloudflare 上磁盘是临时的，真相在远端快照，必须先拉齐再响应。未配远端时是空操作。
    await this.workspace.hydrateFromRemote();

    // 操作人标识：归属而非鉴权，仅用于审计留痕。写操作才记，GET 不改数据。
    if (method !== "GET") this.workspace.setOperator(decodeOperator(headers.operator));

    const result = await match.route.handler({
      service: this.workspace,
      params: match.params,
      query: url.searchParams,
      body,
      file
    });

    // 快照没落到远端之前不返回响应。
    await this.workspace.flushToRemote();

    return result;
  }

  // 通配符写成 {*path} 而不是 "*"：Express 5 的 path-to-regexp v8 不接受裸星号，
  // 会在启动时抛错。这三个入口是整个 API 的门面，一旦匹配不上就是全线 404。
  @Get("{*path}")
  handleGet(
    @Req() request: ExpressLikeRequest,
    @Headers("authorization") authorization?: string,
    @Headers("x-workspace-token") token?: string
  ) {
    return this.dispatch("GET", request, undefined, { authorization, token });
  }

  // 200 rather than Nest's default 201 so both hosts return identical statuses.
  @Post("{*path}")
  @HttpCode(200)
  @UseInterceptors(FileInterceptor("file"))
  handlePost(
    @Req() request: ExpressLikeRequest,
    @Body() body: unknown,
    @Headers("authorization") authorization?: string,
    @Headers("x-workspace-token") token?: string,
    @Headers("x-operator") operator?: string,
    @UploadedFile() file?: RouteUploadedFile
  ) {
    return this.dispatch("POST", request, body, { authorization, token, operator }, file);
  }

  @Patch("{*path}")
  handlePatch(
    @Req() request: ExpressLikeRequest,
    @Body() body: unknown,
    @Headers("authorization") authorization?: string,
    @Headers("x-workspace-token") token?: string,
    @Headers("x-operator") operator?: string
  ) {
    return this.dispatch("PATCH", request, body, { authorization, token, operator });
  }
}
