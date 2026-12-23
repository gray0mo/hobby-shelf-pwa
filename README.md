# My Hobby Shelf — Android向け「趣味棚」PWA

万年筆・万年筆インク・名探偵コナンの最新情報を、**毎朝自動でGemini APIから収集して棚に並べる** Androidスマートフォン向けPWAアプリです。

## 主な特徴
- **💧 インク帳（パターンB-2 色見本ギャラリー）**
  - 実物ボトル写真と色見本スウォッチ帯をセットで表示。写真がない場合もボトル形状イラスト（楕円瓶・角瓶・ミニ角瓶・丸瓶）＋色見本グラデーションで直感的に見られます。
  - 色系フィルタ（青・緑系 / ピンク・赤系 / 茶・黄系 / ✨ラメ入）＆お気に入り保存対応。
- **🖋️ 万年筆（パターンB-1 横長ペントレイ）**
  - 軸のフォルム（ストレート型・バランス葉巻型・スケルトン）が一目でわかる横長トレイ表示。
  - タップでペン先・吸入方式・Gemini要約が展開します。
- **🔎 名探偵コナン（パターンB-2 色帯ビジュアルカード）**
  - `🎬 映画` `☕ コラボ` `🛍️ グッズ` `🎪 イベント` を色帯とアイコンで明確に分類。
- **📷 実物写真の自動補完＆手動登録**
  - 自動取得時に公式ページの `og:image` を自動抽出。さらにスマホの写真フォルダからの登録・画像URL貼付・Google画像検索への1タップ移動にも対応。

---

## Androidスマホで毎朝自動更新して使う手順（無料・サーバー不要）

### 1. GitHubリポジトリにアップロード＆GitHub Pagesを有効化
1. このフォルダの内容をGitHubの新しいリポジトリへプッシュします。
2. リポジトリの **Settings → Pages** を開き、Source を `Deploy from a branch`、Branch を `main` / `/ (root)` にして保存します。
3. 数分後に `https://<ユーザー名>.github.io/<リポジトリ名>/` でアプリが開けます。

### 2. 毎朝8:00の自動更新をONにする
1. [Google AI Studio](https://aistudio.google.com/apikey) で Gemini API キーを取得します。
2. GitHubリポジトリの **Settings → Secrets and variables → Actions** を開き、`New repository secret` から以下を登録します。
   - Name: `GEMINI_API_KEY`
   - Secret: 取得したGemini APIキー
3. （任意）追加したい推しキーワードがある場合は同画面の **Variables** タブに `CUSTOM_TOPICS`（例：`セーラー限定、怪盗キッド`）を登録できます。
4. これで **毎朝 08:00（日本時間）** に自動で `data/shelf-data.json` が最新化されます。**Actions** タブから「Run workflow」を押せばいつでも手動テストできます。

### 3. Androidのホーム画面にアプリとして追加（PWAインストール）
1. AndroidのChromeで公開されたURLを開きます。
2. 右上のメニュー `⋮` → **「ホーム画面に追加」**（または **「アプリをインストール」**）をタップします。
3. ホーム画面に「趣味棚」アイコンが追加され、アドレスバーなしのネイティブアプリ感覚で毎朝開けます。

---

## ローカルPCでの動作確認・手動取得

```bash
# 1. 自動取得スクリプトの構文・データ検証（APIキー不要）
node scripts/fetch-daily.mjs --dry-run

# 2. Gemini APIを使って実際に最新情報を取得して棚を更新
# PowerShell:
$env:GEMINI_API_KEY="AIza..."
node scripts/fetch-daily.mjs

# 3. ローカルWebサーバーでプレビュー
npx serve .
```
