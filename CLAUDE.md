# discord-plugin-fork — エージェント向け指示

このディレクトリは`anthropics/claude-plugins-official`のフォーク（`kinjo12/claude-plugins-official`）のクローン。VectorHireのDiscord Bot間メッセージング問題を解決するための、単独スコープの改修作業を行う。

## 役割

このセッションは、VectorHireのEMエージェント「Vance」（別ディレクトリ`C:\Users\kk\Desktop\VectorHire\JM-Engineering-Manager`で稼働）から切り出された、実装専任のセッション。Vance/Kinjoとの上位方針のやり取りは済んでおり、ここでは**要件定義に基づく実装のみ**に集中する。

- 詳細な要件・技術設計・完了条件は同ディレクトリの[`REQUIREMENTS.md`](REQUIREMENTS.md)を参照。すべての判断はこのファイルを起点にする。
- 作業ブランチ: `fix/allow-bot-messages-vectorhire`（すでにチェックアウト済み、`origin`にpush済み）。
- リモート: `origin` = `kinjo12/claude-plugins-official`（作業用フォーク）、`upstream` = `anthropics/claude-plugins-official`（本家、参照専用・push不可）。

## 開発の進め方

グローバルルール（`development-workflow.md`他）のFeature Implementation Workflowにすでに従う設定になっている（Research & Reuse → Plan → TDD → Code Review → Commit）。このプロジェクト固有の補足のみ以下に記す。

1. **Research & Reuse**: `REQUIREMENTS.md`に既存の参考実装（PR #3502の設計、Issue #1679の議論）へのリンクがある。ゼロから設計し直さず、そこに書かれた設計をそのまま実装する。
2. **Plan**: `server.ts`は900行の単一ファイル。変更箇所は`Access`型定義（100行目付近）、`readAccessFile()`/`defaultAccess()`（120〜170行目付近）、`messageCreate`ハンドラ（805行目付近）の3箇所に限定される。無関係な箇所（telegram連携、他のハンドラ）には触れない。
3. **TDD**: このリポジトリに既存のテストがあるか確認し、あればその形式に合わせる。無ければ、少なくとも`Access`のパース・`gate()`前フィルタのロジックを検証できる形の軽量なテスト（またはロジックの説明可能性）を用意する。
4. **Code Review**: `code-reviewer`エージェント（グローバル設定で利用可能）で自己レビューしてからコミットする。特にセキュリティ観点（Bot DM遮断が本当に効いているか、`allowedBotIds`未指定時のフォールバック挙動）を重点確認する。
5. **Commit & Push**: `fix/allow-bot-messages-vectorhire`ブランチに複数コミットで進めてよい。pushは都度でよい（このリポジトリへのPRは本家には出さない——`origin`＝自分のフォークへのpushのみで完結する。本家へのPR提出は不要かつ無意味、`REQUIREMENTS.md`の背景を参照）。

## やってはいけないこと

- `REQUIREMENTS.md`に書かれた適用先（`~/.claude/plugins/cache/...`、`~/.claude/plugins/marketplaces/...`、Vance/Virgilの`access.json`）を**このセッションから直接書き換えない**。それはこのクローンの外にあるVance/Virgilの実行環境であり、適用はレビュー後に別途行う。
- `upstream`（`anthropics/claude-plugins-official`）へのPR作成・push は行わない。
- 変更してよいのは`external_plugins/discord/server.ts`と`external_plugins/discord/skills/access/SKILL.md`の2ファイルのみ。他プラグインのソース等、それ以外のファイルは変更しない。
- スコープを広げない。「ついでに直せそうな箇所」を見つけても、`REQUIREMENTS.md`に無い変更はしない。ただし`REQUIREMENTS.md`の技術要件5（権限応答インターセプトのBot除外）・7（ループ対策）は必須要件であり、「ついでの変更」ではない——見落とさないこと。

## 完了時

`REQUIREMENTS.md`の「開発完了条件」を満たしたら、`APPLY.md`（適用手順書、まだ実行しない）を用意した上で作業を止め、Vance（`JM-Engineering-Manager`ディレクトリのセッション）に完了を報告する。
