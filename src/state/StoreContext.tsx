import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { api } from "../api";
import type { AppSettings, Project, ProjectStatus, ProjectWithTasks, Schedule, Task } from "../api";

export interface Toast {
  id: number;
  text: string;
  tone: "ok" | "error";
}

interface StoreCtx {
  projects: ProjectWithTasks[];
  schedules: Schedule[];
  settings: AppSettings;
  toasts: Toast[];
  loading: boolean;
  toast: (text: string, tone?: Toast["tone"]) => void;
  refresh: () => Promise<void>;
  addProject: (name: string, description: string) => Promise<void>;
  setProjectStatus: (id: string, status: ProjectStatus) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  addTask: (projectId: string, title: string) => Promise<Task>;
  toggleTask: (task: Task) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  saveSchedule: (taskId: string, times: string[], enabled: boolean) => Promise<void>;
  saveSettings: (patch: { webhookUrl?: string; mentionAll?: boolean }) => Promise<void>;
}

const Ctx = createContext<StoreCtx | null>(null);

export function useStore(): StoreCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    webhookUrl: "",
    mentionAll: true,
    reminderTimes: [],
    emailEnabled: false,
    emailTimes: [],
    emailConfigured: false,
  });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [loading, setLoading] = useState(true);
  const toastSeq = useRef(0);

  const toast = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3200);
  }, []);

  const refresh = useCallback(async () => {
    const [p, t, s, cfg] = await Promise.all([
      api.listProjects(),
      api.listTasks(),
      api.listSchedules(),
      api.getSettings(),
    ]);
    setProjects(p);
    setTasks(t);
    setSchedules(s);
    setSettings(cfg);
  }, []);

  useEffect(() => {
    refresh()
      .catch((err) => toast(String(err.message ?? err), "error"))
      .finally(() => setLoading(false));
  }, [refresh, toast]);

  // 多端自动同步：页面可见时每 15 秒静默拉取一次；切回窗口时立即刷新
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState === "visible") {
        refresh().catch(() => {});
      }
    };
    const timer = setInterval(sync, 15_000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
    };
  }, [refresh]);

  const grouped: ProjectWithTasks[] = useMemo(
    () => projects.map((p) => ({ ...p, tasks: tasks.filter((t) => t.projectId === p.id) })),
    [projects, tasks]
  );

  const addProject = useCallback(
    async (name: string, description: string) => {
      await api.createProject({ name, description });
      await refresh();
      toast("项目已创建");
    },
    [refresh, toast]
  );

  const setProjectStatus = useCallback(
    async (id: string, status: ProjectStatus) => {
      await api.updateProject(id, { status });
      await refresh();
      toast(status === "completed" ? "项目已标记完成" : "项目已重开");
    },
    [refresh, toast]
  );

  const deleteProject = useCallback(
    async (id: string) => {
      await api.deleteProject(id);
      await refresh();
      toast("项目已删除");
    },
    [refresh, toast]
  );

  const addTask = useCallback(
    async (projectId: string, title: string) => {
      const task = await api.createTask({ projectId, title });
      await refresh();
      return task;
    },
    [refresh]
  );

  const toggleTask = useCallback(
    async (task: Task) => {
      await api.updateTask(task.id, { done: !task.done });
      await refresh();
    },
    [refresh]
  );

  const deleteTask = useCallback(
    async (id: string) => {
      await api.deleteTask(id);
      await refresh();
    },
    [refresh]
  );

  const saveSchedule = useCallback(
    async (taskId: string, times: string[], enabled: boolean) => {
      await api.putSchedule(taskId, { times, enabled });
      await refresh();
    },
    [refresh]
  );

  const saveSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      setSettings(await api.updateSettings(patch));
    },
    []
  );

  const value: StoreCtx = {
    projects: grouped,
    schedules,
    settings,
    toasts,
    loading,
    toast,
    refresh,
    addProject,
    setProjectStatus,
    deleteProject,
    addTask,
    toggleTask,
    deleteTask,
    saveSchedule,
    saveSettings,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
