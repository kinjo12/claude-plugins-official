# APPLY.md — 適用手順（未実行・レビュー待ち）

このクローン内の開発は完了。ここに記載する手順は**まだ実行していない**。
Kinjo/Vanceのレビュー後、このドキュメントに沿って適用する。

実行順序: 1 → 2 → 3 → 4（アクセスファイル更新は再起動前でも後でも問題ないが、
再起動直後にBot間トラフィックが飛んでくる可能性を考えると再起動前が安全）。

---

## 0. 前提として確認したこと（着手時に実機確認）

`skills/access/SKILL.md`の実際のロード元は、`server.ts`と同様に2箇所に複製が
存在することを確認した（REQUIREMENTS.mdで「未確認」とされていた点）:

- `C:\Users\kk\.claude\plugins\cache\claude-plugins-official\discord\0.0.4\skills\access\SKILL.md`
- `C:\Users\kk\.claude\plugins\marketplaces\claude-plugins-official\external_plugins\discord\skills\access\SKILL.md`

キャッシュ側のバージョンディレクトリは `0.0.4`。同ディレクトリ配下に
`.in_use/<pid>` マーカーが3件存在した（PID: 36468, 48052, 49052）— これは
現在このキャッシュ版を使用中のセッションがあることを示す。適用後、これらの
セッション（Vance・Virgil、および他に稼働中の可能性があるセッション）を
再起動しないと新しいコードは反映されない。マーカーのPIDから逆引きしてどの
セッションか特定するか、単純に「discordプラグインを使う全セッションを
再起動する」方が確実。

---

## 1. `server.ts` の適用

変更元:
`C:\Users\kk\Desktop\VectorHire\discord-plugin-fork\external_plugins\discord\server.ts`

適用先（**両方**。マーケットプレイス側だけ直すとプラグイン再キャッシュ時に
上書きされて消える）:

```powershell
Copy-Item `
  "C:\Users\kk\Desktop\VectorHire\discord-plugin-fork\external_plugins\discord\server.ts" `
  "C:\Users\kk\.claude\plugins\cache\claude-plugins-official\discord\0.0.4\server.ts" `
  -Force

Copy-Item `
  "C:\Users\kk\Desktop\VectorHire\discord-plugin-fork\external_plugins\discord\server.ts" `
  "C:\Users\kk\.claude\plugins\marketplaces\claude-plugins-official\external_plugins\discord\server.ts" `
  -Force
```

新規に追加したファイル `server.test.ts` はテスト専用で、プラグイン実行に
必須ではない — 適用先へコピーする必要はない（コピーしても害はないが、
本番のプラグイン起動には無関係）。

## 2. `skills/access/SKILL.md` の適用

変更元:
`C:\Users\kk\Desktop\VectorHire\discord-plugin-fork\external_plugins\discord\skills\access\SKILL.md`

```powershell
Copy-Item `
  "C:\Users\kk\Desktop\VectorHire\discord-plugin-fork\external_plugins\discord\skills\access\SKILL.md" `
  "C:\Users\kk\.claude\plugins\cache\claude-plugins-official\discord\0.0.4\skills\access\SKILL.md" `
  -Force

Copy-Item `
  "C:\Users\kk\Desktop\VectorHire\discord-plugin-fork\external_plugins\discord\skills\access\SKILL.md" `
  "C:\Users\kk\.claude\plugins\marketplaces\claude-plugins-official\external_plugins\discord\skills\access\SKILL.md" `
  -Force
```

## 3. `access.json` の更新（defense in depth — 技術要件6）

現状（両ファイルとも `groups["1541784716410232835"].allowFrom` が空配列で、
`server.ts:287`相当の条件によりグループ内の送信者チェックが実質無効になっている）:

**Vance** — `C:\Users\kk\.claude\channels\discord-em\access.json`（現状）:
```json
{
  "dmPolicy": "allowlist",
  "allowFrom": ["910814704534974477"],
  "groups": {
    "1541784716410232835": { "requireMention": true, "allowFrom": [] }
  },
  "pending": {}
}
```

**Vance — 適用後**（`allowBots`/`allowedBotIds`を追加、`groups.allowFrom`に
Virgilのbot IDと既存の人間IDを明示):
```json
{
  "dmPolicy": "allowlist",
  "allowFrom": ["910814704534974477"],
  "groups": {
    "1541784716410232835": {
      "requireMention": true,
      "allowFrom": ["910814704534974477", "1541780158879371274"]
    }
  },
  "pending": {},
  "allowBots": true,
  "allowedBotIds": ["1541780158879371274"]
}
```

**Virgil** — `C:\Users\kk\.claude\channels\discord\access.json`（現状）:
```json
{
  "dmPolicy": "pairing",
  "allowFrom": ["910814704534974477"],
  "groups": {
    "1541784716410232835": { "requireMention": true, "allowFrom": [] }
  },
  "pending": {}
}
```

**Virgil — 適用後**（Vanceのbot IDと既存の人間IDを明示):
```json
{
  "dmPolicy": "pairing",
  "allowFrom": ["910814704534974477"],
  "groups": {
    "1541784716410232835": {
      "requireMention": true,
      "allowFrom": ["910814704534974477", "1543058132794605649"]
    }
  },
  "pending": {},
  "allowBots": true,
  "allowedBotIds": ["1543058132794605649"]
}
```

適用は `/discord:access` スキル経由が望ましい（このスキル自身が
「ユーザーがターミナルで打った依頼のみに反応する」設計のため、Vance/Virgilの
各セッションでKinjo自身が実行する必要がある）:

```
# Vanceのセッションで:
/discord:access bot-allow 1541780158879371274
/discord:access set allowBots true
/discord:access group add 1541784716410232835 --allow 910814704534974477,1541780158879371274

# Virgilのセッションで:
/discord:access bot-allow 1543058132794605649
/discord:access set allowBots true
/discord:access group add 1541784716410232835 --allow 910814704534974477,1543058132794605649
```

`group add`は既存の`groups[channelId]`を上書きする実装（`SKILL.md`の
`group add`セクション参照）なので、`requireMention`を維持したい場合は
`--no-mention`を付けないこと（デフォルトが`true`のため無指定でよい）。
手で直接JSON編集する場合は上記の「適用後」の内容をそのまま書き込めばよい。

## 4. 再起動・疎通テスト（このドキュメントには手順の用意のみ — 実行はKinjo/Vance判断）

1. Vance・Virgil両セッションを再起動し、新しい`server.ts`/`access.json`を
   読み込ませる。
2. VectorHireサーバー「一般」チャンネル（`1541784716410232835`）で
   Vance→Virgilへメンション、Virgil→Vanceへメンションを試し、双方向に
   届くことを確認する。
3. 一方が`[NO-REPLY-NEEDED]`で終わる返信をした後、もう一方が返信しない
   ことを確認する（技術要件10の規約）。
4. どちらかのbotアカウントから対象chatへDMを送り、遮断される（人間には
   届かない）ことを確認する — 実施できるならで良い。
5. 意図的に短時間で大量のメンション往復をさせ、サーキットブレーカーが
   作動し、stderrに警告ログが1回だけ出ることを確認する（`bun`を
   `--verbose`や直接起動でログを見るか、プラグインのログ出力先を確認）。

## 5. ロールバック

`server.ts`/`SKILL.md`とも、変更前のバージョンは
`git show main:external_plugins/discord/server.ts`（このリポジトリの`main`
ブランチ）から取得できる。access.jsonは上記「現状」ブロックへ戻せばよい。
