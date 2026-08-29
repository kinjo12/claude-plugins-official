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

- 変更対象は `external_plugins/discord/server.ts` と `external_plugins/discord/skills/access/SKILL.md` の2ファイル。他プラグイン（telegram等）・他ディレクトリには一切手を入れない。
- 目的はVectorHireのVance/Virgilという**2つのBotアイデンティティ間**の通信を成立させることに限定する。不特定多数のBotを無条件に許可する設計にはしない。

## 技術要件

> **2026-08-30改訂**: `architect`・`security-reviewer`エージェントによる査読を実施し、初版の設計に重大な見落とし（Botによる権限応答の自動承認悪用）とfail-open設計（`allowedBotIds`未指定時の全Bot許可）を検出。以下は査読を反映した版。

`Access`型に以下を追加する（PR #3502 / Issue #1679 の設計を踏襲。chenjr0719氏の実例（`chenjr0719/claude-plugins-official` branch `fix/allow-bot-messages`）は「自己エコー以外の全Bot許可」という簡易版で、Bot DMも通してしまう欠陥があるため**採用しない**——それがPR #3502で明示的にペアリングループ攻撃対策としてBot DMを一律遮断している理由）:

```ts
type Access = {
  // ...既存フィールド...
  allowBots?: boolean       // デフォルトfalse。opt-in。
  allowedBotIds?: string[]  // allowBots=true時に許可するBotのユーザーIDのみを通す。未指定/空配列は「全Bot拒否」（fail-secure）。「全Bot許可」にしてはならない。
}
```

`messageCreate`ハンドラの改修方針:

1. **自己エコーガードを明示的に追加**する（現状は`if (msg.author.bot) return`が偶然この役割も兼ねているため、フィルタを緩めるなら明示的な代替が必須）: `if (client.user && msg.author.id === client.user.id) return`
2. Bot発信のメッセージは、**`access.allowBots`がtrueの場合のみ**先に進める。
3. **Bot DMは`allowBots`の値に関わらず常に遮断する**（`msg.channel.type === ChannelType.DM`）。理由: DM経路の`gate()`はpairingコード発行を伴い、Botが無制限にpairingコードを消費・生成できてしまうとDoS/ペアリングループの温床になる（`pending`は最大3件までしかキャップされていない）。
4. **`allowedBotIds`に含まれないBotのメッセージは常に破棄する。未指定・空配列も「拒否」として扱う（fail-secure。fail-openにしない）。** webhook経由の投稿も`author.bot === true`になるため、このチェックで自動的に対象外になることを確認する。
5. **[CRITICAL] `handleInbound`内の権限応答インターセプト（`PERMISSION_REPLY_RE`、`server.ts:833-848`付近）は、送信者がBotの場合は絶対に発火させない。** 現状のコメントに「sender is already gate()-approved at this point... so we trust the reply」とある通り、gate()通過＝信頼という前提で`notifications/claude/channel/permission`を無条件発火しており、Botを通す設計に変えると**ピアBotがツール実行の許可/拒否を自動承認できてしまう**。`msg.author.bot`が真の場合はこの分岐そのものをスキップし、通常のチャットメッセージとして扱う（＝人間からの応答のみを許可応答として信頼する）。
6. ここを通過したメッセージは、既存の`gate()`（`groupAllowFrom`・`requireMention`）にそのまま流す。**ただし現状、対象チャンネル`1541784716410232835`の`groupAllowFrom`はVance・Virgil双方の`access.json`で空配列であり、`server.ts:287`（`groupAllowFrom.length > 0 &&...`）の条件により送信者チェックは実質無効。gate()を強固な第二防御層として扱わないこと。** 実装時は、Vance/Virgilの`access.json`の`groups["1541784716410232835"].allowFrom`に双方のBot ID（および既存の人間のID）を明示的に設定する変更もAPPLY.mdの手順に含める（defense in depth）。
7. **[HIGH] Bot間メンション往復の無限ループ対策を実装する。** `isMentioned()`（`server.ts:296-309`付近）は「自分の投稿への返信」もメンション扱いにするため、Vance↔Virgilが互いに返信し合うと双方で永久に`requireMention`を満たしてしまう。対策として、**チャンネルごとにBot発信メッセージの受理件数をスライディングウィンドウでカウントし、一定件数（例: 60秒間に10件）を超えたら以降のBot発信メッセージを一時的にドロップしてstderrに1回だけ警告ログを出す**、簡易サーキットブレーカーを`messageCreate`ハンドラに追加する。人間からのメッセージはこのカウントの対象外。
8. `readAccessFile()`/`defaultAccess()`にも新フィールド（`allowBots`, `allowedBotIds`）のパース・デフォルト値を追加する。**これを怠ると、次回`saveAccess()`実行時に新フィールドが黙って消える**（`readAccessFile`は既存フィールドを明示列挙してパースしているため）。見落としやすいので必ずチェックリストに入れる。
9. `/discord:access`スキル（`external_plugins/discord/skills/access/SKILL.md`）に`bot-allow <senderId>` / `bot-remove <senderId>`サブコマンドを追加し、`allowedBotIds`を編集できるようにする。**`allowBots`の有効化は既存の`set`コマンド経由にする場合、`SKILL.md`内の許可キー一覧（現状`ackReaction`/`replyToMode`/`textChunkLimit`/`chunkMode`/`mentionPatterns`に限定、`SKILL.md:109-117`付近）に`allowBots`を追加しないと動作しない。** これもDoDの必須項目とする。
10. **Bot間の会話ループ防止規約を、`server.ts:455-465`付近のMCP `instructions`配列（`plugin:discord:discord`として全セッションに自動注入される、実質的な「使い方ドキュメント」）に追記する。** SKILL.mdや個々のエージェントの人格文書（`docs/agents/vance.md`等）ではなく、ここに書く理由: このMCPサーバーに接続する**すべてのBotアイデンティティ（Vance・Virgilに限らず将来追加されるものも含む）が、セッション開始時に自動的に読む**唯一の場所だから。片方のエージェントの文書にだけ書いても双方向の規約として機能しない。
    追加する内容（既存の英語の箇条書きに合わせて英語で追記。文面はこの通りでなくてよいが、以下の要件を満たすこと）:
    - Bot同士のやり取りで、**妥当な返信を受け取った、またはこれ以上有益な返信が来る見込みがないと判断した場合、返信の末尾に固定のセンチネル文字列（例: `[NO-REPLY-NEEDED]`）を付ける**こと
    - **受信したBot発信メッセージがこのセンチネルで終わっていた場合、内容に関わらず返信しない**こと。ただし「返信しない」は「対応しない」とは別軸——内容が人間へのエスカレーションを要する場合、返信を控えつつKinjoへの報告等は通常通り行うこと（instructionsにこの一文も明記する）
    - センチネルの判定条件を明確にする: **メッセージ本文を前後の空白を除いてtrimした上で、末尾が`[NO-REPLY-NEEDED]`（大文字小文字を区別する完全一致）で終わっているか**で判定する。部分一致・大小無視は誤爆・回避の余地があるため避ける
    - この規約は`allowBots`が有効なときのみ意味を持つが、instructions自体は`allowBots`の値に関わらず常に表示されてよい（読んでも実害はない）
    - 技術要件7（サーキットブレーカー）はこの規約が守られなかった場合の保険であり、この規約があるからといってサーキットブレーカーの実装を省略してはならない

    **[CRITICAL] この規約が機能するための前提条件（2026-08-30、architect査読で発覚）:**
    - 現状`replyToMode`の既定は`'first'`で、`reply_to`（メンション相当の判定材料）は`chunk()`による分割後の**先頭チャンクにしか付かない**。センチネルは文末に付けるため末尾チャンクに入るが、そのチャンクには`isMentioned()`が真になる要素（メンション文字列・`reply_to`）が無く、受信側の`gate()`（`requireMention`）で**センチネル付きの末尾チャンクだけが逆にドロップされ、規約が常に無効化される**。
    - **対策は、ルールベース（コードで機械的に強制）と自然言語ベース（instructionsでの明示的な依頼）の二重にする（2026-08-30、Kinjoの指示）:**
      - **ルールベース**: 新定数`MAX_BOT_REPLY_LENGTH = 1500`（`MAX_CHUNK_LIMIT`=2000より十分小さく、メンション文字列・改行・センチネル分の余白を確保）を`server.ts`に追加する。`reply`ツールのハンドラで、送信先が**Bot宛の返信と判定できる場合**（`reply_to`で指定された参照先メッセージの送信者が`author.bot === true`である、または直近の受信メッセージがBot発信だった場合）に、組み立てたテキストが`MAX_BOT_REPLY_LENGTH`を超えていたら**`chunk()`で分割送信せず、MCPツールエラーとして送信を拒否し**、「Bot宛の返信は${MAX_BOT_REPLY_LENGTH}文字以内に収めてください（分割送信は不可）」という趣旨のエラーメッセージを呼び出し元のLLMに返す。人間宛の返信には影響しない（従来通り`chunk()`で分割してよい）。
      - **自然言語ベース**: MCP `instructions`配列（技術要件10）に、「Bot宛の返信は約1500文字以内に収めること。超える場合は要約すること。超過分は送信されず、システムからエラーが返る」という趣旨の一文を明記する。ルールベースの制限を事前に伝えることで、エラーによる再送の手間を減らす。
      - どちらか一方では不十分（自然言語のみ＝LLMが指示を無視・失念する可能性がある。ルールベースのみ＝エラーで気づくまで無駄なやり取りが発生する）ため、両方実装する。
    - **`handleInbound`が受信側のLLMに渡すメッセージメタ情報（`server.ts:875-887`付近、現状`user`/`user_id`/`ts`等）に、送信者がBotかどうかを示すフィールド（例: `is_bot`）を追加すること。** これが無いと、受信側のLLMは「相手がBotかどうか」をそもそも判定できず、規約の適用条件（「受信したBot発信メッセージが」）を満たせない。このフィールドは上記のルールベース判定（`reply_to`参照先の送信者がBotか）にも流用できる。

## 実データ（適用時に使用する値）

- Vance（EMエージェント、`discord-em`アイデンティティ）Bot User ID: `1543058132794605649`
- Virgil（job-matching開発エージェント、`discord`アイデンティティ）Bot User ID: `1541780158879371274`
- 共有チャンネル（VectorHireサーバー「一般」）: `1541784716410232835`

## 【重要】このリポジトリの中で完結しない — 適用先について

**このクローンはあくまで開発・レビュー用であり、実際にVance/Virgilが使うのは以下の2箇所に配置された別ファイルである:**

- `C:\Users\kk\.claude\plugins\cache\claude-plugins-official\discord\<version>\server.ts`（実行時にロードされるキャッシュ）
- `C:\Users\kk\.claude\plugins\marketplaces\claude-plugins-official\external_plugins\discord\server.ts`（マーケットプレイスのソース。**ここだけ直さないと、プラグインの再キャッシュ時に上書きされて変更が消える**）

さらに、Vance/Virgilそれぞれの`access.json`にも設定追加が必要:

- Vance: `C:\Users\kk\.claude\channels\discord-em\access.json` → `allowedBotIds: ["1541780158879371274"]`、`groups["1541784716410232835"].allowFrom`にVirgilのIDを追加（defense in depth、技術要件6参照）
- Virgil: `C:\Users\kk\.claude\channels\discord\access.json` → `allowedBotIds: ["1543058132794605649"]`、`groups["1541784716410232835"].allowFrom`にVanceのIDを追加

**`skills/access/SKILL.md`の実際のロード元パスは未確認。** `server.ts`と同様に`plugins/cache/...`と`plugins/marketplaces/...`の2箇所に複製が存在するかどうか、実装エージェントが着手時に実機で確認し、`APPLY.md`に反映すること（未確認のまま「server.tsの2箇所だけ直せばよい」と決め打ちしない）。

**このクローン内でのビルド・型チェックが通ることは「完了」ではない。** 上記の適用と、両者の`access.json`更新まで含めて初めて機能する。

## 開発完了条件（Definition of Done）

以下を満たしたら、**このクローン内での作業としては完了**とする（実際の適用・再起動・Virgilとの疎通テストは別項、後述）:

1. `external_plugins/discord/server.ts`に技術要件1〜8・10の変更が反映されている（特に5のPERMISSION_REPLY_RE除外、7のループ対策、8のフィールド消失対策、10の1メッセージ制約・`is_bot`メタ追加を見落とさないこと）
2. `external_plugins/discord/skills/access/SKILL.md`に`bot-allow`/`bot-remove`サブコマンドが追加され、かつ`set`コマンドの許可キー一覧に`allowBots`が追加されている（技術要件9）
3. 以下がテストコード、またはこのリポジトリに既存のテスト基盤が無い場合は最低限の再現手順つきの検証ログとして示されていること（「ロジックとして説明可能」だけでは不可。実際に実行して確認した証跡を残す）:
   - 自己エコーが確実にブロックされる
   - `allowBots=false`（デフォルト）時は既存動作から一切変化がない
   - `allowBots=true`でもBot DMは遮断される
   - `allowedBotIds`が未指定/空配列のとき、Botメッセージが一切通らない（fail-secureの確認）
   - `allowedBotIds`指定時、リストにないBotは許可されない
   - Botの`y xxxxx`/`n xxxxx`形式の投稿が権限応答として処理されない（技術要件5の確認）
   - 一定件数を超えたBot発信メッセージの連続受理がドロップされる（技術要件7の確認）
   - MCP `instructions`にBot間ループ防止規約（技術要件10）が追記されている
   - `MAX_BOT_REPLY_LENGTH`（1500文字）を超えるBot宛返信が、分割送信されず、明確なツールエラーとして拒否されることを確認する
   - 人間宛の返信は`MAX_BOT_REPLY_LENGTH`の影響を受けず、従来通り`textChunkLimit`で分割されることを確認する（回帰確認）
   - 受信側に渡るメッセージメタに`is_bot`相当のフィールドが含まれることを確認する
4. 変更差分がブランチ`fix/allow-bot-messages-vectorhire`にコミットされ、`origin`（`kinjo12/claude-plugins-official`）にpush済み
5. 上記「適用先について」の各ファイル・access.jsonへの**具体的な適用手順（コピーコマンド、JSON差分）**をこのディレクトリに`APPLY.md`としてまとめてある（実行はしない。手順の用意まで）

## 適用・疎通テスト（担当エージェントの完了条件には含めない — Kinjo/Vanceがレビューの上で実施）

- 上記2ファイルへのパッチ適用
- 両`access.json`への設定追加
- Vance・Virgil両セッションの再起動
- VectorHireサーバー「一般」チャンネルでのBot間メンション往復テスト、Bot DM遮断の確認、自己エコーが起きないことの確認
