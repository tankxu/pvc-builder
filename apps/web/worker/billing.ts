/**
 * 计费：按模型单价把 token 折成美元记到 plan_log.cost_usd；免费用户总额度 FREE_BUDGET_USD + 管理员加的 credit。
 * 单价：Anthropic 公布的 API 价格（USD / 百万 token）。
 */
import type { Env } from "./env.js";
import { HttpError } from "./util.js";
import type { User } from "./auth.js";

export const FREE_BUDGET_USD = 5;
/** [输入, 输出, 缓存读取] USD / MTok */
const PRICES: Record<string, [number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-opus-5": [5, 25, 0.5],
  "claude-sonnet-5-5": [2, 10, 0.2],
  "claude-sonnet-5": [2, 10, 0.2],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
  "claude-fable-5-1": [10, 50, 0.25],
};
export function costUsd(model: string, input: number, output: number, cacheRead = 0): number {
  const [pi, po, pc] = PRICES[model] ?? [5, 25, 0.5];
  return (input * pi + output * po + cacheRead * pc) / 1_000_000;
}

export interface Billing { plan: "free" | "pro" | "admin"; spentUsd: number; budgetUsd: number | null; remainingUsd: number | null }

export function isAdmin(env: Env, email: string): boolean {
  return (env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes(email.toLowerCase());
}

export async function getBilling(env: Env, user: User): Promise<Billing> {
  let row: { plan: string; credit_usd: number } | null = null;
  let spentUsd = 0;
  try {
    row = await env.DB.prepare("SELECT plan, credit_usd FROM users WHERE id = ?").bind(user.id).first<{ plan: string; credit_usd: number }>();
    const spent = await env.DB.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS s FROM plan_log WHERE user_id = ?").bind(user.id).first<{ s: number }>();
    spentUsd = spent?.s ?? 0;
  } catch (e) {
    // 迁移 0002 还没跑（没有 plan / cost_usd 列）：暂不限额，不阻塞使用
    console.warn("billing columns missing, skipping quota", (e as Error).message);
    return { plan: isAdmin(env, user.email) ? "admin" : "pro", spentUsd: 0, budgetUsd: null, remainingUsd: null };
  }
  if (isAdmin(env, user.email)) return { plan: "admin", spentUsd, budgetUsd: null, remainingUsd: null };
  if (row?.plan === "pro") return { plan: "pro", spentUsd, budgetUsd: null, remainingUsd: null };
  const budgetUsd = FREE_BUDGET_USD + (row?.credit_usd ?? 0);
  return { plan: "free", spentUsd, budgetUsd, remainingUsd: Math.max(0, budgetUsd - spentUsd) };
}

/** 发起 AI 请求前检查额度 */
export async function assertBudget(env: Env, user: User): Promise<Billing> {
  const b = await getBilling(env, user);
  if (b.remainingUsd !== null && b.remainingUsd <= 0.0005) {
    throw new HttpError(402, `AI 额度已用完（免费额度 $${FREE_BUDGET_USD.toFixed(2)}，已用 $${b.spentUsd.toFixed(2)}）。需要更多额度请联系管理员。`, { billing: b });
  }
  return b;
}
