export type ProjectStatus = "open" | "completed";

export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  createdAt: string;
  completedAt: string | null;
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

export interface Schedule {
  id: string;
  taskId: string;
  enabled: boolean;
  times: string[];
  lastSentOn: Record<string, boolean>;
}

export interface Channel {
  id: string;
  type: "clawbot" | "webhook";
  name: string;
  enabled: boolean;
  baseUrl: string;
  botToken: string;
  webhookUrl: string;
  users: Record<string, { name?: string; lastAt?: string }>;
  createdAt: string;
}

export interface AppSettings {
  webhookUrl: string;
  mentionAll: boolean;
  reminderTimes: string[];
  emailEnabled: boolean;
  emailTimes: string[];
  emailConfigured: boolean;
}

export interface Settings {
  webhookUrl: string;
  mentionAll: boolean;
}

export interface ProjectWithTasks extends Project {
  tasks: Task[];
}

// 服务端地址：浏览器/桌面 Tauri 下为空（同源直连）；
// 安卓打包版页面来自本地资源，需要在这里配置服务端地址（存 localStorage）。
export const SERVER_BASE_KEY = "orderflowServerUrl";

export function getServerBase(): string {
  try {
    return localStorage.getItem(SERVER_BASE_KEY)?.replace(/\/+$/, "") ?? "";
  } catch {
    return "";
  }
}

export function setServerBase(url: string) {
  localStorage.setItem(SERVER_BASE_KEY, url.trim().replace(/\/+$/, ""));
}

const TOKEN_KEY = "orderflowToken";

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const full = getServerBase() + url;
  const token = getToken();
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string>) };
  if (init?.body) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(full, {
    credentials: "include",
    headers,
    ...init,
  });
  if (!res.ok) {
    let message = `请求失败 (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // keep default
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  listProjects: (status?: ProjectStatus) =>
    request<Project[]>(`/api/projects${status ? `?status=${status}` : ""}`),
  createProject: (body: { name: string; description?: string }) =>
    request<Project>("/api/projects", { method: "POST", body: JSON.stringify(body) }),
  updateProject: (id: string, body: Partial<Pick<Project, "name" | "description" | "status">>) =>
    request<Project>(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteProject: (id: string) => request<void>(`/api/projects/${id}`, { method: "DELETE" }),

  listTasks: () => request<Task[]>("/api/tasks"),
  createTask: (body: { projectId: string; title: string }) =>
    request<Task>("/api/tasks", { method: "POST", body: JSON.stringify(body) }),
  updateTask: (id: string, body: Partial<Pick<Task, "title" | "done">>) =>
    request<Task>(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTask: (id: string) => request<void>(`/api/tasks/${id}`, { method: "DELETE" }),

  uploadTaskImage: (taskId: string, file: File) =>
    request<{ ok: boolean; image: string; images: string[] }>(`/api/tasks/${taskId}/image`, {
      method: "POST",
      body: file,
      headers: { "Content-Type": "application/octet-stream" },
    }),
  deleteTaskImage: (taskId: string, name?: string) =>
    request<{ ok: boolean; images: string[] }>(
      `/api/tasks/${taskId}/image${name ? `?name=${encodeURIComponent(name)}` : ""}`,
      { method: "DELETE" }
    ),
  imageUrl: (name: string) => {
    const token = getToken();
    const sep = name.includes("?") ? "&" : "?";
    return `${getServerBase()}/api/images/${encodeURIComponent(name)}${token ? `${sep}sid=${token}` : ""}`;
  },

  listSchedules: () => request<Schedule[]>("/api/schedules"),
  putSchedule: (taskId: string, body: { times: string[]; enabled?: boolean }) =>
    request<Schedule>(`/api/tasks/${taskId}/schedule`, { method: "PUT", body: JSON.stringify(body) }),

  listChannels: () => request<Channel[]>("/api/channels"),
  createChannel: (body: Partial<Channel>) =>
    request<Channel>("/api/channels", { method: "POST", body: JSON.stringify(body) }),
  updateChannel: (id: string, body: Partial<Channel>) =>
    request<Channel>(`/api/channels/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteChannel: (id: string) => request<void>(`/api/channels/${id}`, { method: "DELETE" }),
  startChannelLogin: (id: string) =>
    request<{ qrcode: string; imgBase64: string; status: string }>(`/api/channels/${id}/login`, { method: "POST" }),
  channelLoginStatus: (id: string) =>
    request<{ status: string; loggedIn?: boolean }>(`/api/channels/${id}/login-status`),
  logoutChannel: (id: string) => request<{ ok: boolean }>(`/api/channels/${id}/logout`, { method: "POST" }),
  testChannel: (id: string) =>
    request<{ ok: boolean; detail: string }>(`/api/channels/${id}/test`, { method: "POST" }),

  getSettings: () => request<AppSettings>("/api/settings"),
  updateSettings: (body: Partial<AppSettings>) =>
    request<AppSettings>("/api/settings", { method: "PATCH", body: JSON.stringify(body) }),
  testNotify: (body?: { email?: boolean }) =>
    request<{ ok: boolean; detail: string; message?: string; results?: { name: string; ok: boolean; detail: string }[] }>(
      "/api/test-notify",
      {
        method: "POST",
        body: JSON.stringify(body ?? {}),
      }
    ),
  changePassword: (body: { oldPassword: string; newPassword: string }) =>
    request<{ ok: boolean; message: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  backupUrl: "/api/backup",
  restoreBackup: (file: File) =>
    file.text().then((text) =>
      request<{ ok: boolean; projects: number; tasks: number; channels: number; images: number }>(
        "/api/backup/restore",
        { method: "POST", body: text, headers: { "Content-Type": "application/json" } }
      )
    ),
};
