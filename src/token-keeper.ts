import { DurableObject } from "cloudflare:workers";
import type { Env, TokenData } from "./types.js";

const TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";
const KEY = "tokens";

/**
 * The one place that holds and renews the WHOOP login.
 *
 * WHOOP's refresh tokens work once: each renewal returns a new one. So two
 * renewals at the same time break the login. All requests come here, and those
 * that arrive during a renewal wait for that same renewal.
 * A failed renewal never deletes the saved login.
 */
export class TokenKeeper extends DurableObject<Env> {
  private renewal: Promise<string> | null = null;

  /** A working access token. `rejected` is one that WHOOP has just answered with 401. */
  async getToken(userId: string, rejected?: string): Promise<string> {
    const tokens = await this.load(userId);
    const usable = Date.now() < tokens.expires_at - 60_000 && tokens.access_token !== rejected;
    return usable ? tokens.access_token : this.renew(userId);
  }

  async save(tokens: TokenData): Promise<void> {
    await this.ctx.storage.put(KEY, tokens);
  }

  /** Called on a schedule, so that the login does not lapse while nobody uses it. */
  async keepAlive(userId: string): Promise<void> {
    await this.renew(userId);
  }

  private async load(userId: string): Promise<TokenData> {
    const saved = await this.ctx.storage.get<TokenData>(KEY);
    if (saved) return saved;
    // First run after the update: take over the login that earlier versions kept in KV.
    const raw = await this.env.WHOOP_TOKENS.get(userId);
    if (!raw) throw new Error("Not authenticated. Please connect your WHOOP account.");
    const tokens: TokenData = JSON.parse(raw);
    await this.save(tokens);
    return tokens;
  }

  private renew(userId: string): Promise<string> {
    this.renewal ??= this.requestRenewal(userId).finally(() => {
      this.renewal = null;
    });
    return this.renewal;
  }

  private async requestRenewal(userId: string): Promise<string> {
    const tokens = await this.load(userId);
    if (!tokens.refresh_token) {
      throw new Error("No refresh token available. Please reconnect your WHOOP account.");
    }

    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: this.env.WHOOP_CLIENT_ID,
        client_secret: this.env.WHOOP_CLIENT_SECRET,
        scope: "offline",
      }),
    });

    if (!response.ok) {
      // The status only: the body could hold details of the login.
      console.error(`WHOOP token renewal failed: ${response.status}`);
      throw new Error(
        response.status === 400 || response.status === 401
          ? "WHOOP did not accept the saved login. If this keeps happening, reconnect your WHOOP account."
          : `WHOOP could not renew the login right now (${response.status}). Please try again in a moment.`
      );
    }

    const data: any = await response.json();
    // Reconnected while this renewal was under way: the new login wins.
    const current = await this.load(userId);
    if (current.refresh_token !== tokens.refresh_token) return current.access_token;

    await this.save({
      access_token: data.access_token,
      refresh_token: data.refresh_token || tokens.refresh_token,
      expires_at: Date.now() + data.expires_in * 1000,
    });
    return data.access_token;
  }
}

export function tokenKeeper(env: Env, userId: string) {
  return env.TOKEN_KEEPER.get(env.TOKEN_KEEPER.idFromName(userId));
}
