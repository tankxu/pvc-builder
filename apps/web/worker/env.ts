export interface Env {
  DB: D1Database;
  EMAIL: SendEmail;
  ASSETS: Fetcher;
  APP_NAME: string;
  APP_ORIGIN: string;
  MAIL_FROM: string;
  MAIL_FROM_NAME: string;
  DEV_ECHO_CODE: string;
  CLAUDE_MODEL: string;
  /** 逗号分隔的站点管理员邮箱（站长本人）：不限额、可给用户加额度 */
  ADMIN_EMAILS?: string;
  /** wrangler secret put ANTHROPIC_API_KEY */
  ANTHROPIC_API_KEY?: string;
  /** 仅本地开发：指向假的 Anthropic 服务做端到端测试 */
  ANTHROPIC_BASE_URL?: string;
}
