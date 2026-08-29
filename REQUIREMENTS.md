# discord-plugin-fork — 要件定義

## これは何か

Anthropic公式Discordプラグイン（`anthropics/claude-plugins-official`、`external_plugins/discord/server.ts`）のフォーク。VectorHireのEMエージェント「Vance」とjob-matching開発エージェント「Virgil」が、Discordの共有チャンネル上でBot同士のメンション・返信をリアルタイムでやり取りできるようにする改修を行う。

このリポジトリは `kinjo12/claude-plugins-official`（本家からのフォーク）のクローンで、作業ブランチは `fix/allow-bot-messages-vectorhire`（origin=`kinjo12/claude-plugins-official`に作成済み・push済み）。

## 背景

- VanceからVirgilへのDiscordメンションが、Virgil側に一切届かない問題が発生している（逆方向・人間経由は正常）。
- 原因は`server.ts`の`messageCreate`ハンドラにある、送信者を問わずBotメッセージを一律破棄するフィルタ:
  ```ts
  client.on('messageCreate', msg => {
    if (msg.author.bot) return   // gate()（allowFrom/メンション判定）に到達する前に破棄
    handleInbound(msg).catch(...)
  })
  ```
- 本家リポジトリでは既知の問題（Issue [#1153](https://github.com/anthropics/claude-plugins-official/issues/1153), [#1559](https://github.com/anthropics/claude-plugins-official/issues/1559), [#1679](https://github.com/anthropics/claude-plugins-official/issues/1679)）。同等の設計を持つPR（[#3502](https://github.com/anthropics/claude-plugins-official/pull/3502)、`allowBots`+`allowedBotIds`+Bot DM遮断+自己エコーガード）も提出されているが、**本リポジトリは「Anthropicチームメンバー以外のコントリビューションを受け付けない」方針のため、技術的な当否に関わらず自動クローズされている**（policy-onlyのクローズであり、設計自体は妥当と判断されている）。
- つまりこの改修は将来的に本家へ取り込まれる見込みがなく、**永続的に自前でメンテするフォーク**になることを前提とする（VectorHire側の意思決定は完了済み）。

## スコープ

- 変更対象は `external_plugins/discord/server.ts` の1ファイルのみ。他プラグイン（telegram等）・他ディレクトリには一切手を入れない。
- 目的はVectorHireのVance/Virgilという**2つのBotアイデンティティ間**の通信を成立させることに限定する。不特定多数のBotを無条件に許可する設計にはしない。

## 技術要件

`Access`型に以下を追加する（PR #3502 / Issue #1679 の設計を踏襲。chenjr0719氏の実例（`chenjr0719/claude-plugins-official` branch `fix/allow-bot-messages`）は「自己エコー以外の全Bot許可」という簡易版で、Bot DMも通してしまう欠陥があるため**採用しない**——それがPR #3502で明示的にペアリングループ攻撃対策としてBot DMを一律遮断している理由）:

```ts
type Access = {
  // ...既存フィールド...
  allowBots?: boolean       // デフォルトfalse。opt-in。
  allowedBotIds?: string[]  // allowBots=true時、許可するBotのユーザーIDを限定。未指定/空なら全Bot許可（非推奨）。
}
```

`messageCreate`ハンドラの改修方針:

1. **自己エコーガードを明示的に追加**する（現状は`if (msg.author.bot) return`が偶然この役割も兼ねているため、フィルタを緩めるなら明示的な代替が必須）: `if (client.user && msg.author.id === client.user.id) return`
2. Bot発信のメッセージは、**`access.allowBots`がtrueの場合のみ**先に進める。
3. **Bot DMは`allowBots`の値に関わらず常に遮断する**（`msg.channel.type === ChannelType.DM`）。理由: DM経路の`gate()`はpairingコード発行を伴い、Botが無制限にpairingコードを消費・生成できてしまうとDoS/ペアリングループの温床になる（`pending`は最大3件までしかキャップされていない）。
4. `allowedBotIds`が指定されている場合、そこに含まれないBotのメッセージは（DM以外でも）破棄する。
5. ここを通過したメッセージは、**既存の`gate()`（`groupAllowFrom`・`requireMention`）にそのまま流す**（第二の防御層として維持。新設のBot向け特別扱いはしない）。
6. `readAccessFile()`/`defaultAccess()`にも新フィールドのパース・デフォルト値を追加する。
7. `/discord:access`スキル（`skills/access/SKILL.md`）に`bot-allow <senderId>` / `bot-remove <senderId>`サブコマンドを追加し、`allowedBotIds`を編集できるようにする。`allowBots`の有効化は`set allowBots true`のような既存の`set`コマンド経由でよい。

## 実データ（適用時に使用する値）

- Vance（EMエージェント、`discord-em`アイデンティティ）Bot User ID: `1543058132794605649`
- Virgil（job-matching開発エージェント、`discord`アイデンティティ）Bot User ID: `1541780158879371274`
- 共有チャンネル（VectorHireサーバー「一般」）: `1541784716410232835`

## 【重要】このリポジトリの中で完結しない — 適用先について

**このクローンはあくまで開発・レビュー用であり、実際にVance/Virgilが使うのは以下の2箇所に配置された別ファイルである:**

- `C:\Users\kk\.claude\plugins\cache\claude-plugins-official\discord\<version>\server.ts`（実行時にロードされるキャッシュ）
- `C:\Users\kk\.claude\plugins\marketplaces\claude-plugins-official\external_plugins\discord\server.ts`（マーケットプレイスのソース。**ここだけ直さないと、プラグインの再キャッシュ時に上書きされて変更が消える**）

さらに、Vance/Virgilそれぞれの`access.json`にも設定追加が必要:

- Vance: `C:\Users\kk\.claude\channels\discord-em\access.json` → `allowedBotIds: ["1541780158879371274"]`
- Virgil: `C:\Users\kk\.claude\channels\discord\access.json` → `allowedBotIds: ["1543058132794605649"]`

**このクローン内でのビルド・型チェックが通ることは「完了」ではない。** 上記2ファイルへの適用と、両者の`access.json`更新まで含めて初めて機能する。

## 開発完了条件（Definition of Done）

以下を満たしたら、**このクローン内での作業としては完了**とする（実際の適用・再起動・Virgilとの疎通テストは別項、後述）:

1. `external_plugins/discord/server.ts`に上記技術要件の変更が反映されている
2. `skills/access/SKILL.md`に`bot-allow`/`bot-remove`サブコマンドが追加されている
3. TDD原則（グローバルルール`development-workflow.md`参照。このリポジトリに既存のテストがあれば、新規動作についても同水準のテストを追加する）に沿って検証されている。少なくとも以下がロジックとして説明可能であること:
   - 自己エコーが確実にブロックされる
   - `allowBots=false`（デフォルト）時は既存動作から一切変化がない
   - `allowBots=true`でもBot DMは遮断される
   - `allowedBotIds`指定時、リストにないBotは許可されない
4. 変更差分がブランチ`fix/allow-bot-messages-vectorhire`にコミットされ、`origin`（`kinjo12/claude-plugins-official`）にpush済み
5. 上記「適用先について」の2ファイル・2 access.jsonへの**具体的な適用手順（コピーコマンド、JSON差分）**をこのディレクトリに`APPLY.md`としてまとめてある（実行はしない。手順の用意まで）

## 適用・疎通テスト（担当エージェントの完了条件には含めない — Kinjo/Vanceがレビューの上で実施）

- 上記2ファイルへのパッチ適用
- 両`access.json`への設定追加
- Vance・Virgil両セッションの再起動
- VectorHireサーバー「一般」チャンネルでのBot間メンション往復テスト、Bot DM遮断の確認、自己エコーが起きないことの確認
