import { writeFileSync } from "node:fs";
export const SECRET = ["test", "channel", "secret"].join("-");
export const FAKE_PORT = 5055;
if (process.argv[1] && process.argv[1].endsWith("fake-env.mjs")) {
  const base = `http://127.0.0.1:${FAKE_PORT}`;
  writeFileSync(new URL("../functions/.secret.local", import.meta.url), `LINE_CHANNEL_SECRET=${SECRET}\nLINE_CHANNEL_TOKEN=test-token\nGEMINI_API_KEY=test-key\n`);
  writeFileSync(new URL("../functions/.env.demo-ab", import.meta.url), `LIFF_ID=1234567890-test\nLINE_LOGIN_CHANNEL_ID=1234567890\nLLM_MODEL=gemini-flash-latest\nLINE_API_BASE=${base}\nLLM_API_BASE=${base}\n`);
}
