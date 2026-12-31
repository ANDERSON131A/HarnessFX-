# 參與 HarnessFX Player 開發

想安裝或更換音效？請先看 [使用指南](README.md)。這裡說明如何定位問題、修改程式與驗證發行內容。

## 回報問題

請複製以下欄位。不要附上完整對話、工作階段 ID、個人音檔、設定檔或整份部署檔。涉及隱私與安全的問題請先私下聯絡維護者，避免在公開 Issue 貼資料。

```text
DSH 版本、作業系統、插件版本：
安裝方式：本機連結 / 安裝包 / 其他
音效來源：內建 / HFX JSON / 原始包 / 個人 MP3
最短重現步驟：
預期結果與實際結果：
獨立測試音是否有聲：
開始新回合前後：已連線 __/__，收到事件 __，已播放提示音 __
其他狀態文字（移除私人資訊）：
```

## 第一次建置

建議使用 Node.js 26 和 npm，在原始碼根目錄執行。純建置與一般測試不需要 DSH、不必執行 `npm install`，也不需要下載任何聲音。

```powershell
npm run build
npm test
```

每次修改來源後都要先建置。測試會比較重新產生的客戶端與部署檔，避免測到舊版。沒有私人原始包時，相關選用測試會跳過。測試中的音訊輸出與會話傳輸為模擬，不代表實機已經出聲。

### 選用：本機整合測試

在已設定 `DSH_INSTALL_DIR` 的 DSH 終端執行 `npm run test:sitl`。它使用該安裝的 Cordis 和 WebServer，僅在本機隨機埠模擬身分與事件，測試實際 HTTP 傳輸、卸載、重新掛載和模組快取，不存取正式服務或播放音效。

如有合法取得的相容原始包，可僅在目前 PowerShell 設定 `HFX_ORIGINAL_ARCHIVE` 為該 `.tgz` 的完整路徑後執行 `npm test`。不必為此更改部署預設。

在 DSH 桌面版提供 `DSH_INSTALL_DIR` 和 `DSH_NODE_EXECUTABLE` 的 PowerShell 環境，使用預設自動啟用的建置執行下列測試。它使用安裝版 Cordis 的依賴檢查及生命週期，但不連接真實會話。

```powershell
$previous = $env:ELECTRON_RUN_AS_NODE
try {
  $env:ELECTRON_RUN_AS_NODE = '1'
  & $env:DSH_NODE_EXECUTABLE tests/cordis.integration.js
} finally {
  $env:ELECTRON_RUN_AS_NODE = $previous
}
```

## 從哪裡改起

| 需求 | 入口 | 驗證重點 |
| --- | --- | --- |
| 設定頁、啟用與會話訂閱 | [客戶端模板](src/client.template.js)、[Host 設定](index.js) | 停用、重連、卸載後不應殘留監聽器 |
| 哪個事件應該發聲 | [會話狀態](src/session-state.js) | 序號去重、回合邊界、跨會話隔離 |
| 提示音與背景切換 | [播放器](src/player.js)、[混音](src/mixer.js)、[背景](src/background.js)、[授權提醒](src/reminder.js) | 音量、淡出、冷卻、取消與資源釋放 |
| 新增音效或修改映射 | [格式與選擇器](src/pack.js)、[素材映射](src/starter-rules.js)、[匯入器](src/starter.js) | 檔案上限、非法格式、靜音規則與繼承 |
| CLI 與建置 | [參數解析](scripts/config.js)、[本機素材](scripts/local.js)、[建置腳本](scripts/build-client.js) | 乾淨版不可讀入個人設定或音檔 |

`client.js` 是自動產物，不要手改。新增模組時同步檢查建置腳本的模組清單及匯入轉換。[舊橋接模型](src/bridge.js) 不會打包到實際客戶端。

**訂閱開發注意事項：** 在 Cordis 中，`remote:session` 和 `remote:settings` 必須各自宣告，只有 `remote` 不夠。一般 RPC 要解開 `RemoteResult`，串流則直接迭代。`connection/reset` 也可能出現在首次連線；不要把它一律當成停用訊號。

## 提交前

- 一次聚焦一項變更。修錯時先加入能重現問題的測試，再說明修正前後差異。
- `npm run build`、`npm test` 通過；註明哪些檢查使用模擬、哪些在實機完成。
- 若修改播放流程，另測新回合、工具執行、靜音、停用、重連與重開後保存。獨立試音不能取代這些驗證。
- 用 `git status --short --ignored` 及 `git diff --cached` 檢查提交內容。不要強制加入個人設定、音訊、對話紀錄或本機部署檔。
- 變更使用者可見行為時更新 [README](README.md)。請確認提交的內容可依 [MIT](LICENSE) 授權，並註明第三方來源。

## 維護者：公開與打包前檢查

1. 確認新增素材有權公開、保留必要的上游聲明，並檢查封包包含 MIT 授權。`private: true` 用於防止意外發布至 npm。
2. 第一次公開前審查 Git 待提交檔案及歷史；`.gitignore` 不會移除已提交的資料。不要直接上傳工作資料夾的 ZIP。
3. **在另一份乾淨的 Git 副本內**執行下列指令，不要在 DSH 連結的個人工作目錄執行。`prepack` 會以內建音效覆寫該副本的 `client.js`。

   ```powershell
   npm run build
   npm test
   npm pack --dry-run
   npm pack
   ```

4. 檢查清單中有 `client.js`、`index.js`、`cordis.patch.yml`、`package.json`、圖示與語系。確認沒有 `.hfx-local.json`、`.local/`、工作日誌或私有素材。檔名檢查不能排除嵌入的音訊，因此必須從乾淨來源建置且不可跳過 `prepack`。
5. 在沒有個人設定的 DSH 測試環境驗證首次安裝、事件音效及解除安裝。記錄版本與已知限制後再發行；`npm pack` 只會產生本機封包，不會上傳。
