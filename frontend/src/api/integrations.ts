import { queryOptions } from "@tanstack/react-query";
import { request } from "./client";

interface Share {
  team_id: string;
  domains: string[];
}
export interface Zone {
  connection_id?: string;
  preserve_existing_proxy?: boolean;
  can_manage: boolean;
  shares: Share[];
  zone_id: string;
  domain: string;
  enabled: boolean;
  proxied: boolean;
  nodes: Record<string, string>;
  error?: string;
  checked_at?: string;
}

export const cloudflareQuery = queryOptions({
  queryKey: ["cloudflare"],
  queryFn: ({ signal }) => request<Zone[]>("GET", "/api/cloudflare", undefined, signal),
  refetchInterval: 30_000,
});

export interface Installation { id: number; account: string; team_ids: string[]; can_manage: boolean; shared_with_current_team: boolean }
export interface AppInfo { configured: boolean; user_auth_configured?: boolean; callback_url?: string; slug?: string; install_url?: string; installations?: Installation[] }

export const githubAppQuery = queryOptions({ queryKey: ["github-app"], queryFn: ({ signal }) => request<AppInfo>("GET", "/api/github/app", undefined, signal) });
