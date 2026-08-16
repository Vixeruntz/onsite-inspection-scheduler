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
import { isAdminTokenValid, matchRoute, type RouteMethod, type UploadedFile as RouteUploadedFile } from "./routes.js";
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
@Controller()
export class RunsController {
  constructor(@Inject(WorkspaceService) private readonly workspace: WorkspaceService) {}

  private dispatch(
    method: RouteMethod,
    request: ExpressLikeRequest,
    body: unknown,
    headers: { authorization?: string; token?: string },
    file?: RouteUploadedFile
  ) {
    const url = new URL(request.originalUrl ?? request.url, "http://127.0.0.1");
    const segments = url.pathname.split("/").filter(Boolean);
    const match = matchRoute(method, segments);
    if (!match) throw new NotFoundException("接口不存在");

    if (match.route.adminOnly && !isAdminTokenValid(headers.token || headers.authorization)) {
      throw new UnauthorizedException("工作区快照接口未授权");
    }

    return match.route.handler({
      service: this.workspace,
      params: match.params,
      query: url.searchParams,
      body,
      file
    });
  }

  @Get("*")
  handleGet(
    @Req() request: ExpressLikeRequest,
    @Headers("authorization") authorization?: string,
    @Headers("x-workspace-admin-token") token?: string
  ) {
    return this.dispatch("GET", request, undefined, { authorization, token });
  }

  // 200 rather than Nest's default 201 so both hosts return identical statuses.
  @Post("*")
  @HttpCode(200)
  @UseInterceptors(FileInterceptor("file"))
  handlePost(
    @Req() request: ExpressLikeRequest,
    @Body() body: unknown,
    @Headers("authorization") authorization?: string,
    @Headers("x-workspace-admin-token") token?: string,
    @UploadedFile() file?: RouteUploadedFile
  ) {
    return this.dispatch("POST", request, body, { authorization, token }, file);
  }

  @Patch("*")
  handlePatch(
    @Req() request: ExpressLikeRequest,
    @Body() body: unknown,
    @Headers("authorization") authorization?: string,
    @Headers("x-workspace-admin-token") token?: string
  ) {
    return this.dispatch("PATCH", request, body, { authorization, token });
  }
}
