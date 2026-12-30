import type { Env, PaginatedResponse } from "./types.js";
import { tokenKeeper } from "./token-keeper.js";

const API_BASE = "https://api.prod.whoop.com/developer";

async function whoopFetch(
  env: Env,
  userId: string,
  path: string,
  params?: Record<string, string>
): Promise<any> {
  const token = await tokenKeeper(env, userId).getToken(userId);
  const url = new URL(`${API_BASE}${path}`);
  if (params) {
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  }

  const response = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (response.status === 401) {
    const newToken = await tokenKeeper(env, userId).getToken(userId, token);
    const retry = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${newToken}` },
    });
    if (!retry.ok) throw new Error(`WHOOP API error: ${retry.status}`);
    return retry.json();
  }

  if (response.status === 429) {
    throw new Error("Rate limited by WHOOP API. Please wait a moment and try again.");
  }

  if (!response.ok) {
    throw new Error(`WHOOP API error: ${response.status}`);
  }

  return response.json();
}

async function fetchAllPages<T>(
  env: Env,
  userId: string,
  path: string,
  params?: Record<string, string>
): Promise<T[]> {
  const allRecords: T[] = [];
  let nextToken: string | undefined;

  do {
    const queryParams: Record<string, string> = { ...params, limit: "25" };
    if (nextToken) queryParams.nextToken = nextToken;

    const data: PaginatedResponse<T> = await whoopFetch(env, userId, path, queryParams);
    allRecords.push(...data.records);
    nextToken = data.next_token;
  } while (nextToken);

  return allRecords;
}

// --- Public API ---

export async function getProfile(env: Env, userId: string) {
  return whoopFetch(env, userId, "/v2/user/profile/basic");
}

export async function getBodyMeasurement(env: Env, userId: string) {
  return whoopFetch(env, userId, "/v2/user/measurement/body");
}

export async function getRecoveries(env: Env, userId: string, start?: string, end?: string) {
  const params: Record<string, string> = {};
  if (start) params.start = start;
  if (end) params.end = end;
  return fetchAllPages(env, userId, "/v2/recovery", params);
}

export async function getCycles(env: Env, userId: string, start?: string, end?: string) {
  const params: Record<string, string> = {};
  if (start) params.start = start;
  if (end) params.end = end;
  return fetchAllPages(env, userId, "/v2/cycle", params);
}

export async function getSleeps(env: Env, userId: string, start?: string, end?: string) {
  const params: Record<string, string> = {};
  if (start) params.start = start;
  if (end) params.end = end;
  return fetchAllPages(env, userId, "/v2/activity/sleep", params);
}

export async function getSleep(env: Env, userId: string, sleepId: string) {
  return whoopFetch(env, userId, `/v2/activity/sleep/${sleepId}`);
}

export async function getWorkouts(env: Env, userId: string, start?: string, end?: string) {
  const params: Record<string, string> = {};
  if (start) params.start = start;
  if (end) params.end = end;
  return fetchAllPages(env, userId, "/v2/activity/workout", params);
}

export async function getWorkout(env: Env, userId: string, workoutId: string) {
  return whoopFetch(env, userId, `/v2/activity/workout/${workoutId}`);
}

export async function getCycleRecovery(env: Env, userId: string, cycleId: string) {
  return whoopFetch(env, userId, `/v2/cycle/${cycleId}/recovery`);
}

export async function getCycleSleep(env: Env, userId: string, cycleId: string) {
  return whoopFetch(env, userId, `/v2/cycle/${cycleId}/sleep`);
}
