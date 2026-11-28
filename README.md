# rc505mk2-editor

BOSS RC-505mkII の設定ファイル（ROLAND/DATA/MEMORY*.RC0）をブラウザで編集する。

## 使い方

```sh
python -m http.server 8002 --bind 127.0.0.1
```

1. Chrome で http://localhost:8002/ を開く
2. 本体を停止し、MENU → USB → STORAGE で PC につなぐ
3. 「フォルダーを開く」で本体の ROLAND（または DATA）フォルダーを選ぶ
4. 編集して「保存」。古い方のコピー（A/B）に、count を 1 増やして書き込む

確認用（読み取り専用）: `http://localhost:8002/?demo=/local/backup-20260128/DATA`

## ファイル形式（観察による。Roland の公式資料はない）

- メモリーごとに A/B の 2 コピー。末尾の `<count>`（16 進 4 桁）が大きい方を本体が使う
- 保存のたびに count+1 で古い方へ書く。A は常に奇数、B は常に偶数
- 値のタグは `<A>`, `<B>`… や `<#>`。XML パーサーでは読めないので src/rc0.js で読む
- MASTER A = テンポ ×10、B = 4/4 1 小節のサンプル数（44100×240×10/A）

## テスト

```sh
node test/rc0.test.mjs <DATA フォルダー>
```

## 出典

- エフェクトの種類番号・項目名・値の表: [rc505mk2-mcp](https://github.com/hysteve/rc505mk2-mcp)（MIT, Copyright (c) 2026 Steve Mason）。
  `python -I tools/gen_fxdefs.py <rc505mk2-mcp>` で src/fxdefs.js を生成（ソースを文字列として読むだけで、実行はしない）
- 項目名の並び: BOSS RC-505mkII Parameter Guide
