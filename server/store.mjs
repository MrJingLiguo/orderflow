// 存储层：SQLite（better-sqlite3，单文件数据库 data/orderflow.db）。
// 首次启动自动从旧版 data/data.json 迁移；对外接口与旧 Store 完全一致。
import Database from "better-sqlite3";
import { randomUUID, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SCHEMA_VERSION = 1;

export function createId() {
  return randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

const DEFAULT_SETTINGS = {
  webhookUrl: "",
  mentionAll: true,
  reminderTimes: [],
  emailEnabled: false,
  emailTimes: [],
};

export class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    mkdirSync(dataDir, { recursive: true });
    this.db = new Database(join(dataDir, "orderflow.db"));
    this.db.pragma("journal_mode = WAL");
    this.initSchema();
    this.migrateLegacyJson();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
        status TEXT DEFAULT 'open', createdAt TEXT, completedAt TEXT
      );
      CREATE TABLE IF NOT EXISTS tasks(
        id TEXT PRIMARY KEY, projectId TEXT NOT NULL, title TEXT NOT NULL,
        done INTEGER DEFAULT 0, images TEXT DEFAULT '[]',
        createdAt TEXT, completedAt TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(projectId);
      CREATE TABLE IF NOT EXISTS schedules(
        id TEXT PRIMARY KEY, taskId TEXT NOT NULL, enabled INTEGER DEFAULT 1,
        times TEXT DEFAULT '[]', lastSentOn TEXT DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS channels(
        id TEXT PRIMARY KEY, type TEXT DEFAULT 'clawbot', name TEXT DEFAULT '微信账号',
        enabled INTEGER DEFAULT 1, baseUrl TEXT DEFAULT '', botToken TEXT DEFAULT '',
        webhookUrl TEXT DEFAULT '', users TEXT DEFAULT '{}', createdAt TEXT
      );
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT);
    `);
  }

  /** 旧版 data/data.json 一次性迁移：成功后把原文件改名保留。 */
  migrateLegacyJson() {
    const legacy = join(this.dataDir, "data.json");
    if (!existsSync(legacy)) return;
    const count = this.db.prepare("SELECT COUNT(*) AS n FROM projects").get().n;
    if (count > 0) {
      // 已有数据不覆盖，仅归档旧文件
      try {
        renameSync(legacy, `${legacy}.imported-${Date.now()}`);
      } catch {}
      return;
    }
    try {
      const raw = JSON.parse(readFileSync(legacy, "utf8"));
      const tx = this.db.transaction(() => {
        for (const p of raw.projects ?? []) {
          this.db
            .prepare("INSERT INTO projects(id,name,description,status,createdAt,completedAt) VALUES (?,?,?,?,?,?)")
            .run(p.id, p.name ?? "", p.description ?? "", p.status === "completed" ? "completed" : "open", p.createdAt ?? nowIso(), p.completedAt ?? null);
        }
        for (const t of raw.tasks ?? []) {
          const images = Array.isArray(t.images) ? t.images : t.image ? [t.image] : [];
          this.db
            .prepare("INSERT INTO tasks(id,projectId,title,done,images,createdAt,completedAt) VALUES (?,?,?,?,?,?,?)")
            .run(t.id, t.projectId ?? "", t.title ?? "", t.done ? 1 : 0, JSON.stringify(images), t.createdAt ?? nowIso(), t.completedAt ?? null);
        }
        for (const s of raw.schedules ?? []) {
          this.db
            .prepare("INSERT INTO schedules(id,taskId,enabled,times,lastSentOn) VALUES (?,?,?,?,?)")
            .run(s.id, s.taskId ?? "", s.enabled === false ? 0 : 1, JSON.stringify(s.times ?? []), JSON.stringify(s.lastSentOn ?? {}));
        }
        for (const c of raw.channels ?? []) {
          this.db
            .prepare("INSERT INTO channels(id,type,name,enabled,baseUrl,botToken,webhookUrl,users,createdAt) VALUES (?,?,?,?,?,?,?,?,?)")
            .run(c.id, c.type === "webhook" ? "webhook" : "clawbot", c.name ?? "微信账号", c.enabled === false ? 0 : 1, c.baseUrl ?? "", c.botToken ?? "", c.webhookUrl ?? "", JSON.stringify(c.users ?? {}), c.createdAt ?? nowIso());
        }
        const st = raw.settings ?? {};
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
          if (st[key] !== undefined) {
            this.db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)").run(key, JSON.stringify(st[key]));
          }
        }
        for (const [k, v] of Object.entries(raw.lastDigestSentOn ?? {})) {
          this.db.prepare("INSERT OR REPLACE INTO kv(key,value) VALUES (?,?)").run(`digest:${k}`, "1");
        }
        for (const [k, v] of Object.entries(raw.lastEmailSentOn ?? {})) {
          this.db.prepare("INSERT OR REPLACE INTO kv(key,value) VALUES (?,?)").run(`email:${k}`, "1");
        }
      });
      tx();
      renameSync(legacy, `${legacy}.imported-${Date.now()}`);
    } catch (err) {
      // 迁移失败不阻塞启动，原文件保留
      console.error("旧数据迁移失败（保留原文件）：", err?.message ?? err);
    }
  }

  // ---- settings ----

  getSettings() {
    const out = { ...DEFAULT_SETTINGS };
    for (const row of this.db.prepare("SELECT key,value FROM settings").all()) {
      try {
        out[row.key] = JSON.parse(row.value);
      } catch {}
    }
    return out;
  }

  updateSettings(patch) {
    const set = this.db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)");
    if (patch.webhookUrl !== undefined) {
      set.run("webhookUrl", JSON.stringify(String(patch.webhookUrl).trim()));
    }
    if (patch.mentionAll !== undefined) {
      set.run("mentionAll", JSON.stringify(patch.mentionAll !== false));
    }
    for (const key of ["reminderTimes", "emailTimes"]) {
      if (patch?.[key] !== undefined) {
        if (!Array.isArray(patch[key])) {
          const err = new Error("时间必须是数组");
          err.status = 400;
          throw err;
        }
        const normalize = (t) => {
          const m = String(t).trim().replace(/：/g, ":");
          if (/^\d{1,2}:\d{2}$/.test(m)) {
            const [h, mm] = m.split(":");
            return `${h.padStart(2, "0")}:${mm}`;
          }
          const d = m.replace(/\D/g, "");
          if (d.length === 3) return `0${d[0]}:${d.slice(1)}`;
          if (d.length === 4) return `${d.slice(0, 2)}:${d.slice(2)}`;
          return m;
        };
        const clean = patch[key].map(normalize);
        for (const t of clean) {
          const valid = /^\d{2}:\d{2}$/.test(t) && Number(t.slice(0, 2)) <= 23 && Number(t.slice(3)) <= 59;
          if (!valid) {
            const err = new Error(`时间格式不对：${t}，支持 09:30 / 9:30 / 0930`);
            err.status = 400;
            throw err;
          }
        }
        set.run(key, JSON.stringify([...new Set(clean)].sort()));
      }
    }
    if (patch.emailEnabled !== undefined) {
      set.run("emailEnabled", JSON.stringify(patch.emailEnabled === true));
    }
    return this.getSettings();
  }

  // ---- 全局摘要发送记录（按 日期+时间点 去重） ----

  wasDigestSent(dayKey, clock, kind = "digest") {
    return Boolean(this.db.prepare("SELECT value FROM kv WHERE key = ?").get(`${kind}:${dayKey}|${clock}`));
  }

  markDigestSent(dayKey, kind = "digest", clock = "") {
    this.db
      .prepare("INSERT OR REPLACE INTO kv(key,value) VALUES (?,?)")
      .run(`${kind}:${dayKey}|${clock}`, "1");
    // 只保留最近 60 条
    const rows = this.db.prepare("SELECT key FROM kv ORDER BY key").all();
    if (rows.length > 60) {
      const del = this.db.prepare("DELETE FROM kv WHERE key = ?");
      for (const row of rows.slice(0, rows.length - 60)) del.run(row.key);
    }
  }

  clearDigestMarks() {
    this.db.prepare("DELETE FROM kv").run();
  }

  // ---- projects ----

  rowToProject(row) {
    return row
      ? { ...row, description: row.description ?? "", completedAt: row.completedAt ?? null }
      : null;
  }

  listProjects() {
    return this.db.prepare("SELECT * FROM projects ORDER BY createdAt DESC, rowid DESC").all().map((r) => this.rowToProject(r));
  }

  getProject(id) {
    return this.rowToProject(this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id));
  }

  createProject({ name, description }) {
    const clean = String(name ?? "").trim();
    if (!clean) {
      const err = new Error("项目名称必填");
      err.status = 400;
      throw err;
    }
    const project = {
      id: createId(),
      name: clean,
      description: description ? String(description).trim() : "",
      status: "open",
      createdAt: nowIso(),
      completedAt: null,
    };
    this.db
      .prepare("INSERT INTO projects(id,name,description,status,createdAt,completedAt) VALUES (?,?,?,?,?,?)")
      .run(project.id, project.name, project.description, project.status, project.createdAt, project.completedAt);
    return project;
  }

  setProjectStatus(project, status) {
    const next = status === "completed" ? "completed" : "open";
    if (project.status === next) return;
    const completedAt = next === "completed" ? nowIso() : null;
    this.db.prepare("UPDATE projects SET status = ?, completedAt = ? WHERE id = ?").run(next, completedAt, project.id);
    if (next === "completed") {
      this.db
        .prepare("UPDATE tasks SET done = 1, completedAt = ? WHERE projectId = ? AND done = 0")
        .run(nowIso(), project.id);
    }
    project.status = next;
    project.completedAt = completedAt;
  }

  updateProject(id, patch) {
    const project = this.getProject(id);
    if (!project) return null;
    if (patch.name !== undefined) {
      const clean = String(patch.name).trim();
      if (!clean) {
        const err = new Error("项目名称必填");
        err.status = 400;
        throw err;
      }
      this.db.prepare("UPDATE projects SET name = ? WHERE id = ?").run(clean, id);
      project.name = clean;
    }
    if (patch.description !== undefined) {
      const desc = String(patch.description).trim();
      this.db.prepare("UPDATE projects SET description = ? WHERE id = ?").run(desc, id);
      project.description = desc;
    }
    if (patch.status !== undefined) {
      this.setProjectStatus(project, patch.status === "completed" ? "completed" : "open");
    }
    return project;
  }

  deleteProject(id) {
    const info = this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    if (info.changes === 0) return false;
    this.db.prepare("DELETE FROM tasks WHERE projectId = ?").run(id);
    this.db
      .prepare("DELETE FROM schedules WHERE taskId NOT IN (SELECT id FROM tasks)")
      .run();
    return true;
  }

  // ---- tasks ----

  rowToTask(row) {
    if (!row) return null;
    let images = [];
    try {
      images = JSON.parse(row.images ?? "[]");
    } catch {}
    return {
      id: row.id,
      projectId: row.projectId,
      title: row.title,
      done: Boolean(row.done),
      images,
      createdAt: row.createdAt,
      completedAt: row.completedAt ?? null,
    };
  }

  listTasks() {
    return this.db.prepare("SELECT * FROM tasks ORDER BY createdAt DESC, rowid DESC").all().map((r) => this.rowToTask(r));
  }

  getTask(id) {
    return this.rowToTask(this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id));
  }

  createTask({ projectId, title, done }) {
    const project = this.getProject(projectId);
    if (!project) {
      const err = new Error("待办必须属于一个存在的项目");
      err.status = 400;
      throw err;
    }
    if (project.status !== "open") {
      const err = new Error("项目已完成，不能再添加待办");
      err.status = 400;
      throw err;
    }
    const clean = String(title ?? "").trim();
    if (!clean) {
      const err = new Error("待办内容必填");
      err.status = 400;
      throw err;
    }
    const task = {
      id: createId(),
      projectId,
      title: clean,
      done: Boolean(done),
      images: [],
      createdAt: nowIso(),
      completedAt: task2CompletedAt(done),
    };
    this.db
      .prepare("INSERT INTO tasks(id,projectId,title,done,images,createdAt,completedAt) VALUES (?,?,?,?,?,?,?)")
      .run(task.id, task.projectId, task.title, task.done ? 1 : 0, "[]", task.createdAt, task.completedAt);
    return task;
  }

  updateTask(id, patch) {
    const task = this.getTask(id);
    if (!task) return null;
    if (patch.title !== undefined) {
      const clean = String(patch.title).trim();
      if (!clean) {
        const err = new Error("待办内容必填");
        err.status = 400;
        throw err;
      }
      this.db.prepare("UPDATE tasks SET title = ? WHERE id = ?").run(clean, id);
      task.title = clean;
    }
    if (patch.images !== undefined) {
      if (!Array.isArray(patch.images)) {
        const err = new Error("images 必须是数组");
        err.status = 400;
        throw err;
      }
      this.db.prepare("UPDATE tasks SET images = ? WHERE id = ?").run(JSON.stringify(patch.images.map(String)), id);
      task.images = patch.images.map(String);
    }
    if (patch.done !== undefined) {
      const done = Boolean(patch.done);
      const completedAt = done ? nowIso() : null;
      this.db.prepare("UPDATE tasks SET done = ?, completedAt = ? WHERE id = ?").run(done ? 1 : 0, completedAt, id);
      task.done = done;
      task.completedAt = completedAt;
    }
    return task;
  }

  deleteTask(id) {
    const info = this.db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
    if (info.changes === 0) return false;
    this.db.prepare("DELETE FROM schedules WHERE taskId = ?").run(id);
    return true;
  }

  // ---- schedules ----

  rowToSchedule(row) {
    if (!row) return null;
    let times = [];
    let lastSentOn = {};
    try {
      times = JSON.parse(row.times ?? "[]");
    } catch {}
    try {
      lastSentOn = JSON.parse(row.lastSentOn ?? "{}");
    } catch {}
    return { id: row.id, taskId: row.taskId, enabled: Boolean(row.enabled), times, lastSentOn };
  }

  listSchedules() {
    return this.db.prepare("SELECT * FROM schedules").all().map((r) => this.rowToSchedule(r));
  }

  getSchedule(id) {
    return this.rowToSchedule(this.db.prepare("SELECT * FROM schedules WHERE id = ?").get(id));
  }

  getScheduleByTask(taskId) {
    return this.rowToSchedule(this.db.prepare("SELECT * FROM schedules WHERE taskId = ?").get(taskId));
  }

  upsertSchedule({ taskId, times, enabled }) {
    const task = this.getTask(taskId);
    if (!task) {
      const err = new Error("待办不存在");
      err.status = 400;
      throw err;
    }
    let schedule = this.getScheduleByTask(taskId);
    if (!schedule) {
      schedule = { id: createId(), taskId, enabled: true, times: [], lastSentOn: {} };
      this.db
        .prepare("INSERT INTO schedules(id,taskId,enabled,times,lastSentOn) VALUES (?,?,?,?,?)")
        .run(schedule.id, schedule.taskId, 1, "[]", "{}");
    }
    if (times !== undefined) {
      if (!Array.isArray(times)) {
        const err = new Error("时间格式必须是 HH:MM");
        err.status = 400;
        throw err;
      }
      for (const t of times) {
        if (!/^\d{2}:\d{2}$/.test(String(t).trim())) {
          const err = new Error("时间格式必须是 HH:MM");
          err.status = 400;
          throw err;
        }
      }
      const clean = [...new Set(times.map((t) => String(t).trim()))].sort();
      schedule.times = clean;
      this.db.prepare("UPDATE schedules SET times = ? WHERE id = ?").run(JSON.stringify(clean), schedule.id);
    }
    if (enabled !== undefined) {
      schedule.enabled = enabled !== false;
      this.db.prepare("UPDATE schedules SET enabled = ? WHERE id = ?").run(schedule.enabled ? 1 : 0, schedule.id);
    }
    return schedule;
  }

  deleteSchedule(id) {
    return this.db.prepare("DELETE FROM schedules WHERE id = ?").run(id).changes > 0;
  }

  markScheduleSent(scheduleId, dayKey) {
    const schedule = this.getSchedule(scheduleId);
    if (!schedule) return;
    schedule.lastSentOn = { ...schedule.lastSentOn, [dayKey]: true };
    const keys = Object.keys(schedule.lastSentOn).sort();
    while (keys.length > 14) delete schedule.lastSentOn[keys.shift()];
    this.db.prepare("UPDATE schedules SET lastSentOn = ? WHERE id = ?").run(JSON.stringify(schedule.lastSentOn), scheduleId);
  }

  // ---- channels ----

  rowToChannel(row) {
    if (!row) return null;
    let users = {};
    try {
      users = JSON.parse(row.users ?? "{}");
    } catch {}
    return {
      id: row.id,
      type: row.type === "webhook" ? "webhook" : "clawbot",
      name: row.name ?? "微信账号",
      enabled: Boolean(row.enabled),
      baseUrl: row.baseUrl ?? "",
      botToken: row.botToken ?? "",
      webhookUrl: row.webhookUrl ?? "",
      users,
      createdAt: row.createdAt,
    };
  }

  listChannels() {
    return this.db.prepare("SELECT * FROM channels ORDER BY createdAt ASC, rowid ASC").all().map((r) => this.rowToChannel(r));
  }

  getChannel(id) {
    return this.rowToChannel(this.db.prepare("SELECT * FROM channels WHERE id = ?").get(id));
  }

  createChannel(patch) {
    const p = patch ?? {};
    const channel = {
      id: createId(),
      type: p.type === "webhook" ? "webhook" : "clawbot",
      name: String(p.name ?? "微信账号").trim() || "微信账号",
      enabled: p.enabled !== false,
      baseUrl: p.baseUrl ? String(p.baseUrl) : "",
      botToken: p.botToken ? String(p.botToken) : "",
      webhookUrl: p.webhookUrl ? String(p.webhookUrl) : "",
      users: p.users && typeof p.users === "object" ? p.users : {},
      createdAt: nowIso(),
    };
    this.db
      .prepare("INSERT INTO channels(id,type,name,enabled,baseUrl,botToken,webhookUrl,users,createdAt) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(channel.id, channel.type, channel.name, channel.enabled ? 1 : 0, channel.baseUrl, channel.botToken, channel.webhookUrl, JSON.stringify(channel.users), channel.createdAt);
    return channel;
  }

  updateChannel(id, patch) {
    const channel = this.getChannel(id);
    if (!channel) return null;
    for (const key of ["name", "webhookUrl", "baseUrl", "botToken"]) {
      if (patch?.[key] !== undefined) channel[key] = String(patch[key]).trim();
    }
    if (patch?.enabled !== undefined) channel.enabled = patch.enabled !== false;
    if (patch?.users && typeof patch.users === "object") channel.users = patch.users;
    this.db
      .prepare("UPDATE channels SET name=?,enabled=?,baseUrl=?,botToken=?,webhookUrl=?,users=? WHERE id=?")
      .run(channel.name, channel.enabled ? 1 : 0, channel.baseUrl, channel.botToken, channel.webhookUrl, JSON.stringify(channel.users), id);
    return channel;
  }

  deleteChannel(id) {
    return this.db.prepare("DELETE FROM channels WHERE id = ?").run(id).changes > 0;
  }

  syncChannelState(snapshot) {
    const channel = this.getChannel(snapshot.id);
    if (!channel) return;
    channel.botToken = snapshot.botToken || channel.botToken;
    if (snapshot.baseUrl) channel.baseUrl = snapshot.baseUrl;
    channel.users = snapshot.users ?? channel.users;
    this.updateChannel(snapshot.id, channel);
  }

  // ---- 备份与恢复 ----

  uploadsDir() {
    return join(this.dataDir, "uploads");
  }

  /** 读取 uploads 下所有图片，返回 { 文件名: base64 }。 */
  readImagesContent() {
    const dir = this.uploadsDir();
    const out = {};
    if (!existsSync(dir)) return out;
    for (const f of readdirSync(dir)) {
      if (!/^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp|gif)$/.test(f)) continue;
      try {
        out[f] = readFileSync(join(dir, f)).toString("base64");
      } catch {}
    }
    return out;
  }

  /** 把备份里的 imagesContent 写回 uploads 目录。 */
  writeImagesContent(imagesContent) {
    if (!imagesContent || typeof imagesContent !== "object") return 0;
    const dir = this.uploadsDir();
    mkdirSync(dir, { recursive: true });
    let n = 0;
    for (const [name, b64] of Object.entries(imagesContent)) {
      if (!/^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp|gif)$/.test(name)) continue;
      try {
        writeFileSync(join(dir, name), Buffer.from(b64, "base64"));
        n += 1;
      } catch {}
    }
    return n;
  }

  snapshot() {
    const lastDigestSentOn = {};
    const lastEmailSentOn = {};
    for (const row of this.db.prepare("SELECT key FROM kv").all()) {
      const key = row.key;
      if (key.startsWith("digest:")) lastDigestSentOn[key.slice(7)] = true;
      else if (key.startsWith("email:")) lastEmailSentOn[key.slice(6)] = true;
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      projects: this.listProjects(),
      tasks: this.listTasks(),
      schedules: this.listSchedules(),
      channels: this.listChannels(),
      settings: this.getSettings(),
      lastDigestSentOn,
      lastEmailSentOn,
      imagesContent: this.readImagesContent(),
    };
  }

  restore(backup) {
    if (!backup || typeof backup !== "object") {
      const err = new Error("备份文件格式不对");
      err.status = 400;
      throw err;
    }
    if (backup.data && typeof backup.data === "object") backup = backup.data;
    if (!Array.isArray(backup.projects) || !Array.isArray(backup.tasks)) {
      const err = new Error("备份文件缺少 projects / tasks 数据");
      err.status = 400;
      throw err;
    }
    const ids = new Set(backup.projects.map((p) => p.id));
    const tasks = backup.tasks.filter((t) => ids.has(t.projectId));

    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM projects").run();
      this.db.prepare("DELETE FROM tasks").run();
      this.db.prepare("DELETE FROM schedules").run();
      this.db.prepare("DELETE FROM channels").run();
      this.db.prepare("DELETE FROM settings").run();
      this.db.prepare("DELETE FROM kv").run();
      const insP = this.db.prepare("INSERT INTO projects(id,name,description,status,createdAt,completedAt) VALUES (?,?,?,?,?,?)");
      const insT = this.db.prepare("INSERT INTO tasks(id,projectId,title,done,images,createdAt,completedAt) VALUES (?,?,?,?,?,?,?)");
      const insS = this.db.prepare("INSERT INTO schedules(id,taskId,enabled,times,lastSentOn) VALUES (?,?,?,?,?)");
      const insC = this.db.prepare("INSERT INTO channels(id,type,name,enabled,baseUrl,botToken,webhookUrl,users,createdAt) VALUES (?,?,?,?,?,?,?,?,?)");
      const setS = this.db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)");
      const setK = this.db.prepare("INSERT OR REPLACE INTO kv(key,value) VALUES (?,?)");
      for (const p of backup.projects) {
        insP.run(p.id, p.name ?? "", p.description ?? "", p.status === "completed" ? "completed" : "open", p.createdAt ?? nowIso(), p.completedAt ?? null);
      }
      for (const t of tasks) {
        const images = Array.isArray(t.images) ? t.images : t.image ? [t.image] : [];
        insT.run(t.id, t.projectId, t.title ?? "", t.done ? 1 : 0, JSON.stringify(images), t.createdAt ?? nowIso(), t.completedAt ?? null);
      }
      for (const s of backup.schedules ?? []) {
        insS.run(s.id, s.taskId ?? "", s.enabled === false ? 0 : 1, JSON.stringify(s.times ?? []), JSON.stringify(s.lastSentOn ?? {}));
      }
      for (const c of backup.channels ?? []) {
        insC.run(c.id, c.type === "webhook" ? "webhook" : "clawbot", c.name ?? "微信账号", c.enabled === false ? 0 : 1, c.baseUrl ?? "", c.botToken ?? "", c.webhookUrl ?? "", JSON.stringify(c.users ?? {}), c.createdAt ?? nowIso());
      }
      const st = backup.settings ?? {};
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (st[key] !== undefined) setS.run(key, JSON.stringify(st[key]));
      }
      for (const [k, v] of Object.entries(backup.lastDigestSentOn ?? {})) setK.run(`digest:${k}`, "1");
      for (const [k, v] of Object.entries(backup.lastEmailSentOn ?? {})) setK.run(`email:${k}`, "1");
    });
    tx();
    // 还原图片文件（在事务外，文件系统操作）
    const restoredImages = this.writeImagesContent(backup.imagesContent);
    return {
      projects: backup.projects.length,
      tasks: tasks.length,
      channels: (backup.channels ?? []).length,
      images: restoredImages,
    };
  }
}

function task2CompletedAt(done) {
  return done ? nowIso() : null;
}

export function createRecorder() {
  const records = [];
  return {
    records,
    record(kind, payload) {
      records.push({ at: nowIso(), kind, ...payload });
    },
  };
}
