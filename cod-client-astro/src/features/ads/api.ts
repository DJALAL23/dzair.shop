import { apiFetch } from "@/lib/api";
import type { AdAccount, AdsConnection, AdsReport } from "./types";

interface DataEnvelope<T> {
  success: boolean;
  data: T;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const data = async <T>(path: string, init?: RequestInit) => (await apiFetch<DataEnvelope<T>>(path, init)).data;
const BASE = "/api/marketing/meta";

export const listAdsConnections = () => data<AdsConnection[]>(`${BASE}/connections`);
export const connectAdsToken = (label: string, token: string) => data<{ connection: AdsConnection; accounts: AdAccount[] }>(`${BASE}/connections`, send("POST", { label, token }));
export const updateAdsConnection = (id: string, change: { label?: string; token?: string }) => data<AdsConnection>(`${BASE}/connections/${encodeURIComponent(id)}`, send("PATCH", change));
export const checkAdsConnection = (id: string) => data<{ connection: AdsConnection; accounts: AdAccount[] }>(`${BASE}/connections/${encodeURIComponent(id)}/check`, send("POST"));
export const removeAdsConnection = (id: string) => apiFetch(`${BASE}/connections/${encodeURIComponent(id)}`, { method: "DELETE" });

export const listAdAccounts = () => data<AdAccount[]>(`${BASE}/accounts`);
export const followAdAccount = (accountId: string, followed: boolean, backfillDays?: number) =>
  data<AdAccount>(`${BASE}/accounts/${encodeURIComponent(accountId)}`, send("PATCH", { followed, ...(backfillDays === undefined ? {} : { backfillDays }) }));
export const syncAdAccount = (accountId: string) => apiFetch(`${BASE}/accounts/${encodeURIComponent(accountId)}/sync`, send("POST"));

export const getAdsReport = (from: string, to: string) => data<AdsReport>(`/api/marketing/report?${new URLSearchParams({ from, to })}`);
