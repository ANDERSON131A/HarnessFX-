/*
 * 設計決策：Host 只宣告偏好設定，會話監聽與播放留在現有 DSH Client。
 * 不另開服務、不佔用輸入區、不保存對話；音效包製作不屬於本插件。
 * 新安裝直接啟用、五軌全滿；後續尊重使用者設定。私人素材不隨發行版散布。
 * 訂閱、事件、播放應分開驗證，不能用試音代替實機事件驗收。
 */
export const name = 'harnessfx-player';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// Use the loader's own schema implementation for a locally linked package.
// The desktop Host does not inherit the shell-only DSH_INSTALL_DIR hint.
const installation = process.env.DSH_INSTALL_DIR ?? (process.versions.electron
  ? join(dirname(process.execPath), 'resources', 'app.asar', 'dsh') : null);
const runtime = createRequire(installation ? join(installation, 'package.json') : import.meta.url);
const schema = runtime('@deepseek-ai/schemastery');
export const Config = schema.object({ playback: schema.string().default('').volatile() });
export function apply(ctx) {
  ctx.inject(['settings'], child => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
  });
}
