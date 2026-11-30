import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Button } from "react-native-paper";

import { setServerUrl, setToken, api } from "../backend/api";
import { Hint, Page } from "../ui/kit";

const URL_KEY = "orderflowServerUrl";
const PW_KEY = "orderflowPassword";

export function Login({ navigation }: { navigation: { replace: (route: "Tabs") => void } }) {
  const [url, setUrl] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [msgErr, setMsgErr] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    AsyncStorage.multiGet([URL_KEY, PW_KEY]).then(([[, u], [, p]]) => {
      if (u) setUrl(u);
      if (p) setPassword(p);
    });
  }, []);

  const go = async () => {
    const u = url.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/.+/.test(u)) {
      setMsg("请填写 http:// 开头的地址");
      setMsgErr(true);
      return;
    }
    setBusy(true);
    setMsg("正在连接…");
    setMsgErr(false);
    try {
      const res = await api.login(u, password);
      if (!res.ok) {
        setMsg("密码不对或服务不可用");
        setMsgErr(true);
        return;
      }
      const data = (await res.json()) as { token?: string };
      if (data.token) await setToken(data.token);
      await setServerUrl(u);
      await AsyncStorage.setItem(PW_KEY, password);
      navigation.replace("Tabs");
    } catch {
      setMsg("连接失败，请检查地址和网络");
      setMsgErr(true);
    } finally {
      setBusy(false);
    }
  };

  const inputStyle = {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
  } as const;

  return (
    <Page>
      <View style={{ paddingTop: 24, gap: 10 }}>
        <Text style={{ fontSize: 22, fontWeight: "700" }}>订单跟进清单</Text>
        <Hint>填入服务端地址即可使用，例如 http://192.168.1.10:8787</Hint>
        <TextInput
          style={inputStyle}
          mode="outlined"
          label="服务端地址"
          placeholder="http://192.168.1.10:8787"
          value={url}
          autoCapitalize="none"
          keyboardType="url"
          onChangeText={setUrl}
        />
        <TextInput
          style={inputStyle}
          mode="outlined"
          label="访问密码"
          value={password}
          secureTextEntry
          onChangeText={setPassword}
        />
        {msg ? (
          <Text style={{ fontSize: 12.5, color: msgErr ? "#a33a2c" : "#565b53" }}>{msg}</Text>
        ) : null}
        <Button mode="contained" disabled={busy} onPress={() => void go()}>
          开始使用
        </Button>
        <Hint>
          登录后即可查看待办；悬浮球需在系统设置中允许「显示在其他应用上层」。
        </Hint>
      </View>
    </Page>
  );
}
