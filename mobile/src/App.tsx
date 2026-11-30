import AsyncStorage from "@react-native-async-storage/async-storage";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { useColorScheme } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { ActivityIndicator, MD3DarkTheme, MD3LightTheme, Provider as PaperProvider } from "react-native-paper";

import { darkTheme, lightTheme } from "./theme/theme";
import { RootNavigator } from "./navigation";

const URL_KEY = "orderflowServerUrl";

export default function App() {
  const scheme = useColorScheme();
  const theme = scheme === "dark" ? darkTheme : lightTheme;
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      const v = await AsyncStorage.getItem(URL_KEY);
      if (alive) setConfigured(!!v);
    };
    void check();
    const timer = setInterval(check, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (configured === null) {
    return <ActivityIndicator style={{ flex: 1, alignSelf: "center" }} />;
  }

  return (
    <PaperProvider theme={theme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <NavigationContainer theme={scheme === "dark" ? darkTheme : lightTheme}>
        <RootNavigator initial={configured ? "Tabs" : "Login"} />
      </NavigationContainer>
    </PaperProvider>
  );
}
