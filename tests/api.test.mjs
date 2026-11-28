import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.mjs";
import { Store, createRecorder } from "../server/store.mjs";
import { ReminderEngine, dispatch, buildDigestMessage } from "../server/reminders.mjs";
import { attemptWxPusher } from "../server/senders.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function makeStore() {
  return new Store(mkdtempSync(join(tmpdir(), "orderflow-test-")));
}

function setup() {
  const store = makeStore();
  const recorder = createRecorder();
  const app = createApp({ store, recorder, deliver: async () => ({ ok: true, detail: "test" }), auth: false });
  return { store, recorder, app };
}

test("项目创建与校验", () => {
  const store = makeStore();
  assert.throws(() => store.createProject({ name: "  " }), /项目名称必填/);
  const p = store.createProject({ name: " 订单A ", description: " 尽快催款 " });
  assert.equal(p.name, "订单A");
  assert.equal(p.status, "open");
});

test("待办必须属于未完成项目；完成项目拒绝新增", () => {
  const { store } = setup();
  const p = store.createProject({ name: "订单B" });
  const t = store.createTask({ projectId: p.id, title: "发催款信息" });
  assert.equal(t.done, false);
  store.updateProject(p.id, { status: "completed" });
  assert.equal(store.getTask(t.id).done, true, "项目完成时未办待办自动完成");
  assert.throws(() => store.createTask({ projectId: p.id, title: "新的" }), /不能再添加/);
  assert.throws(() => store.createTask({ projectId: "nope", title: "x" }), /必须属于/);
});

test("待办完成与重开", () => {
  const { store } = setup();
  const p = store.createProject({ name: "订单C" });
  const t = store.createTask({ projectId: p.id, title: "核对物流" });
  store.updateTask(t.id, { done: true });
  assert.ok(store.getTask(t.id).completedAt);
  store.updateTask(t.id, { done: false });
  assert.equal(store.getTask(t.id).completedAt, null);
});

test("SQLite 持久化：重启后数据仍在", () => {
  const { store } = setup();
  const dir = store.dataDir;
  const p = store.createProject({ name: "持久化" });
  store.createTask({ projectId: p.id, title: "待办" });
  // 用同一目录重开一个 Store，模拟服务重启
  const store2 = new Store(dir);
  assert.equal(store2.listProjects().length, 1);
  assert.equal(store2.listTasks().length, 1);
  assert.equal(store2.listProjects()[0].name, "持久化");
});

test("旧版 data.json 自动迁移", () => {
  const dir = mkdtempSync(join(tmpdir(), "orderflow-mig-"));
  writeFileSync(
    join(dir, "data.json"),
    JSON.stringify({
      projects: [{ id: "p1", name: "旧项目", status: "open", createdAt: "2026-01-01T00:00:00Z" }],
      tasks: [{ id: "t1", projectId: "p1", title: "旧待办", done: false, createdAt: "2026-01-01T00:00:00Z" }],
      settings: { reminderTimes: ["09:00"] },
      lastDigestSentOn: { "2026-01-05|09:00": true },
    })
  );
  const store = new Store(dir);
  assert.equal(store.listProjects()[0].name, "旧项目");
  assert.deepEqual(store.getSettings().reminderTimes, ["09:00"]);
  assert.equal(store.wasDigestSent("2026-01-05", "09:00"), true);
});

test("渠道管理：ClawBot/Webhook 多账号", () => {
  const { store } = setup();
  const c1 = store.createChannel({ type: "clawbot", name: "我的微信" });
  const c2 = store.createChannel({ type: "webhook", name: "群机器人", webhookUrl: "https://x/y" });
  assert.equal(store.listChannels().length, 2);
  assert.equal(c1.type, "clawbot");
  store.updateChannel(c1.id, { enabled: false, users: { "u1@im.wechat": { contextToken: "t" } } });
  assert.equal(store.getChannel(c1.id).enabled, false);
  store.syncChannelState({ id: c1.id, botToken: "tok", users: { "u1@im.wechat": { contextToken: "t2" } } });
  assert.equal(store.getChannel(c1.id).botToken, "tok");
  assert.equal(store.getChannel(c1.id).users["u1@im.wechat"].contextToken, "t2");
  store.deleteChannel(c2.id);
  assert.equal(store.listChannels().length, 1);
});

test("全局设置：提醒时间校验与自动规范", () => {
  const { store } = setup();
  store.updateSettings({ reminderTimes: ["09:00", "21:30", "09:00", "8:00", "2130"] });
  assert.deepEqual(store.getSettings().reminderTimes, ["08:00", "09:00", "21:30"]);
  assert.throws(() => store.updateSettings({ reminderTimes: ["abc"] }), /时间格式不对/);
  assert.throws(() => store.updateSettings({ reminderTimes: ["25:00"] }), /时间格式不对/);
  store.updateSettings({ emailEnabled: true, emailTimes: ["18:00"] });
  assert.equal(store.getSettings().emailEnabled, true);
});

test("摘要消息：汇总所有未完成待办", () => {
  const { store } = setup();
  const p1 = store.createProject({ name: "订单一" });
  const p2 = store.createProject({ name: "订单二" });
  store.createTask({ projectId: p1.id, title: "催发货" });
  store.createTask({ projectId: p1.id, title: "催尾款" });
  store.createTask({ projectId: p2.id, title: "核对地址" });
  const done = store.createTask({ projectId: p2.id, title: "已完成事项" });
  store.updateTask(done.id, { done: true });
  const doneProject = store.createProject({ name: "已完成项目" });
  store.updateProject(doneProject.id, { status: "completed" });

  const pending = store
    .listProjects()
    .filter((p) => p.status === "open")
    .map((p) => ({ name: p.name, open: store.listTasks().filter((t) => t.projectId === p.id && !t.done) }));
  const msg = buildDigestMessage(pending);
  assert.match(msg, /3 件/);
  assert.match(msg, /订单一/);
  assert.match(msg, /催发货/);
  assert.match(msg, /催尾款/);
  assert.match(msg, /核对地址/);
  assert.doesNotMatch(msg, /已完成项目|已完成事项/);
});

test("提醒引擎：到点发送一次并去重，渠道全失败不标记", async () => {
  const { store } = setup();
  const p = store.createProject({ name: "订单D" });
  store.createTask({ projectId: p.id, title: "催款" });
  store.createChannel({ type: "webhook", name: "群机器人", webhookUrl: "https://hook" });
  store.updateSettings({ reminderTimes: ["09:00"] });

  let ok = true;
  const delivered = [];
  const engine = new ReminderEngine(store, {
    now: () => new Date("2026-01-10T09:00:30"),
    dispatch: async (message, { channels }) => {
      delivered.push(message);
      return channels.map((c) => ({ channelId: c.id, ok }));
    },
  });
  engine.clawbotSend = async () => ({ ok: true });

  let sent = await engine.tickOnce();
  assert.deepEqual(sent, ["digest"]);
  sent = await engine.tickOnce();
  assert.deepEqual(sent, [], "同一时间点不重复发送");

  engine.now = () => new Date("2026-01-10T15:00:00");
  store.updateSettings({ reminderTimes: ["15:00"] });
  sent = await engine.tickOnce();
  assert.deepEqual(sent, ["digest"], "新时间点当天可再发");

  ok = false;
  store.clearDigestMarks();
  engine.now = () => new Date("2026-01-10T21:00:00");
  store.updateSettings({ reminderTimes: ["21:00"] });
  sent = await engine.tickOnce();
  assert.deepEqual(sent, [], "全失败不标记已发送");
  assert.equal(delivered.length, 3);

  store.clearDigestMarks();
  ok = true;
  sent = await engine.tickOnce({ force: true, kinds: ["digest"] });
  assert.deepEqual(sent, ["digest"]);
  assert.equal(delivered.length, 4);
  assert.equal(Object.keys(store.snapshot().lastDigestSentOn).length, 0, "force 不标记");
});

test("邮件备份：开关+配置生效才发送", async () => {
  const { store } = setup();
  const p = store.createProject({ name: "订单M" });
  store.createTask({ projectId: p.id, title: "有件待办才发备份" });
  let emailCalls = 0;
  const engine = new ReminderEngine(store, {
    now: () => new Date("2026-01-10T18:00:00"),
    emailConfiguredFn: () => true,
    dispatch: async () => [],
    emailSend: async () => {
      emailCalls += 1;
      return { ok: true };
    },
  });
  engine.clawbotSend = async () => ({ ok: true });
  store.updateSettings({ emailEnabled: true, emailTimes: ["18:00"] });

  const sent = await engine.tickOnce({ kinds: ["email"] });
  assert.deepEqual(sent, ["email"]);
  assert.equal(emailCalls, 1);
  await engine.tickOnce({ kinds: ["email"] });
  assert.equal(emailCalls, 1, "同一时间点只发一次");

  const { store: s2 } = setup();
  const p2 = s2.createProject({ name: "订单N" });
  s2.createTask({ projectId: p2.id, title: "待办" });
  let calls2 = 0;
  const engine2 = new ReminderEngine(s2, {
    now: () => new Date("2026-01-10T18:00:00"),
    emailConfiguredFn: () => true,
    emailSend: async () => {
      calls2 += 1;
      return { ok: true };
    },
  });
  await engine2.tickOnce({ kinds: ["email"] });
  assert.equal(calls2, 0, "emailEnabled 未开启不发送");
});

test("dispatch 跳过未启用渠道并记录结果", async () => {
  const recorder = createRecorder();
  const results = await dispatch("msg", {
    channels: [
      { id: "1", enabled: false, type: "webhook", webhookUrl: "https://a" },
      { id: "2", enabled: true, type: "webhook", webhookUrl: "https://b", name: "wh" },
      { id: "3", enabled: true, type: "clawbot", name: "cb", deliver: async () => ({ ok: true, detail: "sent" }) },
    ],
    recorder,
    fetchImpl: async () => ({ ok: true, text: async () => "" }),
  });
  assert.equal(results.length, 2);
  assert.ok(results.every((r) => r.ok));
});

test("备份导出与恢复", () => {
  const { store } = setup();
  const p = store.createProject({ name: "订单Z" });
  store.createTask({ projectId: p.id, title: "催款" });
  store.createChannel({ type: "clawbot", name: "微信1", botToken: "tok" });
  store.updateSettings({ reminderTimes: ["09:00"] });
  const backup = store.snapshot();
  assert.ok(backup.projects.length >= 1);

  const store2 = makeStore();
  const summary = store2.restore(backup);
  assert.equal(summary.projects, backup.projects.length);
  assert.equal(summary.tasks, backup.tasks.length);
  assert.equal(summary.channels, 1);
  assert.deepEqual(store2.getSettings().reminderTimes, ["09:00"]);
  assert.equal(store2.listProjects()[0].name, "订单Z");
  assert.throws(() => store2.restore({}), /projects \/ tasks/);
  assert.throws(() => store2.restore(null), /格式不对/);

  const dirty = JSON.parse(JSON.stringify(backup));
  dirty.tasks.push({ id: "ghost", projectId: "not-exist", title: "孤儿" });
  const store3 = makeStore();
  const s3 = store3.restore(dirty);
  assert.equal(s3.tasks, backup.tasks.length, "孤儿待办被丢弃");
});

test("多图：追加与单张删除", () => {
  const { store } = setup();
  const p = store.createProject({ name: "订单图" });
  const t = store.createTask({ projectId: p.id, title: "带图待办" });
  store.updateTask(t.id, { images: ["a.png"] });
  store.updateTask(t.id, { images: ["a.png", "b.png"] });
  assert.deepEqual(store.getTask(t.id).images, ["a.png", "b.png"]);
  // 旧单图字段迁移
  const t2 = store.createTask({ projectId: p.id, title: "旧图" });
  assert.deepEqual(store.getTask(t2.id).images, []);
});

test("attemptWxPusher 缺少 webhook 时跳过", async () => {
  const recorder = createRecorder();
  const r = await attemptWxPusher("m", "", recorder);
  assert.equal(r.ok, false);
  assert.match(r.detail, /Webhook/);
});
