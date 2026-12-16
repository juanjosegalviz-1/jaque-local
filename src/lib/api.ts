export interface AppInfo {
  app: string;
  version: string;
  engine: {
    available: boolean;
    name: string | null;
    path?: string;
  };
  ports: {
    http: number;
    https: number | null;
  };
  urls: {
    local: string[];
    lan: Array<{ http: string; https: string | null; ip: string }>;
  };
  httpsEnabled: boolean;
  apiOnly: boolean;
}

export async function fetchAppInfo(): Promise<AppInfo | null> {
  try {
    const res = await fetch('/api/info', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as AppInfo;
  } catch {
    return null;
  }
}
