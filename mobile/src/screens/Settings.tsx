import { useEffect, useState } from "react";
import { NativeModules, Text, View } from "react-native";
import { Switch } from "react-native-paper";

import { getServerUrl } from "../backend/api";
import { Card, Page, SectionTitle, TabTitle } from "../ui/kit";

export function Settings() {
  const [serverUrl, setServerUrlState] = useState("");
  const [bubbleOn, setBubbleOn] = useState(false);
  const [overlayOk, setOverlayOk] = useState(true);
  const [hint, setHint] = useState("");

  useEffect(() => {
    getServerUrl().then((u) => setServerUrlState(u || "未配置"));
    NativeModules.OrderFlowBubble?.status?.()
      .then((s: { running: boolean; overlayPermission: boolean }) => {
        setBubbleOn(s.running);
        setOverlayOk(s.overlayPermission);
      })
      .catch(() => undefined);
  }, []);

  const toggleBubble = async (on: boolean) => {
    setHint("");
    if (on && !overlayOk) {
      setHint("请先在系统设置中允许「显示在其他应用上层」后重试");
      return;
    }
    setBubbleOn(on);
    try {
      if (on) await NativeModules.OrderFlowBubble?.start?.();
      else await NativeModules.OrderFlowBubble?.stop?.();
    } catch (e) {
      setBubbleOn(!on);
      setHint(String((e as Error).message));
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
              {overlayOk
                ? "在其它应用上方显示待办数量与快捷入口。"
                : "尚未授权：请在系统设置 → 应用 → 订单跟进 → 权限中开启「显示在其他应用上层」。"}
            </Text>
            {hint ? <Text style={{ fontSize: 12, color: "#a33a2c", marginTop: 4 }}>{hint}</Text> : null}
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
          </Text>
        </View>
      </Card>
      <View style={{ paddingBottom: 90 }} />
    </Page>
  );
}
