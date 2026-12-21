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
  /** wrangler secret put ANTHROPIC_API_KEY */
  ANTHROPIC_API_KEY?: string;
}
