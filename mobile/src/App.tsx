import AsyncStorage from "@react-native-async-storage/async-storage";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { MD3DarkTheme, MD3LightTheme, Provider as PaperProvider, ActivityIndicator } from "react-native-paper";
import { useColorScheme } from "react-native";

import { darkTheme, lightTheme } from "./theme/theme";
import { RootNavigator } from "./navigation";

const URL_KEY = "orderflowServerUrl";

export default function App() {
  const scheme = useColorScheme();
  const theme = scheme === "dark" ? darkTheme : lightTheme;
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(URL_KEY).then((v) => setConfigured(!!v));
    // 服务端地址变化（登录页保存后）时刷新
    const timer = setInterval(async () => {
      const v = await AsyncStorage.getItem(URL_KEY);
      setConfigured(!!v);
    }, 1500);
    return () => clearInterval(timer);
  }, []);

  if (configured === null) {
    return <ActivityIndicator style={{ flex: 1, alignSelf: "center" }} />;
  }

  return (
    <PaperProvider theme={theme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <RootNavigator initial={configured ? "Tabs" : "Login"} />
    </PaperProvider>
  );
}
