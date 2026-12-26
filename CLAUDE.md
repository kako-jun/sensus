# sensus - Sensory Perception Simulation

五感（主に視覚・聴覚）の特性シミュレーションを行う Rust crate。色覚特性、ぼやけ、視野欠損、聴覚異常などのフィルタを画像/音声に適用する。`image::DynamicImage` を入出力とする。universal-experience（Flutter）から内部ライブラリとして利用される。

## ビルド・テスト

```bash
cargo build
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo run -p sensus -- --help
```

## ドキュメント

| ファイル | 内容 | 言語 |
|---|---|---|
| `README.md` | エンドユーザー向けの使い方 | 英語（マスター） |
| `docs/overview.md` | 設計思想・I/O 規約・モジュール責務 | 英語 |
| `docs/roadmap.md` | フェーズ別進捗（内部運用メモ） | 日本語 |
| `CLAUDE.md` | AI 向け内部ドキュメント | 日本語 |
| `CHANGELOG.md` | リリースノート（Keep a Changelog 形式） | 英語 |

### 言語ルール

- README は英語マスターのみ
- `docs/overview.md` は英語
- `docs/roadmap.md` と `CLAUDE.md` は日本語（内部用）

## ソース構成

`v0.0.1` から Cargo workspace 構成。GUI / native アプリ（universal-experience）が純粋ロジックコアだけを依存できるよう、I/O は CLI 側に隔離する。WASM は対象外。

```
sensus/
├── Cargo.toml              # [workspace] members = ["crates/core", "crates/cli"]
└── crates/
    ├── core/               # sensus-core: 純粋ロジックコア（I/O 一切なし）
    │   ├── Cargo.toml      #   crate-type = ["rlib"]
    │   └── src/
    │       ├── lib.rs
    │       ├── vision.rs   # 色覚 / 屈折 / 視野 / 光・透明度
    │       ├── hearing.rs  # 聴力 / 音質 / 平衡
    │       └── pipeline.rs # フィルタ組み合わせ
    └── cli/                # sensus: CLI バイナリ（image::open / file write）
        ├── Cargo.toml      #   [[bin]] name = "sensus", path = "src/main.rs"
        └── src/
            └── main.rs     # clap derive で引数パース
```

`std::fs` / file I/O / `image::open` / `image::save` を使うのは `crates/cli/` だけ。`crates/core/` は I/O を持たない純粋関数の集合。

## 主要な設計判断

> formal な ADR（問題 / 選択肢 / 選定理由 / トレードオフ）は `docs/adr/` を正本とする。以下は散在サマリ。行列の出自は `docs/adr/matrix-provenance.md`。

- **WASM ターゲットは持たない** — sensus の主クライアントは universal-experience（Flutter の native）。Web GUI はやらない方針なので、wasm32 用の getrandom 等の追加依存は避ける
- **入出力は `image::DynamicImage` で統一** — orber と同じ規約。動画はフレーム単位で同関数を呼ぶ
- **CLI の終了コードは成功 0 / 失敗 1 の 2 値**（#111 で旧 scaffold の未実装 `exit(2)` 経路を削除済み。全 `Filter` バリアントは実装済みで `apply()` の match は網羅的）
- **色覚特性（protanopia/deuteranopia/tritanopia）は linear sRGB + Machado 2009 per-severity 11段テーブル**（#165, ADR-0008）— gamma 適用済み sRGB に直接行列を掛けない。strength を 0.1 刻みのテーブルへ `index=strength*10` で解決し、グリッド上は該当行列をそのまま・非グリッド点は隣接 2 エントリを行列要素空間で lerp してから直接適用する（severity=1.0 行列 + blend という旧方式 ADR-0002 は誤差 max~111/255 で廃止）。`achromatopsia` だけは対象外で LMS 経路を捨てて BT.709 photopic luminance（NTSC 用 BT.601 ではない）へ linear blend でグレースケール化する（ADR-0002 のまま）
- **焦点・屈折 (Phase 2 / #4) は disk blur (pillbox) を linear sRGB で適用** — Gaussian は採用しない（defocus の点像は瞳孔 = 円の投影 = circle of confusion であり Gaussian ではない）。strength → 画素半径の換算前提は「Smith-Helmholtz `θ_diameter ≈ pupil(m) × |D|`、radius = θ/2」「視距離 50 cm / 画像 FOV 30° ≈ 0.5236 rad」「`min(W,H)` 比率で myopia 2.3% / hyperopia 1.5% / presbyopia 1.1% / astigmatism 1.1% (ボケ軸のみ)」。境界は edge replication、内側は per-row span + horizontal prefix sum で `O(W·H·kernel_height)` に抑える。astigmatism は **1D directional blur (純粋 cylinder lens の line spread function)** で実装 — `axis_deg` は **シャープ方向 (cylinder lens 軸)** を指す医学的慣習で、ボケ方向は `axis_deg + 90°`。短軸は `DIRECTIONAL_SHORT_AXIS_RADIUS_PX = 0.5 px` で sub-pixel に縮退し、1 行の directional box filter として動作。ぼけ適用の閾値 `MIN_BLUR_RADIUS_PX` はカーネルが実効になる 1.0 px（#178）。軸は `Filter::Astigmatism { axis_deg }` の payload で渡し（v0.5.0 で全パラメータを enum に一元化）、`apply()` / pipeline / CLI `--axis` のどれもこの軸を尊重する。CLI のデフォルトは 90°。臨床合併乱視は #10 pipeline で myopia + astigmatism を合成する想定
- **フィルタは純粋関数** — 内部 RNG 状態を持たない。乱数が必要な場合は `seed` パラメータを明示的に受け取る（飛蚊症など）
- **`strength` は 0.0..=1.0 に正規化** — 0.0 = 元画像、1.0 = フル効果
- **clap derive を採用** — 引数定義はコード生成で簡潔に。`Filter` enum を `ValueEnum` で公開する
- **医学的注記をドキュメントに付ける** — 各フィルタに「こうなったらすぐ病院へ」を併記。エンタメ + 早期発見の二重価値。緊急度は `Urgency` enum の 3 段（None / EarlyConsultation ⚠️ / Emergency 🚨）に統一し、`docs/overview.md`「Medical notes」表を正本とする（例: 半盲突発・突然の複視 = Emergency、緑内障 / 黄斑変性 = EarlyConsultation）
- **フィルタ固有パラメータは `Filter` enum payload に一元化**（v0.5.0）— `FilterStep` は `{filter, strength}` のみ。`apply()` と `pipeline` は同じ enum payload を読むので単体適用と pipeline 適用は常に一致する。CLI は `Filter::to_core(&Cli)` でフラグから payload を構築する
- **視野欠損 4 種は `FieldLossMode`（Darken 既定 / Blur）を payload で選択可能**（#171）— 暗点は臨床的に「黒」ではなく「ぼけ・欠落」として知覚されることが多いという医学的知見から、既存の暗転係数 m を disk blur 半径スケールとして再解釈する Blur モードを追加。既定 Darken は golden 不変。GLSL は現状 Darken のみ対応（Blur は CPU 先行、フォローアップ課題）
- **味覚 / 嗅覚 / 触覚はスコープ外** — 汎用デジタル出力経路がないため。sensus は視覚 + 聴覚に絞る
- **release は GitHub Release のみ自動化** — crates.io publish はタグ駆動にせず `/publish` スキルから手動で発火する

## 技術ルール

- コミットメッセージは Conventional Commits、日本語
- Issue 番号を含める（例: `feat: kako-jun/sensus#1 Cargo workspace を scaffold`）
- コミットメッセージに Co-Authored-By を付けない
- `--no-verify` は使わない
- main への直接コミット禁止（feature ブランチ → PR）

## 関連プロジェクト

- [universal-experience](https://github.com/kako-jun/universal-experience) — sensus を内蔵する Flutter アプリ
- [orber](https://github.com/kako-jun/orber) — 同じ workspace 構成・同じ `image::DynamicImage` 規約のテンプレート元
