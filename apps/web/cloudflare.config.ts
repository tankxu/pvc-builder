import { bindings, defineConfig } from "cf/config";

/**
 * PVC Builder —— Cloudflare Worker（静态前端 + /api/*）。
 * D1 迁移：`pnpm db:migrate`（cf d1 migrations apply <id> --dir migrations）。
 * 密钥：ANTHROPIC_API_KEY 用 `cf workers secrets update` 设置（见 README）。
 */
export default defineConfig(({ mode }) => ({
  worker: {
    name: "pvc-builder",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./worker/index.ts",
    observability: { enabled: true },
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    domains: ["pvc.tankxu.com"],
    env: {
      APP_NAME: bindings.text("PVC Builder"),
      APP_ORIGIN: bindings.text(mode === "development" ? "http://localhost:5173" : "https://pvc.tankxu.com"),
      MAIL_FROM: bindings.text("login@pvc.tankxu.com"),
      MAIL_FROM_NAME: bindings.text("PVC Builder"),
      // 本地开发没有邮件通道时设为 "1"，验证码直接回给前端；线上必须 "0"
      DEV_ECHO_CODE: bindings.text(mode === "development" ? "1" : "0"),
      CLAUDE_MODEL: bindings.text("claude-opus-5-5"),
      // 站长邮箱（Tank 自己的两个邮箱），用于 AI 额度管理
      ADMIN_EMAILS: bindings.text("tankxuu@gmail.com,hellotank@qq.com"),
      // 线上密钥用 `cf workers secrets update ANTHROPIC_API_KEY`；本地调试可用环境变量 PVC_DEV_ANTHROPIC_KEY 注入
      ...(mode === "development" && process.env.PVC_DEV_ANTHROPIC_KEY ? { ANTHROPIC_API_KEY: bindings.text(process.env.PVC_DEV_ANTHROPIC_KEY) } : {}),
      ...(mode === "development" && process.env.PVC_DEV_ANTHROPIC_BASE_URL ? { ANTHROPIC_BASE_URL: bindings.text(process.env.PVC_DEV_ANTHROPIC_BASE_URL) } : {}),
      DB: bindings.d1({ name: "pvc-builder", id: "76336dd5-c733-4680-9536-6b86082b9c0e" }),
      EMAIL: bindings.sendEmail({ allowedSenderAddresses: ["login@pvc.tankxu.com"] }),
    },
  },
}));
