import { app, nativeTheme } from "electron";
import { release } from "node:os";

app.whenReady().then(() => {
  console.log(
    JSON.stringify({
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: process.platform,
      release: release(),
      prefersReducedTransparency: nativeTheme.prefersReducedTransparency,
      shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
    }),
  );
  app.quit();
});
