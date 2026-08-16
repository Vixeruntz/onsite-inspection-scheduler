import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./module.js";
import { workspaceAccessWarning, workspacePersistenceWarning, workspaceReplicaWarning } from "./routes.js";

const bootstrap = async () => {
  const app = await NestFactory.create(AppModule);
  // 开启鉴权后浏览器仍需跨域携带令牌头。
  app.enableCors({ allowedHeaders: ["content-type", "authorization", "x-workspace-token", "x-workspace-admin-token"] });

  for (const warning of [workspaceAccessWarning(), workspacePersistenceWarning(), workspaceReplicaWarning()]) {
    if (warning) console.warn(warning);
  }

  await app.listen(process.env.PORT ? Number(process.env.PORT) : 4000);
};

void bootstrap();
