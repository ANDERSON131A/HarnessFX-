# HarnessFX Pulse 試聽室

這是獨立的本機試聽工具，不會連接 DSH。從使用者提供的 Studio v0.3.1 文件讀取三段原曲，驗證原檔 SHA-256，只解析資料，不執行來源文件。輸出包含完整音訊，請勿把輸出放進公開倉庫或插件發行包。

從倉庫根目錄執行（實際路徑可改）：

```sh
node lab/build.mjs ../HarnessFX-Studio-Archive/archive/HarnessFX-SITL-Studio-v0.3.1.html ../HarnessFX-Audio-Lab/index.html
```

使用新版 Edge 或 Chrome 開啟輸出的 HTML，等候本機解碼與分析。按播放、按 A/B/C 切換版本，或點選波形跳轉。初始試聽音量 40%，不影響插件設定。

* A 播放原始 MP3，使用瀏覽器的保調變速；B 以較強的頻譜分音再合成；C 保留更多頻譜紋理與瞬態相位。B、C 是從原音分析而來的單聲道重建，並非 MIDI 或獨立樂器分軌。
* 關閉「動態變速」及「跟隨活力值」可用原速對照。開啟「自動起伏」後，模擬的 TPS、工具與子代理數量會連續變化；手動拖動模擬值會取消自動。等待曲忽略 TPS，朝 0.96× 過渡。節拍標示是估計，可能有倍頻或半頻誤差。
* 參數容量是當前曲目的頻譜模型記憶體，不代表輸出檔案大小。瀏覽器限制本機 AudioWorklet 時，使用 ScriptProcessor 相容模式；此時 DSP 百分比是處理區塊的平均耗時佔其播放長度的比例，不是系統 CPU 使用率。輸出頻譜顯示主音量之後的訊號。

可選測試（需 Python Playwright 及 Edge）：

```sh
python lab/check.py ../HarnessFX-Audio-Lab/index.html
```

測試使用全新的無頭、靜音、離線瀏覽器，檢查三首曲目的九種組合、音訊訊號、分層、TPS、暫停、跳轉、循環與頁面寬度。數位訊號測試不能代替人耳對音色與接縫的評價。
