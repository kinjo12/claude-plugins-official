// Lightweight verification for the bot-to-bot messaging changes
// (REQUIREMENTS.md technical requirements 1-10). No existing test
// infrastructure in this repo — this is the "at least a lightweight test"
// bar from CLAUDE.md's dev workflow section.
//
// server.ts is a CLI entrypoint (reads a real token, connects to Discord on
// import). It only becomes safely importable here because server.ts gates
// its network/exit side effects on `import.meta.main`, which is false for a
// module reached via `import`. DISCORD_STATE_DIR/DISCORD_BOT_TOKEN must be
// set *before* that import for the same reason (module-level consts).

import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ChannelType } from 'discord.js'

const STATE_DIR = mkdtempSync(join(tmpdir(), 'discord-plugin-fork-test-'))
process.env.DISCORD_STATE_DIR = STATE_DIR
process.env.DISCORD_BOT_TOKEN = 'test-token-not-real'

const mod = await import('./server.ts')

// --- fakes -------------------------------------------------------------
// Duck-typed against exactly the Message fields the tested functions read.
// Cast to `any` at the call site rather than fighting discord.js's Message
// type, which isn't meant to be constructed by hand.

let idCounter = 0
function fakeGuildMessage(opts: {
  authorId: string
  bot?: boolean
  channelId: string
  content?: string
  mentionsMe?: boolean
  isThread?: boolean
  parentId?: string | null
}) {
  return {
    id: `msg-${idCounter++}`,
    author: { id: opts.authorId, bot: opts.bot ?? false, username: `user-${opts.authorId}` },
    channelId: opts.channelId,
    channel: {
      type: ChannelType.GuildText,
      isThread: () => opts.isThread ?? false,
      parentId: opts.parentId,
    },
    content: opts.content ?? '',
    mentions: { has: () => opts.mentionsMe ?? false },
    reference: undefined,
    createdAt: new Date('2026-08-30T00:00:00Z'),
    attachments: new Map(),
  }
}

function fakeDMMessage(opts: { authorId: string; bot?: boolean; content?: string }) {
  return {
    id: `msg-${idCounter++}`,
    author: { id: opts.authorId, bot: opts.bot ?? false, username: `user-${opts.authorId}` },
    channelId: `dm-${opts.authorId}`,
    channel: { type: ChannelType.DM, isThread: () => false },
    content: opts.content ?? '',
    mentions: { has: () => false },
    reference: undefined,
    createdAt: new Date('2026-08-30T00:00:00Z'),
    attachments: new Map(),
  }
}

// --- Access parsing / persistence (REQUIREMENTS.md #8) -----------------

describe('access.json allowBots/allowedBotIds round-trip', () => {
  test('saveAccess -> readAccessFile preserves the new fields (regression for the silent-drop bug)', () => {
    const access = { ...mod.defaultAccess(), allowBots: true, allowedBotIds: ['999'] }
    mod.saveAccess(access)
    const reloaded = mod.readAccessFile()
    expect(reloaded.allowBots).toBe(true)
    expect(reloaded.allowedBotIds).toEqual(['999'])
  })

  test('missing access.json still defaults to allowBots undefined (falsy)', () => {
    const d = mod.defaultAccess()
    expect(d.allowBots).toBeUndefined()
    expect(d.allowedBotIds).toBeUndefined()
  })
})

// --- gate() bot fail-secure logic (REQUIREMENTS.md #2, #3, #4, #6) -----

describe('gate() — bot messages', () => {
  const CHANNEL = 'guild-channel-1'

  test('allowBots=false (default): bot message dropped exactly like upstream, even with a mention', async () => {
    mod.saveAccess({
      ...mod.defaultAccess(),
      groups: { [CHANNEL]: { requireMention: true, allowFrom: [] } },
    })
    const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, mentionsMe: true })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('drop')
  })

  test('allowBots=true but allowedBotIds unset: bot still rejected (fail-secure, not fail-open)', async () => {
    mod.saveAccess({
      ...mod.defaultAccess(),
      allowBots: true,
      groups: { [CHANNEL]: { requireMention: true, allowFrom: [] } },
    })
    const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, mentionsMe: true })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('drop')
  })

  test('allowBots=true but allowedBotIds=[]: bot still rejected', async () => {
    mod.saveAccess({
      ...mod.defaultAccess(),
      allowBots: true,
      allowedBotIds: [],
      groups: { [CHANNEL]: { requireMention: true, allowFrom: [] } },
    })
    const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, mentionsMe: true })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('drop')
  })

  test('allowBots=true, sender not in allowedBotIds: rejected', async () => {
    mod.saveAccess({
      ...mod.defaultAccess(),
      allowBots: true,
      allowedBotIds: ['some-other-bot'],
      groups: { [CHANNEL]: { requireMention: true, allowFrom: [] } },
    })
    const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, mentionsMe: true })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('drop')
  })

  test('allowBots=true, sender in allowedBotIds, mentioned: delivered', async () => {
    // isMentioned() checks client.user first, which is null in this
    // never-logged-in test client — so "mentioned" here is driven through
    // mentionPatterns (a real, independent path in isMentioned()) rather
    // than msg.mentions.has(), which the fake object can't exercise.
    mod.saveAccess({
      ...mod.defaultAccess(),
      allowBots: true,
      allowedBotIds: ['bot-a'],
      mentionPatterns: ['MENTIONME'],
      groups: { [CHANNEL]: { requireMention: true, allowFrom: [] } },
    })
    const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, content: 'MENTIONME please' })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('deliver')
  })

  test('allowBots=true, sender in allowedBotIds, but not mentioned (requireMention=true): dropped by the normal group gate', async () => {
    mod.saveAccess({
      ...mod.defaultAccess(),
      allowBots: true,
      allowedBotIds: ['bot-a'],
      groups: { [CHANNEL]: { requireMention: true, allowFrom: [] } },
    })
    const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, mentionsMe: false })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('drop')
  })

  test('Bot DM always rejected, even with allowBots=true, allowedBotIds match, and allowFrom containing the sender', async () => {
    mod.saveAccess({
      ...mod.defaultAccess(),
      allowBots: true,
      allowedBotIds: ['bot-a'],
      allowFrom: ['bot-a'],
      dmPolicy: 'allowlist',
    })
    const msg = fakeDMMessage({ authorId: 'bot-a', bot: true })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('drop')
  })
})

describe('gate() — human messages unaffected (regression)', () => {
  const CHANNEL = 'guild-channel-2'

  test('human, mentioned, allowBots unset: delivered (unchanged from upstream)', async () => {
    // See the note in the bot-messages describe block above re: mentionPatterns
    // vs msg.mentions.has() in a never-logged-in test client.
    mod.saveAccess({
      ...mod.defaultAccess(),
      mentionPatterns: ['MENTIONME'],
      groups: { [CHANNEL]: { requireMention: true, allowFrom: [] } },
    })
    const msg = fakeGuildMessage({ authorId: 'human-1', bot: false, channelId: CHANNEL, content: 'MENTIONME please' })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('deliver')
  })

  test('human DM in pairing mode still gets a pairing code', async () => {
    mod.saveAccess({ ...mod.defaultAccess(), dmPolicy: 'pairing' })
    const msg = fakeDMMessage({ authorId: 'human-2', bot: false })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('pair')
  })
})

// --- self-echo guard (REQUIREMENTS.md #1) -------------------------------

describe('isSelfEcho', () => {
  test('true when author id matches selfId', () => {
    expect(mod.isSelfEcho({ author: { id: 'bot-self' } } as any, 'bot-self')).toBe(true)
  })
  test('false for a different author', () => {
    expect(mod.isSelfEcho({ author: { id: 'someone-else' } } as any, 'bot-self')).toBe(false)
  })
  test('false when selfId is undefined (not yet logged in)', () => {
    expect(mod.isSelfEcho({ author: { id: 'bot-self' } } as any, undefined)).toBe(false)
  })
})

// --- permission-reply intercept must skip bots (REQUIREMENTS.md #5) ----

describe('matchPermissionReply', () => {
  test('human sender: valid "y xxxxx" reply matches', () => {
    expect(mod.matchPermissionReply('y abcde', false)).not.toBeNull()
  })
  test('bot sender: same content never matches, regardless of format', () => {
    expect(mod.matchPermissionReply('y abcde', true)).toBeNull()
    expect(mod.matchPermissionReply('n abcde', true)).toBeNull()
  })
})

// --- bot message circuit breaker (REQUIREMENTS.md #7) -------------------

describe('botCircuitBreakerAllows', () => {
  test('allows up to the window max, then drops on this channel', () => {
    const channel = 'breaker-channel-1'
    const now = 1_000_000
    for (let i = 0; i < 10; i++) {
      expect(mod.botCircuitBreakerAllows(channel, now)).toBe(true)
    }
    expect(mod.botCircuitBreakerAllows(channel, now)).toBe(false)
  })

  test('a different channel has its own independent budget', () => {
    const now = 2_000_000
    for (let i = 0; i < 10; i++) mod.botCircuitBreakerAllows('breaker-channel-2', now)
    expect(mod.botCircuitBreakerAllows('breaker-channel-2', now)).toBe(false)
    expect(mod.botCircuitBreakerAllows('breaker-channel-3', now)).toBe(true)
  })

  test('the window slides: old entries age out and stop counting against the budget', () => {
    const channel = 'breaker-channel-4'
    const t0 = 3_000_000
    for (let i = 0; i < 10; i++) mod.botCircuitBreakerAllows(channel, t0)
    expect(mod.botCircuitBreakerAllows(channel, t0)).toBe(false)
    // 61s later, all 10 have aged out of the 60s window.
    expect(mod.botCircuitBreakerAllows(channel, t0 + 61_000)).toBe(true)
  })
})

// --- resolveGroupChannelId ------------------------------------------------

describe('resolveGroupChannelId', () => {
  test('non-thread: uses the channel id directly', () => {
    const msg = fakeGuildMessage({ authorId: 'x', channelId: 'chan-1' })
    expect(mod.resolveGroupChannelId(msg as any)).toBe('chan-1')
  })
  test('thread: resolves to the parent channel id', () => {
    const msg = fakeGuildMessage({ authorId: 'x', channelId: 'thread-1', isThread: true, parentId: 'chan-1' })
    expect(mod.resolveGroupChannelId(msg as any)).toBe('chan-1')
  })
})

// --- is_bot meta field (REQUIREMENTS.md #10) -----------------------------

describe('buildInboundMeta', () => {
  test('includes is_bot="true" for a bot sender', () => {
    const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: 'c1' })
    const meta = mod.buildInboundMeta(msg as any, 'c1', [])
    expect(meta.is_bot).toBe('true')
  })
  test('includes is_bot="false" for a human sender', () => {
    const msg = fakeGuildMessage({ authorId: 'human-1', bot: false, channelId: 'c1' })
    const meta = mod.buildInboundMeta(msg as any, 'c1', [])
    expect(meta.is_bot).toBe('false')
  })
})

// --- MAX_BOT_REPLY_LENGTH enforcement (REQUIREMENTS.md #10) -------------

describe('shouldRejectBotReplyLength', () => {
  test('rejects a >1500 char reply targeting a bot', () => {
    expect(mod.shouldRejectBotReplyLength('a'.repeat(1501), true)).toBe(true)
  })
  test('allows exactly 1500 chars targeting a bot', () => {
    expect(mod.shouldRejectBotReplyLength('a'.repeat(1500), true)).toBe(false)
  })
  test('never rejects a human-targeted reply, regardless of length (regression)', () => {
    expect(mod.shouldRejectBotReplyLength('a'.repeat(5000), false)).toBe(false)
  })
})

describe('resolveBotTargetReply', () => {
  test('reply_to resolves via the fetched message author', async () => {
    const ch = { messages: { fetch: async () => ({ author: { bot: true } }) } }
    expect(await mod.resolveBotTargetReply(ch, 'chat-x', 'ref-1')).toBe(true)
  })
  test('falls back to the last-inbound-was-bot heuristic when no reply_to is given', async () => {
    mod.recordLastInboundIsBot('chat-y', true)
    const ch = { messages: { fetch: async () => ({ author: { bot: false } }) } }
    expect(await mod.resolveBotTargetReply(ch, 'chat-y', undefined)).toBe(true)
  })
  test('falls back to the heuristic when the referenced message can no longer be fetched', async () => {
    mod.recordLastInboundIsBot('chat-z', true)
    const ch = { messages: { fetch: async () => { throw new Error('unknown message') } } }
    expect(await mod.resolveBotTargetReply(ch, 'chat-z', 'gone')).toBe(true)
  })
})

// --- MCP instructions carry the loop-prevention convention (REQUIREMENTS.md #10) ---

describe('MCP_INSTRUCTIONS', () => {
  test('documents the sentinel, is_bot, the length cap, and the circuit-breaker backstop', () => {
    expect(mod.MCP_INSTRUCTIONS).toContain('[NO-REPLY-NEEDED]')
    expect(mod.MCP_INSTRUCTIONS).toContain('is_bot')
    expect(mod.MCP_INSTRUCTIONS).toContain('1500')
    expect(mod.MCP_INSTRUCTIONS).toContain('circuit breaker')
  })
})

// --- regression: a bot-directed reply must never be chunk-split, even under
// a low textChunkLimit config (found in code review — the original fix only
// rejected >1500 char replies, but didn't stop chunk() from splitting a
// <=1500 char reply when textChunkLimit was configured below 1500) --------

describe('resolveChunkLimit', () => {
  test('bot target: always MAX_CHUNK_LIMIT (2000), ignoring a configured textChunkLimit', () => {
    expect(mod.resolveChunkLimit(500, true)).toBe(2000)
    expect(mod.resolveChunkLimit(undefined, true)).toBe(2000)
  })
  test('human target: respects a configured textChunkLimit (regression, unchanged behavior)', () => {
    expect(mod.resolveChunkLimit(500, false)).toBe(500)
  })
  test('human target: falls back to MAX_CHUNK_LIMIT when unset, and caps above it', () => {
    expect(mod.resolveChunkLimit(undefined, false)).toBe(2000)
    expect(mod.resolveChunkLimit(50_000, false)).toBe(2000)
  })
})

// --- regression: security review found that a hand-edited access.json with
// `"allowedBotIds": "123"` (string instead of array) parses as valid JSON
// but silently degrades the fail-secure allowlist check into a substring
// match via String.prototype.includes, letting an unintended bot id through
// as a false positive. normalizeAllowBots/normalizeAllowedBotIds close this
// by collapsing any wrong-shaped value to "unset" (fail-secure). ----------

describe('normalizeAllowedBotIds / normalizeAllowBots — malformed access.json shapes', () => {
  test('a bare string (missing array brackets) is rejected, not treated as a 1-element list', () => {
    expect(mod.normalizeAllowedBotIds('1541780158879371274')).toBeUndefined()
  })
  test('a real array of strings passes through unchanged', () => {
    expect(mod.normalizeAllowedBotIds(['1541780158879371274'])).toEqual(['1541780158879371274'])
  })
  test('an array containing a non-string element is rejected wholesale (fail-secure)', () => {
    expect(mod.normalizeAllowedBotIds([12345])).toBeUndefined()
  })
  test('null/number/object are all rejected', () => {
    expect(mod.normalizeAllowedBotIds(null)).toBeUndefined()
    expect(mod.normalizeAllowedBotIds(42)).toBeUndefined()
    expect(mod.normalizeAllowedBotIds({ 0: 'x' })).toBeUndefined()
  })
  test('allowBots: non-boolean values (e.g. the string "false", which is truthy) are rejected rather than trusted', () => {
    expect(mod.normalizeAllowBots('false')).toBeUndefined()
    expect(mod.normalizeAllowBots('true')).toBeUndefined()
    expect(mod.normalizeAllowBots(1)).toBeUndefined()
  })
  test('allowBots: real booleans pass through unchanged', () => {
    expect(mod.normalizeAllowBots(true)).toBe(true)
    expect(mod.normalizeAllowBots(false)).toBe(false)
  })
})

describe('readAccessFile — end-to-end with a hand-corrupted access.json (the actual security-review PoC)', () => {
  test('a concatenated-IDs string in allowedBotIds no longer lets an unrelated bot through gate()', async () => {
    // The exact PoC from security review: two real bot IDs concatenated
    // without a separator (a plausible copy/paste mistake) used to let a
    // third, unrelated ID through as a substring match.
    writeFileSync(
      mod.ACCESS_FILE,
      JSON.stringify({
        ...mod.defaultAccess(),
        allowBots: true,
        allowedBotIds: '15430581327946056491541780158879371274', // no brackets — a string, not an array
        groups: { 'poc-channel': { requireMention: false, allowFrom: [] } },
      }),
    )
    const msg = fakeGuildMessage({ authorId: '327946056491541780', bot: true, channelId: 'poc-channel' })
    const result = await mod.gate(msg as any)
    expect(result.action).toBe('drop')
  })
})

// --- permission-relay button path (mirrors matchPermissionReply's isBot guard) ---

describe('isAuthorizedForPermissionButton', () => {
  test('a bot is never authorized, even if its id is (mistakenly) present in allowFrom', () => {
    expect(mod.isAuthorizedForPermissionButton('bot-a', true, ['bot-a'])).toBe(false)
  })
  test('a human in allowFrom is authorized', () => {
    expect(mod.isAuthorizedForPermissionButton('human-1', false, ['human-1'])).toBe(true)
  })
  test('a human not in allowFrom is not authorized', () => {
    expect(mod.isAuthorizedForPermissionButton('human-2', false, ['human-1'])).toBe(false)
  })
})

// --- handleInbound wiring, executed end-to-end (not just its extracted
// pure pieces in isolation) — closes the code-review gap where the circuit
// breaker's actual short-circuiting of handleInbound was never exercised. ---

describe('handleInbound — circuit breaker actually short-circuits the pipeline', () => {
  test('the 11th bot message on a fresh channel never reaches the point where it would be recorded as delivered', async () => {
    const CHANNEL = 'handle-inbound-breaker-channel'
    mod.saveAccess({
      ...mod.defaultAccess(),
      allowBots: true,
      allowedBotIds: ['bot-a'],
      groups: { [CHANNEL]: { requireMention: false, allowFrom: [] } },
    })

    for (let i = 0; i < 10; i++) {
      const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, content: `msg ${i}` })
      await mod.handleInbound(msg as any)
    }
    // 10 bot messages accepted on this channel — confirm the last one was
    // actually processed through to the point that updates lastInboundIsBot.
    expect(await mod.resolveBotTargetReply({ messages: { fetch: async () => { throw new Error('n/a') } } }, CHANNEL, undefined)).toBe(true)

    // Plant a marker the 11th call would overwrite *if* it got far enough
    // to reach recordLastInboundIsBot. If the circuit breaker returns early
    // (as it should, having seen 10 bot messages in the window already),
    // the marker survives untouched.
    mod.recordLastInboundIsBot(CHANNEL, false)
    const eleventh = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, content: 'msg 10' })
    await mod.handleInbound(eleventh as any)
    expect(await mod.resolveBotTargetReply({ messages: { fetch: async () => { throw new Error('n/a') } } }, CHANNEL, undefined)).toBe(false)
  })
})

describe('handleInbound — permission-reply intercept is skipped end-to-end for a bot sender', () => {
  test('a bot posting "y abcde" in an allowed channel is relayed as a normal chat message, not intercepted as a permission reply', async () => {
    const CHANNEL = 'handle-inbound-permcheck-channel'
    mod.saveAccess({
      ...mod.defaultAccess(),
      allowBots: true,
      allowedBotIds: ['bot-a'],
      groups: { [CHANNEL]: { requireMention: false, allowFrom: [] } },
    })
    // If the permission-reply branch had fired, handleInbound returns
    // before reaching recordLastInboundIsBot — so observing the flag get
    // set proves this message fell through to the normal relay path
    // instead, exactly like matchPermissionReply's unit test predicts.
    mod.recordLastInboundIsBot(CHANNEL, false)
    const msg = fakeGuildMessage({ authorId: 'bot-a', bot: true, channelId: CHANNEL, content: 'y abcde' })
    await mod.handleInbound(msg as any)
    expect(await mod.resolveBotTargetReply({ messages: { fetch: async () => { throw new Error('n/a') } } }, CHANNEL, undefined)).toBe(true)
  })
})
