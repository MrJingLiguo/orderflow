// 服务端 API：地址与 token 存 AsyncStorage；跨域用 Bearer 头（服务端已放行 CORS）。
import AsyncStorage from "@react-native-async-storage/async-storage";

const URL_KEY = "orderflowServerUrl";
const TOKEN_KEY = "orderflowToken";

export async function getServerUrl(): Promise<string> {
  return (await AsyncStorage.getItem(URL_KEY))?.replace(/\/+$/, "") ?? "";
}

export async function setServerUrl(url: string) {
  await AsyncStorage.setItem(URL_KEY, url.trim().replace(/\/+$/, ""));
}

export async function setToken(token: string) {
  await AsyncStorage.setItem(TOKEN_KEY, token);
}

async function getToken(): Promise<string> {
  return (await AsyncStorage.getItem(TOKEN_KEY)) ?? "";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = await getServerUrl();
  const token = await getToken();
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string>) };
  if (init?.body) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(base + path, { ...init, headers, credentials: "include" });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error ?? `请求失败 (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  status: "open" | "completed";
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  done: boolean;
  images: string[];
  createdAt: string;
  completedAt: string | null;
}

export const api = {
  login: (url: string, password: string) =>
    fetch(`${url.trim().replace(/\/+$/, "")}/api/auth/login`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }),
  openProjects: () => request<Project[]>("/api/projects?status=open"),
  undoneTasks: (projectId: string) => request<Task[]>(`/api/tasks?projectId=${projectId}&done=false`),
  doneTasks: (projectId: string) => request<Task[]>(`/api/tasks?projectId=${projectId}&done=true`),
  addTask: (projectId: string, title: string) =>
    request<Task>("/api/tasks", { method: "POST", body: JSON.stringify({ projectId, title }) }),
  completeTask: (id: string) =>
    request<Task>(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ done: true }) }),
  reopenTask: (id: string) =>
    request<Task>(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ done: false }) }),
};
