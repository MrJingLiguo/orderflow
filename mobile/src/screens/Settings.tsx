import { useEffect, useState } from "react";
import { NativeModules, Platform, Text, View } from "react-native";
import { Switch } from "react-native-paper";

import { getServerUrl } from "../backend/api";
import { Card, Page, SectionTitle, TabTitle } from "../ui/kit";

type BubbleModule = {
  start: () => Promise<boolean>;
  stop: () => Promise<boolean>;
  status: () => Promise<{ running: boolean }>;
};

// 悬浮球原生模块（由 scripts/apply-android-bubble.mjs 注入到 prebuild 生成的安卓工程）
const Bubble = (NativeModules.OrderFlowBubble as BubbleModule | undefined) ?? null;

export function Settings() {
  const [serverUrl, setServerUrlState] = useState("");
  const [bubbleOn, setBubbleOn] = useState(false);

  useEffect(() => {
    getServerUrl().then((u) => setServerUrlState(u || "未配置"));
    if (Bubble) {
      Bubble.status()
        .then((s) => setBubbleOn(s.running))
        .catch(() => undefined);
    }
  }, []);

  const toggleBubble = async (on: boolean) => {
    setBubbleOn(on);
    try {
      if (on) await Bubble?.start();
      else await Bubble?.stop();
    } catch {
      setBubbleOn(!on);
    }
  };

  return (
    <Page>
      <TabTitle title="设置" />
      <SectionTitle text="服务端" />
      <Card>
        <View style={{ padding: 14, gap: 6 }}>
          <Text style={{ fontSize: 14.5 }}>服务端地址</Text>
          <Text style={{ fontSize: 12, color: "#8a8f85" }}>{serverUrl}</Text>
          <Text style={{ fontSize: 12, color: "#8a8f85" }}>
            修改地址请在应用列表中清除应用数据后重新打开，或在电脑端「设置」中确认。
          </Text>
        </View>
      </Card>
      <SectionTitle text="悬浮球" />
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", padding: 14, gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14.5 }}>显示悬浮球</Text>
            <Text style={{ fontSize: 12, color: "#8a8f85" }}>
              在其它应用上方显示待办数量与快捷入口，需允许「显示在其他应用上层」权限。
            </Text>
          </View>
          <Switch value={bubbleOn} onValueChange={(v) => void toggleBubble(v)} />
        </View>
      </Card>
      <SectionTitle text="关于" />
      <Card>
        <View style={{ padding: 14, gap: 4 }}>
          <Text style={{ fontSize: 14.5 }}>订单跟进清单</Text>
          <Text style={{ fontSize: 12, color: "#8a8f85" }}>
            React Native + Expo + Material Design 3 构建；数据保存在服务端。
            {Platform.OS === "android" ? " 安卓 8.0 以上可用。" : ""}
          </Text>
        </View>
      </Card>
      <View style={{ paddingBottom: 90 }} />
    </Page>
  );
}
