# HarnessFX Player

![HarnessFX 波形標誌](assets/brand/HarnessFX-Banner.png)

[![CI](https://github.com/ANDERSON131A/HarnessFX-/actions/workflows/ci.yml/badge.svg)](https://github.com/ANDERSON131A/HarnessFX-/actions/workflows/ci.yml) · [MIT](LICENSE) · [回報問題](https://github.com/ANDERSON131A/HarnessFX-/issues/new/choose)

在 DeepSeek Harness（DSH）裡，用聲音分辨助手正在思考、執行工具、等待授權，還是已經完成。播放器直接在 DSH 客戶端運作，不必另開網頁、啟動音效伺服器或下載音效包。

**首次使用會自動啟用，主音量與四個分類預設都是 100%。** 戴耳機時，建議先在插件設定頁調低主音量。安裝時不會播放開場音。

[安裝](#安裝) · [使用](#使用) · [沒聽到聲音](#沒聽到聲音) · [個人化](#個人化) · [Studio 展示](#studio-展示) · [參與開發](CONTRIBUTING.md)

## Studio 展示

[HarnessFX SITL Studio v0.3.1](archive/HarnessFX-SITL-Studio-v0.3.1.html) 是本播放器開發時的依據：完整的音效面板、材質包工作台，以及內建原創音訊。檔案保留原始位元組（SHA-256 `3cca9197…47c28`），可直接用瀏覽器開啟試聽，不依賴 DSH。

它只作為歷史依據與展示，**不屬於插件發行包**，`npm run build` 不會讀取它。播放器沿用的事件與音效鍵以此版本為準；後續開發見 `feature/pulse-studio` 分支。

## 安裝

目前以 Windows 桌面版 DSH `0.4.0-rc.1` 為驗證環境。其他版本與平台尚未確認。下列步驟適用於原始碼目錄，不需要 npm 安裝相依套件。

1. 下載並解壓原始碼，或執行以下指令。把資料夾放在打算長期保留的位置。

   ```powershell
   git clone https://github.com/ANDERSON131A/HarnessFX-.git harnessfx-player
   cd harnessfx-player
   ```
2. 安裝 Node.js（開發測試使用 Node 26），在包含 `package.json` 的目錄開啟 PowerShell，執行：

   ```powershell
   npm run build
   (Get-Location).Path
   ```

3. 在 DSH 的 **Plugins → Add plugin** 選擇本機目錄，提供上一步顯示的完整路徑。選整個資料夾，不是 `client.js`。也可以請 DSH 助手「將這個本機資料夾安裝為插件」，附上該路徑。
4. 在 **Plugins → HarnessFX Player** 確認已啟用，開始一輪新對話。無須匯入任何檔案。

> 找不到 `client.js`？它由建置產生，不在 Git 裡。先確認 `npm run build` 成功，再重新載入插件。若採用本機連結安裝，不要移動或刪除原始碼目錄。

## 使用

| 想做什麼 | 在插件設定頁操作 |
| --- | --- |
| 只想聽完成或授權提醒 | 把背景、環境和操作調到 0，保留通知與主音量 |
| 暫時安靜，但繼續接收事件 | 使用靜音；停用則會中止監聽 |
| 改變音效密度 | 選工坊、數位或精簡。風格調整增益與冷卻時間，不是切換整套素材 |
| 保存設定 | 調整後等「偏好已儲存」。啟用、靜音、音量、風格及語言偏好由 DSH 保存 |
| 停用或移除 | 在 DSH 插件管理頁停用或移除插件；不需要終止額外的服務 |

內建 11 個合成音效。背景隨狀態淡入淡出，提示音可暫時壓低背景。最多同時監聽 8 個一般會話，優先執行中、再按最近更新排序，**不只目前分頁**。不直接訂閱子代理，代理提示是從工具呼叫與結果推斷。

## 沒聽到聲音

先看設定頁的「已連線 → 收到事件 → 已播放提示音」。三個數字代表不同階段：

| 現象 | 如何判斷與處理 |
| --- | --- |
| 測試聲音也沒響 | 檢查系統輸出裝置及應用程式音量。測試音是獨立合成音，不會驗證訂閱 |
| 已連線 `0/0` | 查看清單狀態。沒有符合的會話時開始一輪一般對話；清單逾時會自動重試一次 |
| 已連線 `0/N` | 已建立訂閱但沒有收到就緒訊號。檢查 DSH 連線和是否顯示部分監聽 |
| 收到事件增加，提示音沒有增加 | 確認沒有靜音、音量不為零。並非每個事件都會播放；中途加入可能要等下一輪才有工具音 |
| 顯示播放被阻擋 | 在設定頁按「重新啟用音效」，讓客戶端取得使用者操作 |

「已播放提示音」不含背景、試音或重複提醒，也不保證喇叭實際出聲。重連時會嘗試重新訂閱，不補播斷線期間的事件。若仍有問題，請依[回報範本](CONTRIBUTING.md#回報問題)提供不含對話的診斷資料。

## 個人化

設定頁可暫時選用 HFX v1 JSON，或匯入支援的 HarnessFX 0.4.0 原始壓縮檔。手動選檔只在本次載入有效。若要跨啟動套用，在本機原始碼目錄執行以下**獨立範例**，替換成自己的路徑：

```powershell
# 僅查看本機 CLI 設定，不代表 DSH 內即時值
node scripts/config.js status
# 只替換思考背景，MP3 上限 8 MiB
node scripts/config.js --thinking "C:\Music\thinking.mp3"
# 只取消上述替換
node scripts/config.js --thinking reset
# 選用自己持有的相容原始包
node scripts/config.js --starter "C:\Music\dsh-harnessfx-0.4.0.tgz"
# 只調整列出的欄位，音量範圍 0–1
node scripts/config.js --enabled on --muted off --master 0.4 --profile minimal
node scripts/config.js --bgm 0.3 --ambience 0.2 --sfx 0.8 --alert 1
```

CLI 會重新建置 `client.js`，重載插件才生效。風格接受 `workshop`、`digital`、`minimal`。`node scripts/config.js reset` 會移除**所有**本機來源與 CLI 覆寫、恢復內建音效，但不刪除 DSH 已存的偏好。重新建置個人版前請保留來源音檔。

**隱私提醒：** 本機設定 `.hfx-local.json` 含路徑，建置檔 `client.js` 可能包含整段個人音訊。即使思考音只在本機連線播放，能取得建置檔的其他客戶端仍能讀取它。不要在共用環境嵌入私人音檔，也不要直接打包整個工作目錄。插件不將對話正文寫入偏好或診斷計數。

## 相容性與授權

這是播放器，不是音效包編輯器。文字回覆音在訊息提交時觸發，而非第一個 token。動態環境音、依活動量調整背景強度及數位風格專屬素材尚未實作。

本專案的原創程式與文件採用 [MIT 授權](LICENSE)。內建聲音由建置腳本產生。[Studio v0.3.1](archive/HarnessFX-SITL-Studio-v0.3.1.html) 內的原創音訊隨倉庫公開作為開發依據與展示，檔案未經修改。第三方 HarnessFX 原始包及個人音檔不隨公開建置提供，也不在本授權範圍內。相容匯入使用本播放器的事件映射，音高和音量可能與原版不同。指紋比對只識別相容版本，不代表授權或數位簽章。請只使用有權使用的素材。
