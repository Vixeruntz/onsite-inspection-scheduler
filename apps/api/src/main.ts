import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./module.js";
import { enforceWorkspaceRuntimeGuards } from "./routes.js";

const bootstrap = async () => {
  // 生产缺 WORKSPACE_STATE_PATH 或多副本时在这里直接退出，判定逻辑在 routes.ts。
  enforceWorkspaceRuntimeGuards();

  const app = await NestFactory.create(AppModule);
  // 开启鉴权后浏览器仍需跨域携带令牌头。
  app.enableCors({ allowedHeaders: ["content-type", "authorization", "x-workspace-token", "x-workspace-admin-token"] });

  await app.listen(process.env.PORT ? Number(process.env.PORT) : 4000);
};

void bootstrap();
