// A look at the window on this machine's platform, light and dark, with the request OPENTG_WINDOW_REQUEST names:
// OPENTG_WINDOW_REQUEST=requests/chat.json nsh test look.test.ts --target linux
import { open, test } from "nsh/test";

for (const colorScheme of ["light", "dark"] as const)
  test(colorScheme, async () => {
    const app = await open(".", { colorScheme });
    await app.screenshot(`.nsh/look-${colorScheme}.png`);
  });
